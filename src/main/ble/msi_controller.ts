import type { Characteristic } from '@abandonware/noble';
import type { LedName } from '../../shared/types/ble.types';

/**
 * Controls the MSI LED module through the Robot's BB06 relay characteristic.
 * The Robot receives the string command and forwards it to the MSI via UART1.
 *
 * Command format: "LED:<CHANNEL>:<ON|OFF>:<DUTY>"
 * Examples:
 *   "LED:UV:ON:80"      — turn UV LED on at 80% duty
 *   "LED:RED:OFF:0"     — turn Red LED off
 *   "LED:GREEN:ON:100"  — turn Green LED on at full brightness
 */

const LED_CTRL_UUID = 'bb06';

const LED_CHANNEL_NAME: Record<LedName, string> = {
  uv:    'UV',
  red:   'RED',
  blue:  'BLUE',
  green: 'GREEN',
  ir:    'IR',
};

export class MsiController {
  constructor(private chars: Map<string, Characteristic>) {}

  async setLed(led: LedName, on: boolean, duty: number): Promise<void> {
    const char = this.chars.get(LED_CTRL_UUID);
    if (!char) throw new Error(`LED relay characteristic BB06 not found`);

    const channel = LED_CHANNEL_NAME[led];
    const state = on ? 'ON' : 'OFF';
    const clampedDuty = Math.max(0, Math.min(100, Math.round(duty)));
    const cmd = `LED:${channel}:${state}:${clampedDuty}`;

    await char.writeAsync(Buffer.from(cmd, 'utf8'), false);
  }

  async allOff(): Promise<void> {
    const leds: LedName[] = ['uv', 'red', 'blue', 'green', 'ir'];
    for (const led of leds) {
      try {
        await this.setLed(led, false, 0);
      } catch {
        // continue even if one LED fails
      }
    }
  }
}
