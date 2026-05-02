import { ipcMain, dialog, BrowserWindow } from 'electron';
import fs from 'fs';
import { IPC_CHANNELS } from '../../shared/constants/ipc_channels';
import { registerCameraHandlers } from './camera.handlers';
import { registerBleHandlers } from './ble.handlers';
import { registerPythonHandlers } from './python.handlers';

export function registerAppHandlers(): void {
  ipcMain.handle(IPC_CHANNELS.APP_SELECT_DIRECTORY, async () => {
    const win = BrowserWindow.getFocusedWindow();
    if (!win) return null;

    const result = await dialog.showOpenDialog(win, {
      properties: ['openDirectory', 'createDirectory'],
    });

    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle(IPC_CHANNELS.APP_SAVE_FILE_DIALOG, async (_event, defaultName: string, filters?: { name: string; extensions: string[] }[]) => {
    const win = BrowserWindow.getFocusedWindow();
    if (!win) return null;

    const result = await dialog.showSaveDialog(win, {
      defaultPath: defaultName,
      filters: filters ?? [{ name: 'PNG Image', extensions: ['png'] }],
    });

    if (result.canceled || !result.filePath) return null;
    return result.filePath;
  });

  ipcMain.handle(IPC_CHANNELS.APP_WRITE_FILE, async (_event, filePath: string, data: string, encoding: 'utf8' | 'base64' = 'utf8') => {
    try {
      fs.writeFileSync(filePath, Buffer.from(data, encoding));
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  });

  ipcMain.handle(IPC_CHANNELS.APP_OPEN_FILE_DIALOG, async (_event, filters?: { name: string; extensions: string[] }[]) => {
    const win = BrowserWindow.getFocusedWindow();
    if (!win) return null;

    const result = await dialog.showOpenDialog(win, {
      properties: ['openFile'],
      filters: filters ?? [],
    });

    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });
}

export function registerAllHandlers(): void {
  registerAppHandlers();
  registerCameraHandlers();
  registerBleHandlers();
  registerPythonHandlers();
}
