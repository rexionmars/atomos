import { create } from 'zustand';

export type ActivePage = 'capture' | 'analysis';

interface UIStore {
  activePage: ActivePage;
  setActivePage: (page: ActivePage) => void;
}

export const useUIStore = create<UIStore>((set) => ({
  activePage: 'capture',
  setActivePage: (page) => set({ activePage: page }),
}));
