import { create } from 'zustand';
import type { BleDeviceDTO } from '../../shared/types/ble.types';
import type { ServoIndex, RobotStatusDTO } from '../../shared/types/robot.types';

export const SERVO_LABELS = ['Base', 'Shoulder', 'Elbow', 'Wrist'] as const;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface RobotStore {
  // Single BLE connection — Robot ESP32-C3 handles everything
  connected: boolean;
  address: string | null;
  scannedDevices: BleDeviceDTO[];
  isScanning: boolean;
  error: string | null;

  // Servo state
  servoAngles: [number, number, number, number];    // live angles from BB07
  targetAngles: [number, number, number, number];   // slider values
  isSequenceMode: boolean;
  isSending: boolean;

  // Actions
  scan: () => Promise<void>;
  connect: (address: string) => Promise<void>;
  disconnect: () => Promise<void>;
  setTargetAngle: (servo: ServoIndex, angle: number) => void;
  sendServo: (servo: ServoIndex, angle: number) => Promise<void>;
  sendAllServos: () => Promise<void>;
  setSequenceMode: (enabled: boolean) => void;
  subscribeToEvents: () => () => void;
  clearError: () => void;
}

export const useRobotStore = create<RobotStore>((set, get) => ({
  connected: false,
  address: null,
  scannedDevices: [],
  isScanning: false,
  error: null,
  servoAngles: [90, 90, 90, 90],
  targetAngles: [90, 90, 90, 90],
  isSequenceMode: false,
  isSending: false,

  scan: async () => {
    set({ isScanning: true, error: null, scannedDevices: [] });
    try {
      const devices = await window.electronAPI.bleScan(5000);
      set({ scannedDevices: devices });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Scan failed' });
    } finally {
      set({ isScanning: false });
    }
  },

  connect: async (address: string) => {
    set({ error: null });
    try {
      await window.electronAPI.bleConnect(address);
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Connection failed' });
    }
  },

  disconnect: async () => {
    try {
      await window.electronAPI.bleDisconnect();
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Disconnect failed' });
    }
  },

  setTargetAngle: (servo, angle) => {
    set((state) => {
      const next = [...state.targetAngles] as [number, number, number, number];
      next[servo] = angle;
      return { targetAngles: next };
    });
  },

  sendServo: async (servo, angle) => {
    if (!get().connected) return;
    try {
      await window.electronAPI.bleSetServo(servo, angle);
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Servo write failed' });
    }
  },

  sendAllServos: async () => {
    if (!get().connected) return;
    const { targetAngles, isSequenceMode } = get();
    set({ isSending: true, error: null });
    try {
      for (let i = 0; i < 4; i++) {
        await window.electronAPI.bleSetServo(i as ServoIndex, targetAngles[i]);
        if (isSequenceMode && i < 3) await sleep(200);
      }
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Servo send failed' });
    } finally {
      set({ isSending: false });
    }
  },

  setSequenceMode: (enabled) => set({ isSequenceMode: enabled }),

  subscribeToEvents: () => {
    const removeConnected = window.electronAPI.onBleConnected((info) => {
      set({ connected: true, address: info.address });
    });

    const removeDisconnected = window.electronAPI.onBleDisconnected(() => {
      set({ connected: false, address: null, servoAngles: [90, 90, 90, 90] });
    });

    const removeRobotStatus = window.electronAPI.onRobotStatusUpdate((status: RobotStatusDTO) => {
      set({ servoAngles: status.servos });
    });

    return () => {
      removeConnected();
      removeDisconnected();
      removeRobotStatus();
    };
  },

  clearError: () => set({ error: null }),
}));
