export interface CameraDeviceDTO {
  deviceId: string;
  label: string;
  index: number;
}

export interface CapturedFrameDTO {
  band: string;
  wavelengthNm: number;
  dataUrl: string;
  timestamp: number;
  width: number;
  height: number;
}

export interface CaptureSessionDTO {
  sessionId: string;
  startedAt: number;
  frames: CapturedFrameDTO[];
  darkFrame: CapturedFrameDTO | null;
}
