export type LedName = 'uv' | 'red' | 'blue' | 'green' | 'ir';

export interface BleConnectPayload {
  address: string;
}

export interface BleDeviceDTO {
  name: string;
  address: string;
}

export interface LedStateDTO {
  led: LedName;
  on: boolean;
  duty: number;
}

export interface BleStatusDTO {
  connected: boolean;
  deviceAddress: string | null;
  leds: Record<LedName, LedStateDTO>;
}

export interface PipelineStepDTO {
  band: string;
  led: LedName | null;
  duty: number;
  warmupMs: number;
  holdMs: number;
  averageFrames: number;
}

export interface PipelineProgressDTO {
  currentStep: number;
  totalSteps: number;
  band: string;
  status: 'warming' | 'capturing' | 'done';
}
