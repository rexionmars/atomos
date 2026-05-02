import noble from '@abandonware/noble';
import type { Peripheral, Characteristic } from '@abandonware/noble';
import type { BrowserWindow } from 'electron';
import type { BleDeviceDTO, BleStatusDTO, LedName, PipelineStepDTO } from '../../shared/types/ble.types';
import type { ServoIndex, RobotStatusDTO } from '../../shared/types/robot.types';
import { IPC_CHANNELS } from '../../shared/constants/ipc_channels';
import { RobotController } from './robot_controller';
import { MsiController } from './msi_controller';
import { executePipeline, type CancelSignal } from './pipeline_executor';

/**
 * noble may return UUIDs in either short form ("bb01") or full 128-bit form
 * ("0000bb01-1234-5678-9abc-def012345678"). Normalise to 4-char short form.
 */
function normalizeUuid(uuid: string): string {
  const clean = uuid.replace(/-/g, '').toLowerCase();
  if (clean.length === 32) {
    return clean.slice(4, 8);
  }
  return clean.slice(0, 4);
}

/**
 * Architecture: ONE BLE connection to the Robot ESP32-C3.
 * The Robot exposes service BB00 with 8 characteristics:
 *   BB01-BB04: servo positions (write, 2-byte LE, 0-360)
 *   BB05:      capture trigger (write, string: "ALL"/"UV"/...)
 *   BB06:      LED control relay (write, string: "LED:UV:ON:80")
 *              Robot forwards this to MSI module via UART1
 *   BB07:      status JSON (read + notify)
 *   BB08:      calibration JSON (write)
 *
 * The MSI module is NOT a separate BLE device — it is a UART slave
 * connected to the Robot. All LED commands go through BB06.
 */
export class BleManager {
  private mainWindow: BrowserWindow;
  private peripheral: Peripheral | null = null;
  private chars: Map<string, Characteristic> = new Map();
  private robotController: RobotController | null = null;
  private msiController: MsiController | null = null;
  private scannedDevices: Map<string, BleDeviceDTO> = new Map();
  private cancelSignal: CancelSignal = { cancelled: false };
  private connectedAddress: string | null = null;

  constructor(win: BrowserWindow) {
    this.mainWindow = win;
  }

  private emit(channel: string, payload?: unknown): void {
    if (this.mainWindow.isDestroyed()) return;
    this.mainWindow.webContents.send(channel, payload);
  }

  async scan(timeoutMs = 5000): Promise<BleDeviceDTO[]> {
    this.scannedDevices.clear();

    return new Promise((resolve) => {
      const discovered: BleDeviceDTO[] = [];

      const onDiscover = (p: Peripheral) => {
        const name = p.advertisement.localName ?? p.id;
        const device: BleDeviceDTO = { name, address: p.id };
        if (!this.scannedDevices.has(p.id)) {
          this.scannedDevices.set(p.id, device);
          discovered.push(device);
        }
      };

      noble.on('discover', onDiscover);

      const onStateChange = (state: string) => {
        if (state === 'poweredOn') noble.startScanning([], false);
      };

      if ((noble as any)._state === 'poweredOn') {
        noble.startScanning([], false);
      } else {
        noble.on('stateChange', onStateChange);
      }

      setTimeout(async () => {
        noble.removeListener('stateChange', onStateChange);
        noble.removeListener('discover', onDiscover);
        await noble.stopScanningAsync().catch(() => {});
        resolve(discovered);
      }, timeoutMs);
    });
  }

  async connect(address: string): Promise<void> {
    if (this.peripheral && this.peripheral.id === address && this.peripheral.state === 'connected') return;

    // Disconnect any stale peripheral before attempting a new connection.
    if (this.peripheral) {
      await this.peripheral.disconnectAsync().catch(() => {});
      this.peripheral = null;
    }

    await noble.stopScanningAsync().catch(() => {});
    const peripheral = await this.findAndConnect(address);
    this.peripheral = peripheral;
    this.connectedAddress = address;

    const { characteristics } = await peripheral.discoverAllServicesAndCharacteristicsAsync();
    this.chars.clear();
    for (const char of characteristics) {
      this.chars.set(normalizeUuid(char.uuid), char);
    }

    // Both controllers share the same characteristic map.
    // RobotController handles BB01-BB04 (servos) and BB07 (status).
    // MsiController handles BB06 (LED relay to MSI via UART inside the Robot).
    this.robotController = new RobotController(this.chars);
    this.msiController = new MsiController(this.chars);

    this.robotController.subscribeToStatus((status: RobotStatusDTO) => {
      const withAddr = { ...status, deviceAddress: address };
      this.emit(IPC_CHANNELS.BLE_ROBOT_STATUS_UPDATE, withAddr);
    });

    peripheral.once('disconnect', () => {
      this.peripheral = null;
      this.connectedAddress = null;
      this.robotController = null;
      this.msiController = null;
      this.chars.clear();
      this.emit(IPC_CHANNELS.BLE_DISCONNECTED, { device: 'robot' });
      const offStatus: BleStatusDTO = {
        connected: false,
        deviceAddress: null,
        leds: this.buildDefaultLedStatus(),
      };
      this.emit(IPC_CHANNELS.BLE_STATUS_UPDATE, offStatus);
    });

    const ledStatus: BleStatusDTO = {
      connected: true,
      deviceAddress: address,
      leds: this.buildDefaultLedStatus(),
    };
    this.emit(IPC_CHANNELS.BLE_CONNECTED, { device: 'robot', address });
    this.emit(IPC_CHANNELS.BLE_STATUS_UPDATE, ledStatus);
  }

