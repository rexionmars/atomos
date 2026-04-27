import React from 'react';
import ServoSlider from '../molecules/servo_slider';
import { useRobotStore, SERVO_LABELS } from '../../stores/robot.store';
import type { ServoIndex } from '../../../shared/types/robot.types';

const ScaraVisualizer: React.FC<{ angles: [number, number, number, number] }> = ({ angles }) => {
  const L = [65, 50, 38, 28];
  const cx = 150;
  const cy = 200;

  const points: { x: number; y: number }[] = [{ x: cx, y: cy }];
  let cumAngle = 0;
  for (let i = 0; i < 4; i++) {
    cumAngle += angles[i] - 180;
    const rad = (cumAngle * Math.PI) / 180;
    const prev = points[points.length - 1];
    points.push({
      x: prev.x + L[i] * Math.cos(rad),
      y: prev.y - L[i] * Math.sin(rad),
    });
  }

  return (
    <svg
      viewBox="0 0 300 280"
      className="w-full h-full"
      style={{ maxHeight: 220 }}
    >
      {/* Grid lines */}
      {[50, 100, 150, 200, 250].map((y) => (
        <line key={y} x1={0} y1={y} x2={300} y2={y} stroke="#2e2e2e" strokeWidth={0.5} />
      ))}
      {[50, 100, 150, 200, 250].map((x) => (
        <line key={x} x1={x} y1={0} x2={x} y2={280} stroke="#2e2e2e" strokeWidth={0.5} />
      ))}

      {/* Arm segments */}
      {points.slice(0, -1).map((p, i) => (
        <line
          key={i}
          x1={p.x}
          y1={p.y}
          x2={points[i + 1].x}
          y2={points[i + 1].y}
          stroke={i === 0 ? '#e85d04' : '#5a5a5a'}
          strokeWidth={i === 0 ? 3 : 2}
          strokeLinecap="round"
        />
      ))}

      {/* Joints */}
      {points.slice(0, -1).map((p, i) => (
        <circle
          key={i}
          cx={p.x}
          cy={p.y}
          r={i === 0 ? 5 : 3.5}
          fill={i === 0 ? '#e85d04' : '#1f1f1f'}
          stroke={i === 0 ? '#e85d04' : '#5a5a5a'}
          strokeWidth={1.5}
        />
      ))}

      {/* End-effector */}
      {(() => {
        const ep = points[points.length - 1];
        return (
          <>
            <line x1={ep.x - 5} y1={ep.y} x2={ep.x + 5} y2={ep.y} stroke="#e85d04" strokeWidth={1.5} />
            <line x1={ep.x} y1={ep.y - 5} x2={ep.x} y2={ep.y + 5} stroke="#e85d04" strokeWidth={1.5} />
            <circle cx={ep.x} cy={ep.y} r={2.5} fill="#e85d04" />
          </>
        );
      })()}

      {/* Base platform */}
      <rect x={cx - 14} y={cy + 4} width={28} height={6} rx={2} fill="#2e2e2e" />
    </svg>
  );
};

const ServoPanel: React.FC = () => {
  const {
    connected,
    servoAngles,
    targetAngles,
    isSequenceMode,
    isSending,
    setTargetAngle,
    sendServo,
    sendAllServos,
    setSequenceMode,
  } = useRobotStore();

  return (
    <div className="flex flex-col h-full gap-3">
      {/* SCARA visualizer */}
      <div className="flex-shrink-0 bg-msi-surface border border-msi-border rounded p-2 flex items-center justify-center">
        <ScaraVisualizer angles={servoAngles} />
      </div>

      {/* Servo sliders */}
      <div className="flex flex-col gap-3 flex-1">
        {([0, 1, 2, 3] as ServoIndex[]).map((i) => (
          <ServoSlider
            key={i}
            index={i}
            label={SERVO_LABELS[i]}
            value={targetAngles[i]}
            liveValue={servoAngles[i]}
            disabled={!connected}
            onChange={(angle) => setTargetAngle(i, angle)}
            onCommit={(angle) => {
              if (!isSequenceMode) {
                sendServo(i, angle);
              }
            }}
          />
        ))}
      </div>

      {/* Controls */}
      <div className="flex-shrink-0 flex flex-col gap-2">
        <button
          onClick={sendAllServos}
          disabled={!connected || isSending}
          className="w-full py-1.5 text-[10px] font-mono uppercase tracking-widest bg-msi-accent text-white hover:opacity-90 transition-opacity disabled:opacity-40"
        >
          {isSending ? 'Sending…' : 'Send All'}
        </button>

        <button
          onClick={() => setSequenceMode(!isSequenceMode)}
          className={`w-full py-1.5 text-[10px] font-mono uppercase tracking-widest border transition-colors ${
            isSequenceMode
              ? 'border-msi-accent text-msi-accent'
              : 'border-msi-border text-msi-muted hover:border-msi-text hover:text-msi-text'
          }`}
        >
          {isSequenceMode ? '⟳ Sequential ON' : '⟳ Sequential OFF'}
        </button>
      </div>
    </div>
  );
};

export default ServoPanel;
