import { create } from 'zustand';

export type ActivePage = 'capture' | 'analysis' | 'robot' | 'chemical' | 'spectral' | 'applied' | 'soil';

interface UIStore {
  activePage: ActivePage;
  setActivePage: (page: ActivePage) => void;
}

export const useUIStore = create<UIStore>((set) => ({
  activePage: 'capture',
  setActivePage: (page) => set({ activePage: page }),
}));
