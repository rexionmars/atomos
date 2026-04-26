import { ipcMain } from 'electron';
import { IPC_CHANNELS } from '../../shared/constants/ipc_channels';
import fs from 'fs';
import path from 'path';
import os from 'os';

export function registerCameraHandlers(): void {
  // Save a base64 PNG frame to a temp file and return the path
  ipcMain.handle(IPC_CHANNELS.CAMERA_CAPTURE_FRAME, async (_event, dataUrl: string, band: string) => {
    const base64 = dataUrl.replace(/^data:image\/png;base64,/, '');
    const filename = `atomos_${band}_${Date.now()}.png`;
    const dest = path.join(os.tmpdir(), filename);
    fs.writeFileSync(dest, base64, 'base64');
    return { ok: true, path: dest };
  });
}
