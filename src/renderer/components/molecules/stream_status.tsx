import React from 'react';
import { useCameraStore } from '../../stores/camera.store';

const StreamStatus: React.FC = () => {
  const { stream, isStreaming, error } = useCameraStore();

  if (error) {
    return (
      <div className="flex items-center gap-2">
        <span className="w-2 h-2 rounded-full bg-msi-error" />
        <span className="text-xs text-msi-error truncate">{error}</span>
      </div>
    );
  }

  if (isStreaming && stream) {
    const track = stream.getVideoTracks()[0];
    const settings = track?.getSettings();
    return (
      <div className="flex items-center gap-2">
        <span className="w-2 h-2 rounded-full bg-msi-green shadow-[0_0_4px_#00e5a0]" />
        <span className="text-xs text-msi-muted font-mono">
          {settings?.width ?? '--'}x{settings?.height ?? '--'}
          {settings?.frameRate ? `  ${Math.round(settings.frameRate)} fps` : ''}
        </span>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <span className="w-2 h-2 rounded-full bg-msi-muted/40" />
      <span className="text-xs text-msi-muted">No stream</span>
    </div>
  );
};

export default StreamStatus;
