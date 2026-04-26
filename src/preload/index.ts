import { contextBridge, ipcRenderer } from 'electron';
import { IPC_CHANNELS } from '../shared/constants/ipc_channels';

const electronAPI = {
  platform: process.platform,

  // Camera
  captureFrame: (dataUrl: string, band: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.CAMERA_CAPTURE_FRAME, dataUrl, band),

  // Application dialogs
  selectDirectory: () =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SELECT_DIRECTORY),

  saveFileDialog: (defaultName: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SAVE_FILE_DIALOG, defaultName),

  openFileDialog: (filters?: { name: string; extensions: string[] }[]) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_OPEN_FILE_DIALOG, filters),
};

contextBridge.exposeInMainWorld('electronAPI', electronAPI);
