import { ipcMain } from 'electron';
import { IPC_CHANNELS } from '../../shared/constants/ipc_channels';
import {
  isPythonReady,
  pyHealth,
  pyAnalyseSession,
  pyAnalyseSpectrum,
  pyAnalyseBandStats,
  pyAnalyseROI,
  pyAnalysePCA,
} from '../python/python_server';

export function registerPythonHandlers(): void {
  ipcMain.handle(IPC_CHANNELS.PY_STATUS, () => ({
    ready: isPythonReady(),
  }));

  ipcMain.handle(IPC_CHANNELS.PY_HEALTH, async () => {
    try {
      return await pyHealth();
    } catch (e: unknown) {
      return { error: String(e) };
    }
  });

  ipcMain.handle(IPC_CHANNELS.PY_ANALYSE_SESSION, async (_event, body: unknown) => {
    try {
      return await pyAnalyseSession(body);
    } catch (e: unknown) {
      return { error: String(e) };
    }
  });

  ipcMain.handle(IPC_CHANNELS.PY_ANALYSE_SPECTRUM, async (_event, body: unknown) => {
    try {
      return await pyAnalyseSpectrum(body);
    } catch (e: unknown) {
      return { error: String(e) };
    }
  });

  ipcMain.handle(IPC_CHANNELS.PY_ANALYSE_BANDSTATS, async (_event, body: unknown) => {
    try {
      return await pyAnalyseBandStats(body);
    } catch (e: unknown) {
      return { error: String(e) };
    }
  });

  ipcMain.handle(IPC_CHANNELS.PY_ANALYSE_ROI, async (_event, body: unknown) => {
    try {
      return await pyAnalyseROI(body);
    } catch (e: unknown) {
      return { error: String(e) };
    }
  });

  ipcMain.handle(IPC_CHANNELS.PY_ANALYSE_PCA, async (_event, body: unknown) => {
    try {
      return await pyAnalysePCA(body);
    } catch (e: unknown) {
      return { error: String(e) };
    }
  });
}
