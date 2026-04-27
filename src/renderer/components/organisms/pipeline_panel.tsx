import React, { useEffect, useRef } from 'react';
import PipelineStepRow from '../molecules/pipeline_step_row';
import { usePipelineStore } from '../../stores/pipeline.store';
import { useCameraStore } from '../../stores/camera.store';

const PipelinePanel: React.FC = () => {
  const {
    steps,
    isRunning,
    currentStep,
    totalSteps,
    currentBand,
    currentStatus,
    completedBands,
    error,
    updateStep,
    resetSteps,
    startPipeline,
    cancelPipeline,
    subscribeToEvents,
    clearError,
  } = usePipelineStore();

  const { captureFrame, saveFrame } = useCameraStore();
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    // Find the video element from the capture page (shared DOM)
    videoRef.current = document.querySelector('video') as HTMLVideoElement | null;
  });

  useEffect(() => {
    const cleanup = subscribeToEvents(async (band: string) => {
      // Capture frame from current video element
      const video = document.querySelector('video') as HTMLVideoElement | null;
      const step = steps.find((s) => s.band === band);
      const wavelength = band === 'UV' ? 365
        : band === 'Blue' ? 450
        : band === 'Green' ? 530
        : band === 'Red' ? 660
        : band === 'IR' ? 850
        : 0;

      if (video) {
        const frame = await captureFrame(video, band, wavelength);
        if (frame) {
          await saveFrame(frame.dataUrl, band);
        }
      }

      // Signal main process that capture is done
      window.electronAPI.pipelineStepCaptured();
    });

    return cleanup;
  }, [steps, captureFrame, saveFrame, subscribeToEvents]);

  const progressPct = totalSteps > 0 ? Math.round((currentStep / totalSteps) * 100) : 0;

  return (
    <div className="flex flex-col h-full gap-2">
      {/* Steps list */}
      <div className="flex-1 overflow-y-auto flex flex-col gap-0.5">
        {steps.map((step, i) => {
          const stepNum = i + 1;
          const isActive = isRunning && currentBand === step.band && currentStatus !== 'idle';
          const isDone = completedBands.includes(step.band);

          return (
            <PipelineStepRow
              key={step.band}
              step={step}
              index={i}
              isActive={isActive}
              isDone={isDone}
              activeStatus={isActive ? currentStatus : undefined}
              onUpdate={updateStep}
              disabled={isRunning}
            />
          );
        })}
      </div>

      {/* Progress bar */}
      {isRunning && (
        <div className="flex-shrink-0 flex flex-col gap-1">
          <div className="flex justify-between items-center">
            <span className="text-[9px] font-mono text-msi-muted">
              {currentBand && `${currentBand} — ${currentStatus}`}
            </span>
            <span className="text-[9px] font-mono text-msi-muted">
              {currentStep}/{totalSteps}
            </span>
          </div>
          <div className="h-1 bg-msi-border rounded overflow-hidden">
            <div
              className="h-full bg-msi-accent transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      )}

      {/* Error */}
      {error && (
        <div className="flex-shrink-0 flex items-center gap-2 px-2 py-1.5 bg-msi-red/10 border border-msi-red/30 rounded">
          <span className="text-[9px] font-mono text-msi-red flex-1">{error}</span>
          <button onClick={clearError} className="text-[9px] font-mono text-msi-muted hover:text-msi-text">✕</button>
        </div>
      )}

      {/* Actions */}
      <div className="flex-shrink-0 flex flex-col gap-1.5">
        {!isRunning ? (
          <>
            <button
              onClick={startPipeline}
              className="w-full py-1.5 text-[10px] font-mono uppercase tracking-widest bg-msi-accent text-white hover:opacity-90 transition-opacity"
            >
              ▶ Start Pipeline
            </button>
            <button
              onClick={resetSteps}
              className="w-full py-1 text-[10px] font-mono uppercase tracking-wider border border-msi-border text-msi-muted hover:text-msi-text hover:border-msi-text transition-colors"
            >
              Reset Defaults
            </button>
          </>
        ) : (
          <button
            onClick={cancelPipeline}
            className="w-full py-1.5 text-[10px] font-mono uppercase tracking-widest border border-msi-red text-msi-red hover:bg-msi-red hover:text-white transition-colors"
          >
            ■ Cancel
          </button>
        )}
      </div>
    </div>
  );
};

export default PipelinePanel;
