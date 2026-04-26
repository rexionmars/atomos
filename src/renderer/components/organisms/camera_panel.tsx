import React, { useEffect, useRef, useCallback } from 'react';
import { useCameraStore } from '../../stores/camera.store';
import Button from '../atoms/button';
import DeviceSelect from '../molecules/device_select';
import StreamStatus from '../molecules/stream_status';

const CameraPanel: React.FC = () => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const {
    stream,
    isStreaming,
    devices,
    enumerateDevices,
    startStream,
    stopStream,
    captureFrame,
    saveFrame,
  } = useCameraStore();

  // Enumerate on mount and listen for device changes
  useEffect(() => {
    enumerateDevices();
    navigator.mediaDevices.addEventListener('devicechange', enumerateDevices);
    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', enumerateDevices);
    };
  }, [enumerateDevices]);

  // Attach stream to video element
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.srcObject = stream;
    }
  }, [stream]);

  // Stop stream on unmount
  useEffect(() => {
    return () => { stopStream(); };
  }, [stopStream]);

  const handleCapture = useCallback(async () => {
    if (!videoRef.current) return;
    const frame = await captureFrame(videoRef.current, 'manual', 0);
    if (frame) {
      await saveFrame(frame.dataUrl, 'manual');
    }
  }, [captureFrame, saveFrame]);

  return (
    <div className="flex flex-col h-full">
      {/* Controls */}
      <div className="p-3 border-b border-msi-border flex flex-col gap-3">
        <div>
          <label className="block text-[10px] text-msi-muted uppercase tracking-widest mb-1">Device</label>
          <DeviceSelect />
        </div>

        <div className="flex gap-2">
          <Button
            variant="primary"
            size="sm"
            disabled={isStreaming || devices.length === 0}
            onClick={startStream}
            className="flex-1"
          >
            Start
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={!isStreaming}
            onClick={stopStream}
            className="flex-1"
          >
            Stop
          </Button>
        </div>

        <StreamStatus />
      </div>

      {/* Viewport */}
      <div className="flex-1 relative bg-black flex items-center justify-center overflow-hidden">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className="w-full h-full object-contain"
        />
        {!isStreaming && (
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="text-[11px] font-semibold tracking-[0.2em] text-msi-muted">NO SIGNAL</span>
          </div>
        )}
      </div>

      {/* Capture */}
      <div className="p-3 border-t border-msi-border">
        <Button
          variant="ghost"
          size="sm"
          disabled={!isStreaming}
          onClick={handleCapture}
          className="w-full border border-msi-green/40 text-msi-green hover:bg-msi-green/10"
        >
          Capture Frame
        </Button>
      </div>
    </div>
  );
};

export default CameraPanel;
