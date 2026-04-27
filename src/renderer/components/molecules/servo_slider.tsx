import React, { useState, useCallback } from 'react';
import type { ServoIndex } from '../../../shared/types/robot.types';

interface ServoSliderProps {
  index: ServoIndex;
  label: string;
  value: number;
  liveValue: number;
  onChange: (angle: number) => void;
  onCommit: (angle: number) => void;
  disabled?: boolean;
}

const ServoSlider: React.FC<ServoSliderProps> = ({
  index,
  label,
  value,
  liveValue,
  onChange,
  onCommit,
  disabled = false,
}) => {
  const [inputVal, setInputVal] = useState(String(value));

  const pct = (value / 360) * 100;
  const livePct = (liveValue / 360) * 100;
  const delta = Math.abs(value - liveValue);

  const handleSliderChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const v = Number(e.target.value);
    setInputVal(String(v));
    onChange(v);
  }, [onChange]);

  const handleSliderCommit = useCallback((e: React.MouseEvent | React.TouchEvent) => {
    const target = e.currentTarget as HTMLInputElement;
    onCommit(Number(target.value));
  }, [onCommit]);

  const handleInputChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setInputVal(e.target.value);
    const v = parseInt(e.target.value, 10);
    if (!isNaN(v) && v >= 0 && v <= 360) {
      onChange(v);
    }
  }, [onChange]);

  const handleInputKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      const v = parseInt(inputVal, 10);
      const clamped = Math.max(0, Math.min(360, isNaN(v) ? value : v));
      setInputVal(String(clamped));
      onChange(clamped);
      onCommit(clamped);
    }
  }, [inputVal, value, onChange, onCommit]);

  const handleInputBlur = useCallback(() => {
    const v = parseInt(inputVal, 10);
    const clamped = Math.max(0, Math.min(360, isNaN(v) ? value : v));
    setInputVal(String(clamped));
    if (clamped !== value) {
      onChange(clamped);
      onCommit(clamped);
    }
  }, [inputVal, value, onChange, onCommit]);

  // Sync inputVal if value changes externally
  React.useEffect(() => {
    setInputVal(String(value));
  }, [value]);

  return (
    <div className={`flex flex-col gap-1 ${disabled ? 'opacity-40 pointer-events-none' : ''}`}>
      {/* Label row */}
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-mono text-msi-muted tracking-widest uppercase">
          S{index + 1} — {label}
        </span>
        <div className="flex items-center gap-2">
          {delta > 2 && (
            <span className="text-[9px] font-mono text-msi-amber">live {liveValue}°</span>
          )}
          <input
            type="number"
            min={0}
            max={360}
            value={inputVal}
            onChange={handleInputChange}
            onKeyDown={handleInputKeyDown}
            onBlur={handleInputBlur}
            className="w-14 bg-msi-panel border border-msi-border rounded px-1.5 py-0.5 text-xs font-mono text-msi-accent text-right focus:outline-none focus:border-msi-accent"
          />
          <span className="text-[10px] font-mono text-msi-muted">°</span>
        </div>
      </div>

      {/* Slider track */}
      <div className="relative h-5 flex items-center">
        {/* Live value indicator */}
        {delta > 2 && (
          <div
            className="absolute w-1.5 h-1.5 rounded-full bg-msi-amber opacity-60 -translate-x-1/2 pointer-events-none z-10"
            style={{ left: `${livePct}%` }}
          />
        )}
        <input
          type="range"
          min={0}
          max={360}
          step={1}
          value={value}
          onChange={handleSliderChange}
          onMouseUp={handleSliderCommit}
          onTouchEnd={handleSliderCommit}
          className="servo-slider w-full"
          style={{ '--pct': `${pct}%` } as React.CSSProperties}
        />
      </div>
    </div>
  );
};

export default ServoSlider;
