import type { Characteristic } from '@abandonware/noble';
import type { ServoIndex, RobotStatusDTO } from '../../shared/types/robot.types';

const SERVO_UUIDS = ['bb01', 'bb02', 'bb03', 'bb04'] as const;
const STATUS_UUID = 'bb07';

function encodeAngle(angleDeg: number): Buffer {
  const clamped = Math.max(0, Math.min(360, Math.round(angleDeg)));
  const buf = Buffer.alloc(2);
  buf.writeUInt16LE(clamped, 0);
  return buf;
}

export class RobotController {
  constructor(private chars: Map<string, Characteristic>) {}

  async writeServo(servo: ServoIndex, angleDeg: number): Promise<void> {
    const uuid = SERVO_UUIDS[servo];
    const char = this.chars.get(uuid);
    if (!char) throw new Error(`Servo characteristic ${uuid} not found`);
    await char.writeAsync(encodeAngle(angleDeg), false);
  }

  async readStatus(): Promise<RobotStatusDTO> {
    const char = this.chars.get(STATUS_UUID);
    if (!char) throw new Error('Status characteristic BB07 not found');
    const buf = await char.readAsync();
    const parsed = JSON.parse(buf.toString('utf8'));
    return {
      connected: true,
      deviceAddress: null,
      servos: parsed.servos ?? [0, 0, 0, 0],
    };
  }

  subscribeToStatus(onUpdate: (status: RobotStatusDTO) => void): void {
    const char = this.chars.get(STATUS_UUID);
    if (!char) return;
    char.subscribeAsync().catch(() => {/* ignore */});
    char.on('data', (data: Buffer) => {
      try {
        const parsed = JSON.parse(data.toString('utf8'));
        onUpdate({
          connected: true,
          deviceAddress: null,
          servos: parsed.servos ?? [0, 0, 0, 0],
        });
      } catch {
        // ignore malformed data
      }
    });
  }
}
