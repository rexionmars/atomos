import { create } from 'zustand';
import type { CameraDeviceDTO, CapturedFrameDTO } from '../../shared/types/camera.types';

export interface CropRect { x: number; y: number; w: number; h: number; }

interface CameraStore {
  devices: CameraDeviceDTO[];
  selectedDeviceId: string | null;
  stream: MediaStream | null;
  isStreaming: boolean;
  error: string | null;
  capturedFrames: CapturedFrameDTO[];
  /** Live video element registered by whichever page mounts the <video> tag */
  videoEl: HTMLVideoElement | null;

  enumerateDevices: () => Promise<void>;
  selectDevice: (deviceId: string) => void;
  startStream: () => Promise<void>;
  stopStream: () => void;
  /** Register the live <video> element so pipeline can capture regardless of active page */
  registerVideoEl: (el: HTMLVideoElement | null) => void;
  captureFrame: (videoEl: HTMLVideoElement, band: string, wavelengthNm: number, roi?: CropRect) => Promise<CapturedFrameDTO | null>;
  /** Capture from the registered video element */
  captureCurrentFrame: (band: string, wavelengthNm: number, roi?: CropRect) => Promise<CapturedFrameDTO | null>;
  saveFrame: (dataUrl: string, band: string) => Promise<void>;
  clearFrames: () => void;
}

export const useCameraStore = create<CameraStore>((set, get) => ({
  devices: [],
  selectedDeviceId: null,
  stream: null,
  isStreaming: false,
  error: null,
  capturedFrames: [],
  videoEl: null,

  enumerateDevices: async () => {
    try {
      // Request temp stream to populate device labels
      let tempStream: MediaStream | null = null;
      try {
        tempStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      } catch {
        // proceed without labels
      }

      const all = await navigator.mediaDevices.enumerateDevices();
      const videoDevices = all.filter((d) => d.kind === 'videoinput');

      const devices: CameraDeviceDTO[] = videoDevices.map((d, idx) => ({
        deviceId: d.deviceId,
        label: d.label || `Camera ${idx}`,
        index: idx,
      }));

      if (tempStream) {
        tempStream.getTracks().forEach((t) => t.stop());
      }

      set({ devices, error: null });

      if (devices.length > 0 && !get().selectedDeviceId) {
        set({ selectedDeviceId: devices[0].deviceId });
      }
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Failed to enumerate devices' });
    }
  },

  selectDevice: (deviceId) => {
    set({ selectedDeviceId: deviceId });
  },

  registerVideoEl: (el) => {
    set({ videoEl: el });
  },

  startStream: async () => {
    const { selectedDeviceId } = get();
    if (!selectedDeviceId) return;

    get().stopStream();
    set({ error: null });

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          deviceId: { exact: selectedDeviceId },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });
      set({ stream, isStreaming: true });
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : 'Failed to start stream',
        isStreaming: false,
      });
    }
  },

  stopStream: () => {
    const { stream } = get();
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
    }
    set({ stream: null, isStreaming: false });
  },

  captureCurrentFrame: async (band, wavelengthNm, roi?) => {
    const { videoEl, captureFrame } = get();
    if (!videoEl) return null;
    return captureFrame(videoEl, band, wavelengthNm, roi);
  },

  captureFrame: async (videoEl, band, wavelengthNm, roi?) => {
    const vw = videoEl.videoWidth;
    const vh = videoEl.videoHeight;
    if (!vw || !vh) return null;

    // If a ROI is provided, crop to it; otherwise use the full frame
    const cx = roi ? Math.max(0, roi.x) : 0;
    const cy = roi ? Math.max(0, roi.y) : 0;
    const cw = roi ? Math.min(roi.w, vw - cx) : vw;
    const ch = roi ? Math.min(roi.h, vh - cy) : vh;

    const canvas = document.createElement('canvas');
    canvas.width  = cw;
    canvas.height = ch;
    canvas.getContext('2d')!.drawImage(videoEl, cx, cy, cw, ch, 0, 0, cw, ch);
    const dataUrl = canvas.toDataURL('image/png');

    const frame: CapturedFrameDTO = {
      band,
      wavelengthNm,
      dataUrl,
      timestamp: Date.now(),
      width: cw,
      height: ch,
    };

    set((state) => ({
      capturedFrames: [...state.capturedFrames.filter((f) => f.band !== band), frame],
    }));

    return frame;
  },

  saveFrame: async (dataUrl, band) => {
    try {
      await window.electronAPI.captureFrame(dataUrl, band);
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Save failed' });
    }
  },

  clearFrames: () => set({ capturedFrames: [] }),
}));
