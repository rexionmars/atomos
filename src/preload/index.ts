import { contextBridge, ipcRenderer } from 'electron';
import { IPC_CHANNELS } from '../shared/constants/ipc_channels';

// ── Python backend request types (kept here to avoid renderer→main type leaks) ──
export interface PyFrame {
  band: string;
  data_url: string;
  wavelength_nm?: number;
}
export interface PyROI { x: number; y: number; w: number; h: number; }
export interface PyAnalyseSessionPayload {
  frames: PyFrame[];
  roi?: PyROI;
  dark_frame?: PyFrame;
  white_frame?: PyFrame;
}
import type { BleConnectPayload, BleDeviceDTO, BleStatusDTO, LedName, PipelineProgressDTO, PipelineStepDTO } from '../shared/types/ble.types';
import type { RobotStatusDTO, ServoIndex, SetServoPayload } from '../shared/types/robot.types';
import type { SaveFramePayload } from '../main/ipc/camera.handlers';

const electronAPI = {
  platform: process.platform,

  // Camera
  captureFrame: (dataUrl: string, band: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.CAMERA_CAPTURE_FRAME, dataUrl, band),

  saveSession: (frames: SaveFramePayload[], sessionId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.CAMERA_SAVE_SESSION, frames, sessionId),

  // Application dialogs
  selectDirectory: () =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SELECT_DIRECTORY),

  saveFileDialog: (defaultName: string, filters?: { name: string; extensions: string[] }[]) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SAVE_FILE_DIALOG, defaultName, filters),

  writeFile: (filePath: string, data: string, encoding: 'utf8' | 'base64') =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_WRITE_FILE, filePath, data, encoding),

  openFileDialog: (filters?: { name: string; extensions: string[] }[]) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_OPEN_FILE_DIALOG, filters),

  // BLE — single connection to Robot ESP32-C3
  bleScan: (timeoutMs?: number): Promise<BleDeviceDTO[]> =>
    ipcRenderer.invoke(IPC_CHANNELS.BLE_SCAN, timeoutMs),

  bleConnect: (address: string): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.BLE_CONNECT, { address } as BleConnectPayload),

  bleDisconnect: (): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.BLE_DISCONNECT),

  bleGetStatus: (): Promise<{ connected: boolean; address: string | null }> =>
    ipcRenderer.invoke(IPC_CHANNELS.BLE_STATUS),

  // BLE — MSI LEDs (relayed through Robot BB06 → UART → MSI)
  bleSetLed: (led: LedName, on: boolean, duty: number): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.BLE_SET_LED, { led, on, duty }),

  bleAllOff: (): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.BLE_ALL_OFF),

  // BLE — Robot servos (BB01-BB04)
  bleSetServo: (servo: ServoIndex, angleDeg: number): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.BLE_SET_SERVO, { servo, angleDeg } as SetServoPayload),

  bleRobotStatus: (): Promise<RobotStatusDTO | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.BLE_ROBOT_STATUS),

  // Pipeline
  pipelineStart: (steps: PipelineStepDTO[]): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.PIPELINE_START, steps),

  pipelineCancel: (): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.PIPELINE_CANCEL),

  pipelineStepCaptured: (): void =>
    ipcRenderer.send(IPC_CHANNELS.PIPELINE_STEP_CAPTURED),

  // Push event listeners — return cleanup function
  onBleConnected: (cb: (info: { device: string; address: string }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, info: { device: string; address: string }) => cb(info);
    ipcRenderer.on(IPC_CHANNELS.BLE_CONNECTED, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.BLE_CONNECTED, handler);
  },

  onBleDisconnected: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on(IPC_CHANNELS.BLE_DISCONNECTED, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.BLE_DISCONNECTED, handler);
  },

  onBleStatusUpdate: (cb: (status: BleStatusDTO) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, status: BleStatusDTO) => cb(status);
    ipcRenderer.on(IPC_CHANNELS.BLE_STATUS_UPDATE, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.BLE_STATUS_UPDATE, handler);
  },

  onRobotStatusUpdate: (cb: (status: RobotStatusDTO) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, status: RobotStatusDTO) => cb(status);
    ipcRenderer.on(IPC_CHANNELS.BLE_ROBOT_STATUS_UPDATE, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.BLE_ROBOT_STATUS_UPDATE, handler);
  },

  onPipelineProgress: (cb: (progress: PipelineProgressDTO) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, progress: PipelineProgressDTO) => cb(progress);
    ipcRenderer.on(IPC_CHANNELS.PIPELINE_PROGRESS, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.PIPELINE_PROGRESS, handler);
  },

  onPipelineStepReady: (cb: (info: { band: string }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, info: { band: string }) => cb(info);
    ipcRenderer.on(IPC_CHANNELS.PIPELINE_STEP_READY, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.PIPELINE_STEP_READY, handler);
  },

  onPipelineComplete: (cb: (result: { cancelled: boolean; error?: string }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, result: { cancelled: boolean; error?: string }) => cb(result);
    ipcRenderer.on(IPC_CHANNELS.PIPELINE_COMPLETE, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.PIPELINE_COMPLETE, handler);
  },

  // ── Python analysis backend ──────────────────────────────────────────────
  pyStatus: (): Promise<{ ready: boolean }> =>
    ipcRenderer.invoke(IPC_CHANNELS.PY_STATUS),

  pyHealth: (): Promise<{ status: string; version: string } | { error: string }> =>
    ipcRenderer.invoke(IPC_CHANNELS.PY_HEALTH),

  pyAnalyseSession: (payload: PyAnalyseSessionPayload): Promise<unknown> =>
    ipcRenderer.invoke(IPC_CHANNELS.PY_ANALYSE_SESSION, payload),

  pyAnalyseSpectrum: (spectrum: Record<string, number>): Promise<unknown> =>
    ipcRenderer.invoke(IPC_CHANNELS.PY_ANALYSE_SPECTRUM, { spectrum }),

  pyAnalyseBandStats: (payload: { frames: PyFrame[] }): Promise<unknown> =>
    ipcRenderer.invoke(IPC_CHANNELS.PY_ANALYSE_BANDSTATS, payload),

  pyAnalyseROI: (payload: PyAnalyseSessionPayload): Promise<unknown> =>
    ipcRenderer.invoke(IPC_CHANNELS.PY_ANALYSE_ROI, payload),

  pyAnalysePCA: (points: [number, number][]): Promise<unknown> =>
    ipcRenderer.invoke(IPC_CHANNELS.PY_ANALYSE_PCA, { points }),
};

contextBridge.exposeInMainWorld('electronAPI', electronAPI);
