import { create } from 'zustand';

export type ActivePage = 'capture' | 'robot' | 'chemical' | 'spectral' | 'applied' | 'soil' | 'meat';

interface UIStore {
  activePage: ActivePage;
  setActivePage: (page: ActivePage) => void;
}

export const useUIStore = create<UIStore>((set) => ({
  activePage: 'capture',
  setActivePage: (page) => set({ activePage: page }),
}));
