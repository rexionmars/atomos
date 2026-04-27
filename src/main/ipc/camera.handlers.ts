import { ipcMain, dialog, BrowserWindow } from 'electron';
import { IPC_CHANNELS } from '../../shared/constants/ipc_channels';
import fs from 'fs';
import path from 'path';
import os from 'os';

export interface SaveFramePayload {
  band: string;
  dataUrl: string;
  wavelengthNm: number;
  timestamp: number;
}

export function registerCameraHandlers(): void {
  // Save a single base64 PNG frame to OS temp and return the path
  ipcMain.handle(IPC_CHANNELS.CAMERA_CAPTURE_FRAME, async (_event, dataUrl: string, band: string) => {
    const base64 = dataUrl.replace(/^data:image\/png;base64,/, '');
    const filename = `atomos_${band}_${Date.now()}.png`;
    const dest = path.join(os.tmpdir(), filename);
    fs.writeFileSync(dest, base64, 'base64');
    return { ok: true, path: dest };
  });

  // Save a complete multispectral session to a user-chosen directory.
  // Creates a timestamped subfolder containing one PNG per band + session.json metadata.
  ipcMain.handle(
    IPC_CHANNELS.CAMERA_SAVE_SESSION,
    async (_event, frames: SaveFramePayload[], sessionId: string) => {
      const win = BrowserWindow.getFocusedWindow();
      if (!win) return { ok: false, error: 'No window' };

      const result = await dialog.showOpenDialog(win, {
        title: 'Choose folder to save session',
        properties: ['openDirectory', 'createDirectory'],
      });

      if (result.canceled || result.filePaths.length === 0) {
        return { ok: false, cancelled: true };
      }

      const baseDir = result.filePaths[0];
      const sessionDir = path.join(baseDir, `atomos_session_${sessionId}`);
      fs.mkdirSync(sessionDir, { recursive: true });

      const savedPaths: Record<string, string> = {};

      for (const frame of frames) {
        const base64 = frame.dataUrl.replace(/^data:image\/png;base64,/, '');
        const filename = `${frame.band.toLowerCase()}_${frame.wavelengthNm}nm.png`;
        const dest = path.join(sessionDir, filename);
        fs.writeFileSync(dest, base64, 'base64');
        savedPaths[frame.band] = dest;
      }

      // Write session metadata
      const meta = {
        sessionId,
        savedAt: new Date().toISOString(),
        frames: frames.map((f) => ({
          band: f.band,
          wavelengthNm: f.wavelengthNm,
          timestamp: f.timestamp,
          file: savedPaths[f.band],
        })),
      };
      fs.writeFileSync(path.join(sessionDir, 'session.json'), JSON.stringify(meta, null, 2));

      return { ok: true, dir: sessionDir, paths: savedPaths };
    },
  );
}
