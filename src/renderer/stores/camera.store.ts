import { create } from 'zustand';
import type { CameraDeviceDTO, CapturedFrameDTO } from '../../shared/types/camera.types';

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
  captureFrame: (videoEl: HTMLVideoElement, band: string, wavelengthNm: number) => Promise<CapturedFrameDTO | null>;
  /** Capture from the registered video element */
  captureCurrentFrame: (band: string, wavelengthNm: number) => Promise<CapturedFrameDTO | null>;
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

  captureCurrentFrame: async (band, wavelengthNm) => {
    const { videoEl, captureFrame } = get();
    if (!videoEl) return null;
    return captureFrame(videoEl, band, wavelengthNm);
  },

  captureFrame: async (videoEl, band, wavelengthNm) => {
    const w = videoEl.videoWidth;
    const h = videoEl.videoHeight;
    if (!w || !h) return null;

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d')!.drawImage(videoEl, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/png');

    const frame: CapturedFrameDTO = {
      band,
      wavelengthNm,
      dataUrl,
      timestamp: Date.now(),
      width: w,
      height: h,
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