  async disconnect(): Promise<void> {
    if (this.peripheral) {
      await this.peripheral.disconnectAsync().catch(() => {});
      this.peripheral = null;
      this.connectedAddress = null;
      this.robotController = null;
      this.msiController = null;
      this.chars.clear();
    }
  }

  async setServo(servo: ServoIndex, angleDeg: number): Promise<void> {
    if (!this.robotController) throw new Error('Robot not connected');
    await this.robotController.writeServo(servo, angleDeg);
  }

  async readRobotStatus(): Promise<RobotStatusDTO | null> {
    if (!this.robotController) return null;
    return this.robotController.readStatus();
  }

  /**
   * Sends an LED command through the Robot's BB06 characteristic.
   * The Robot relays the string to the MSI module via UART1.
   * Format: "LED:<CHANNEL>:<ON|OFF>:<DUTY>"  e.g. "LED:UV:ON:80"
   */
  async setLed(led: LedName, on: boolean, duty: number): Promise<void> {
    if (!this.msiController) throw new Error('Robot not connected');
    await this.msiController.setLed(led, on, duty);
  }

  async allLedsOff(): Promise<void> {
    if (!this.msiController) return;
    await this.msiController.allOff();
  }

  getBleStatus(): { connected: boolean; address: string | null } {
    return {
      connected: this.peripheral !== null,
      address: this.connectedAddress,
    };
  }

  async startPipeline(steps: PipelineStepDTO[]): Promise<void> {
    if (!this.msiController) throw new Error('Robot not connected');
    this.cancelSignal = { cancelled: false };
    const msi = this.msiController;

    const result = await executePipeline(
      steps,
      msi,
      {
        onProgress: (progress) => {
          this.emit(IPC_CHANNELS.PIPELINE_PROGRESS, progress);
        },
        onStepReady: (band: string) => {
          return new Promise<void>((resolve) => {
            this.emit(IPC_CHANNELS.PIPELINE_STEP_READY, { band });
            const { ipcMain } = require('electron');
            ipcMain.once(IPC_CHANNELS.PIPELINE_STEP_CAPTURED, () => resolve());
          });
        },
      },
      this.cancelSignal,
    );

    this.emit(IPC_CHANNELS.PIPELINE_COMPLETE, result);
  }

  cancelPipeline(): void {
    this.cancelSignal.cancelled = true;
  }

  debugChars(): string[] {
    return Array.from(this.chars.keys());
  }

  private async findAndConnect(address: string): Promise<Peripheral> {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        noble.removeAllListeners('discover');
        reject(new Error(`Device ${address} not found within timeout`));
      }, 10000);

      const tryConnect = async (p: Peripheral) => {
        if (p.id !== address && p.address !== address) return;
        noble.removeAllListeners('discover');
        clearTimeout(timeout);
        await noble.stopScanningAsync().catch(() => {});
        try {
          if (p.state !== 'connected') {
            await p.connectAsync();
          }
          resolve(p);
        } catch (err) {
          reject(err);
        }
      };

      noble.on('discover', tryConnect);
      try { noble.startScanning([], false); } catch { /* ignore */ }
    });
  }

  private buildDefaultLedStatus(): BleStatusDTO['leds'] {
    const leds: LedName[] = ['uv', 'red', 'blue', 'green', 'ir'];
    return Object.fromEntries(
      leds.map((led) => [led, { led, on: false, duty: 0 }])
    ) as BleStatusDTO['leds'];
  }
}

let instance: BleManager | null = null;

export function initBleManager(win: BrowserWindow): void {
  instance = new BleManager(win);
}

export function getBleManager(): BleManager | null {
  return instance;
}
