import React from 'react';
import type { PipelineStepDTO } from '../../../shared/types/ble.types';

const BAND_COLORS: Record<string, string> = {
  UV:    '#8b5cf6',
  Blue:  '#3b82f6',
  Green: '#22c55e',
  Red:   '#ef4444',
  IR:    '#f0a500',
};

interface PipelineStepRowProps {
  step: PipelineStepDTO;
  index: number;
  isActive: boolean;
  isDone: boolean;
  activeStatus?: 'warming' | 'capturing' | 'done' | 'idle';
  onUpdate: (index: number, updated: Partial<PipelineStepDTO>) => void;
  disabled?: boolean;
}

const PipelineStepRow: React.FC<PipelineStepRowProps> = ({
  step,
  index,
  isActive,
  isDone,
  activeStatus,
  onUpdate,
  disabled = false,
}) => {
  const color = BAND_COLORS[step.band] ?? '#5a5a5a';

  return (
    <div
      className={`flex items-center gap-2 px-2 py-2 rounded transition-colors ${
        isActive ? 'bg-msi-card border border-msi-border' : 'hover:bg-msi-surface'
      } ${isDone ? 'opacity-50' : ''}`}
    >
      {/* Band color dot */}
      <div
        className="w-2 h-2 rounded-full flex-shrink-0"
        style={{ backgroundColor: color }}
      />

      {/* Band name */}
      <span className="text-[10px] font-mono text-msi-text uppercase tracking-wider w-10 flex-shrink-0">
        {step.band}
      </span>

      {/* Duty slider */}
      <div className="flex items-center gap-1 flex-1">
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={step.duty}
          disabled={disabled}
          onChange={(e) => onUpdate(index, { duty: Number(e.target.value) })}
          className="servo-slider flex-1"
          style={{ '--pct': `${step.duty}%` } as React.CSSProperties}
        />
        <span className="text-[9px] font-mono text-msi-muted w-8 text-right">{step.duty}%</span>
      </div>

      {/* Warmup ms */}
      <input
        type="number"
        min={0}
        max={5000}
        step={50}
        value={step.warmupMs}
        disabled={disabled}
        onChange={(e) => onUpdate(index, { warmupMs: Number(e.target.value) })}
        className="w-14 bg-msi-panel border border-msi-border text-[9px] font-mono text-msi-muted text-right px-1 py-0.5 focus:outline-none focus:border-msi-accent"
      />
      <span className="text-[9px] font-mono text-msi-muted flex-shrink-0">ms</span>

      {/* Status indicator */}
      <div className="w-14 flex-shrink-0 text-right">
        {isActive && activeStatus === 'warming' && (
          <span className="text-[9px] font-mono text-msi-amber animate-pulse">warming</span>
        )}
        {isActive && activeStatus === 'capturing' && (
          <span className="text-[9px] font-mono text-msi-green animate-pulse">capture</span>
        )}
        {isDone && (
          <span className="text-[9px] font-mono text-msi-muted">done</span>
        )}
      </div>
    </div>
  );
};

export default PipelineStepRow;
