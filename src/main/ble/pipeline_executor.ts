import type { PipelineStepDTO, PipelineProgressDTO } from '../../shared/types/ble.types';
import type { MsiController } from './msi_controller';

export interface CancelSignal {
  cancelled: boolean;
}

export interface PipelineCallbacks {
  onProgress: (progress: PipelineProgressDTO) => void;
  onStepReady: (band: string) => Promise<void>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function executePipeline(
  steps: PipelineStepDTO[],
  msi: MsiController,
  callbacks: PipelineCallbacks,
  cancelSignal: CancelSignal,
): Promise<{ cancelled: boolean; error?: string }> {
  const { onProgress, onStepReady } = callbacks;

  for (let i = 0; i < steps.length; i++) {
    if (cancelSignal.cancelled) {
      await msi.allOff().catch(() => {});
      return { cancelled: true };
    }

    const step = steps[i];

    try {
      // 1. Enable LED
      if (step.led) {
        await msi.setLed(step.led, true, step.duty);
      }

      // 2. Warmup phase
      onProgress({ currentStep: i + 1, totalSteps: steps.length, band: step.band, status: 'warming' });
      await sleep(step.warmupMs);

      if (cancelSignal.cancelled) {
        await msi.allOff().catch(() => {});
        return { cancelled: true };
      }

      // 3. Capture phase
      onProgress({ currentStep: i + 1, totalSteps: steps.length, band: step.band, status: 'capturing' });

      for (let f = 0; f < step.averageFrames; f++) {
        await onStepReady(step.band);
        if (f < step.averageFrames - 1) {
          await sleep(Math.floor(step.holdMs / step.averageFrames));
        }
      }

      // 4. Disable LED
      if (step.led) {
        await msi.setLed(step.led, false, 0);
      }

      // 5. Step done
      onProgress({ currentStep: i + 1, totalSteps: steps.length, band: step.band, status: 'done' });

    } catch (err) {
      await msi.allOff().catch(() => {});
      return { cancelled: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  return { cancelled: false };
}
