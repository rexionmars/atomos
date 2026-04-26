export {};

declare global {
  interface Window {
    electronAPI: {
      platform: string;
      captureFrame: (dataUrl: string, band: string) => Promise<{ ok: boolean; path: string }>;
      selectDirectory: () => Promise<string | null>;
      saveFileDialog: (defaultName: string) => Promise<string | null>;
      openFileDialog: (filters?: { name: string; extensions: string[] }[]) => Promise<string | null>;
    };
  }
}
