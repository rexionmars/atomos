import type { BleDeviceDTO, BleStatusDTO, LedName, PipelineProgressDTO, PipelineStepDTO } from '../../shared/types/ble.types';
import type { RobotStatusDTO, ServoIndex } from '../../shared/types/robot.types';
import type { SaveFramePayload } from '../../main/ipc/camera.handlers';
import type { PyFrame, PyROI, PyAnalyseSessionPayload } from '../../preload/index';

export {};

declare global {
  interface Window {
    electronAPI: {
      platform: string;

      // Camera
      captureFrame: (dataUrl: string, band: string) => Promise<{ ok: boolean; path: string }>;
      saveSession: (
        frames: SaveFramePayload[],
        sessionId: string,
      ) => Promise<{ ok: boolean; cancelled?: boolean; dir?: string; paths?: Record<string, string>; error?: string }>;

      // Application dialogs
      selectDirectory: () => Promise<string | null>;
      saveFileDialog: (defaultName: string, filters?: { name: string; extensions: string[] }[]) => Promise<string | null>;
      openFileDialog: (filters?: { name: string; extensions: string[] }[]) => Promise<string | null>;
      writeFile: (filePath: string, data: string, encoding: 'utf8' | 'base64') => Promise<{ ok: boolean; error?: string }>;

      // BLE — single connection to Robot (which relays LED commands to MSI via UART)
      bleScan: (timeoutMs?: number) => Promise<BleDeviceDTO[]>;
      bleConnect: (address: string) => Promise<void>;
      bleDisconnect: () => Promise<void>;
      bleGetStatus: () => Promise<{ connected: boolean; address: string | null }>;

      // BLE — MSI LEDs via Robot BB06 relay
      bleSetLed: (led: LedName, on: boolean, duty: number) => Promise<void>;
      bleAllOff: () => Promise<void>;

      // BLE — Robot servos BB01-BB04
      bleSetServo: (servo: ServoIndex, angleDeg: number) => Promise<void>;
      bleRobotStatus: () => Promise<RobotStatusDTO | null>;

      // Pipeline
      pipelineStart: (steps: PipelineStepDTO[]) => Promise<void>;
      pipelineCancel: () => Promise<void>;
      pipelineStepCaptured: () => void;

      // Push event listeners — return cleanup function
      onBleConnected: (cb: (info: { device: string; address: string }) => void) => () => void;
      onBleDisconnected: (cb: () => void) => () => void;
      onBleStatusUpdate: (cb: (status: BleStatusDTO) => void) => () => void;
      onRobotStatusUpdate: (cb: (status: RobotStatusDTO) => void) => () => void;
      onPipelineProgress: (cb: (progress: PipelineProgressDTO) => void) => () => void;
      onPipelineStepReady: (cb: (info: { band: string }) => void) => () => void;
      onPipelineComplete: (cb: (result: { cancelled: boolean; error?: string }) => void) => () => void;

      // Python analysis backend
      pyStatus: () => Promise<{ ready: boolean }>;
      pyHealth: () => Promise<{ status: string; version: string } | { error: string }>;
      pyAnalyseSession: (payload: PyAnalyseSessionPayload) => Promise<unknown>;
      pyAnalyseSpectrum: (spectrum: Record<string, number>) => Promise<unknown>;
      pyAnalyseBandStats: (payload: { frames: PyFrame[] }) => Promise<unknown>;
      pyAnalyseROI: (payload: PyAnalyseSessionPayload) => Promise<unknown>;
      pyAnalysePCA: (points: [number, number][]) => Promise<unknown>;
    };
  }
}
