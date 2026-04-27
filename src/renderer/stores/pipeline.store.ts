import { create } from 'zustand';
import type { PipelineStepDTO, PipelineProgressDTO } from '../../shared/types/ble.types';

const DEFAULT_STEPS: PipelineStepDTO[] = [
  { band: 'UV',    led: 'uv',    duty: 80, warmupMs: 500, holdMs: 200, averageFrames: 1 },
  { band: 'Blue',  led: 'blue',  duty: 80, warmupMs: 300, holdMs: 200, averageFrames: 1 },
  { band: 'Green', led: 'green', duty: 80, warmupMs: 300, holdMs: 200, averageFrames: 1 },
  { band: 'Red',   led: 'red',   duty: 80, warmupMs: 300, holdMs: 200, averageFrames: 1 },
  { band: 'IR',    led: 'ir',    duty: 80, warmupMs: 400, holdMs: 200, averageFrames: 1 },
];

interface PipelineStore {
  steps: PipelineStepDTO[];
  isRunning: boolean;
  currentStep: number;
  totalSteps: number;
  currentBand: string;
  currentStatus: 'warming' | 'capturing' | 'done' | 'idle';
  completedBands: string[];
  error: string | null;

  setSteps: (steps: PipelineStepDTO[]) => void;
  updateStep: (index: number, updated: Partial<PipelineStepDTO>) => void;
  resetSteps: () => void;
  startPipeline: () => Promise<void>;
  cancelPipeline: () => Promise<void>;
  subscribeToEvents: (onStepReady: (band: string) => void) => () => void;
  clearError: () => void;
}

export { DEFAULT_STEPS };

export const usePipelineStore = create<PipelineStore>((set, get) => ({
  steps: DEFAULT_STEPS,
  isRunning: false,
  currentStep: 0,
  totalSteps: 0,
  currentBand: '',
  currentStatus: 'idle',
  completedBands: [],
  error: null,

  setSteps: (steps) => set({ steps }),

  updateStep: (index, updated) => {
    set((state) => {
      const next = [...state.steps];
      next[index] = { ...next[index], ...updated };
      return { steps: next };
    });
  },

  resetSteps: () => set({ steps: DEFAULT_STEPS }),

  startPipeline: async () => {
    const { steps } = get();
    set({
      isRunning: true,
      currentStep: 0,
      totalSteps: steps.length,
      currentBand: '',
      currentStatus: 'idle',
      completedBands: [],
      error: null,
    });
    try {
      await window.electronAPI.pipelineStart(steps);
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Pipeline failed', isRunning: false });
    }
  },

  cancelPipeline: async () => {
    try {
      await window.electronAPI.pipelineCancel();
    } catch {
      // ignore
    }
    set({ isRunning: false, currentStatus: 'idle' });
  },

  subscribeToEvents: (onStepReady: (band: string) => void) => {
    const removeProgress = window.electronAPI.onPipelineProgress((progress: PipelineProgressDTO) => {
      set({
        currentStep: progress.currentStep,
        totalSteps: progress.totalSteps,
        currentBand: progress.band,
        currentStatus: progress.status,
      });
      if (progress.status === 'done') {
        set((state) => ({
          completedBands: [...state.completedBands, progress.band],
        }));
      }
    });

    const removeStepReady = window.electronAPI.onPipelineStepReady((info: { band: string }) => {
      onStepReady(info.band);
    });

    const removeComplete = window.electronAPI.onPipelineComplete((result) => {
      set({
        isRunning: false,
        currentStatus: 'idle',
        error: result.error ?? null,
      });
    });

    return () => {
      removeProgress();
      removeStepReady();
      removeComplete();
    };
  },

  clearError: () => set({ error: null }),
}));
