import { ipcMain } from 'electron';
import { IPC_CHANNELS } from '../../shared/constants/ipc_channels';
import type { BleConnectPayload, LedName, PipelineStepDTO } from '../../shared/types/ble.types';
import type { SetServoPayload } from '../../shared/types/robot.types';
import { getBleManager } from '../ble/ble_manager';

export function registerBleHandlers(): void {
  ipcMain.handle(IPC_CHANNELS.BLE_SCAN, async (_event, timeoutMs?: number) => {
    const mgr = getBleManager();
    if (!mgr) return [];
    return mgr.scan(timeoutMs ?? 5000);
  });

  // Single connection to the Robot ESP32-C3 (which relays MSI commands via UART)
  ipcMain.handle(IPC_CHANNELS.BLE_CONNECT, async (_event, payload: BleConnectPayload) => {
    const mgr = getBleManager();
    if (!mgr) throw new Error('BLE manager not initialized');
    await mgr.connect(payload.address);
  });

  ipcMain.handle(IPC_CHANNELS.BLE_DISCONNECT, async () => {
    const mgr = getBleManager();
    if (!mgr) return;
    await mgr.disconnect();
  });

  ipcMain.handle(IPC_CHANNELS.BLE_SET_LED, async (_event, payload: { led: LedName; on: boolean; duty: number }) => {
    const mgr = getBleManager();
    if (!mgr) throw new Error('BLE manager not initialized');
    await mgr.setLed(payload.led, payload.on, payload.duty);
  });

  ipcMain.handle(IPC_CHANNELS.BLE_ALL_OFF, async () => {
    const mgr = getBleManager();
    if (!mgr) return;
    await mgr.allLedsOff();
  });

  ipcMain.handle(IPC_CHANNELS.BLE_STATUS, () => {
    const mgr = getBleManager();
    if (!mgr) return { connected: false, address: null };
    return mgr.getBleStatus();
  });

  ipcMain.handle(IPC_CHANNELS.BLE_SET_SERVO, async (_event, payload: SetServoPayload) => {
    const mgr = getBleManager();
    if (!mgr) throw new Error('BLE manager not initialized');
    await mgr.setServo(payload.servo, payload.angleDeg);
  });

  ipcMain.handle(IPC_CHANNELS.BLE_ROBOT_STATUS, async () => {
    const mgr = getBleManager();
    if (!mgr) return null;
    return mgr.readRobotStatus();
  });

  ipcMain.handle(IPC_CHANNELS.PIPELINE_START, async (_event, steps: PipelineStepDTO[]) => {
    const mgr = getBleManager();
    if (!mgr) throw new Error('BLE manager not initialized');
    await mgr.startPipeline(steps);
  });

  ipcMain.handle(IPC_CHANNELS.PIPELINE_CANCEL, () => {
    const mgr = getBleManager();
    if (!mgr) return;
    mgr.cancelPipeline();
  });

  // Debug: returns the normalised UUIDs of all discovered characteristics
  ipcMain.handle('ble:debug-chars', () => {
    const mgr = getBleManager();
    if (!mgr) return [];
    return mgr.debugChars();
  });
}
