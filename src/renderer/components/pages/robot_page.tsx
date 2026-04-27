import React, { useEffect } from 'react';
import { useRobotStore, SERVO_LABELS } from '../../stores/robot.store';
import { usePipelineStore } from '../../stores/pipeline.store';
import BleConnectionBar from '../molecules/ble_connection_bar';
import ServoPanel from '../organisms/servo_panel';
import PipelinePanel from '../organisms/pipeline_panel';

// ─── Top strip card ───────────────────────────────────────────────────────────

interface CardProps {
  title: string;
  children: React.ReactNode;
}

const Card: React.FC<CardProps> = ({ title, children }) => (
  <div className="flex flex-col gap-2 bg-msi-card border border-msi-border p-3 rounded">
    <span className="text-[9px] font-mono text-msi-muted tracking-widest uppercase">{title}</span>
    {children}
  </div>
);

// ─── Mode card ────────────────────────────────────────────────────────────────

const ModeCard: React.FC = () => {
  const { isSequenceMode, setSequenceMode } = useRobotStore();
  return (
    <Card title="Motion Mode">
      <div className="flex gap-1.5">
        <button
          onClick={() => setSequenceMode(false)}
          className={`flex-1 py-1 text-[9px] font-mono uppercase tracking-wider border transition-colors ${
            !isSequenceMode
              ? 'border-msi-accent text-msi-accent bg-msi-accent/10'
              : 'border-msi-border text-msi-muted hover:border-msi-text hover:text-msi-text'
          }`}
        >
          Simultaneous
        </button>
        <button
          onClick={() => setSequenceMode(true)}
          className={`flex-1 py-1 text-[9px] font-mono uppercase tracking-wider border transition-colors ${
            isSequenceMode
              ? 'border-msi-accent text-msi-accent bg-msi-accent/10'
              : 'border-msi-border text-msi-muted hover:border-msi-text hover:text-msi-text'
          }`}
        >
          Sequential
        </button>
      </div>
    </Card>
  );
};

// ─── Pipeline summary card ────────────────────────────────────────────────────

const PipelineSummaryCard: React.FC = () => {
  const { steps, isRunning, completedBands, totalSteps } = usePipelineStore();
  const estimatedSec = steps.reduce((s, step) => s + step.warmupMs + step.holdMs, 0) / 1000;

  return (
    <Card title="Pipeline">
      <div className="flex flex-col gap-1">
        <div className="flex justify-between">
          <span className="text-[10px] font-mono text-msi-muted">Bands</span>
          <span className="text-[10px] font-mono text-msi-text">{steps.length}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-[10px] font-mono text-msi-muted">Est. time</span>
          <span className="text-[10px] font-mono text-msi-text">{estimatedSec.toFixed(1)}s</span>
        </div>
        {isRunning && (
          <div className="flex justify-between">
            <span className="text-[10px] font-mono text-msi-amber animate-pulse">Running</span>
            <span className="text-[10px] font-mono text-msi-amber">{completedBands.length}/{totalSteps}</span>
          </div>
        )}
      </div>
    </Card>
  );
};

// ─── Connection card ──────────────────────────────────────────────────────────

const ConnectionCard: React.FC = () => {
  const { connected, address, scannedDevices, isScanning, scan, connect, disconnect } = useRobotStore();

  return (
    <div className="bg-msi-bg p-3">
      <span className="block text-[9px] font-mono text-msi-muted tracking-widest uppercase mb-2">
        Robot Device
      </span>
      <BleConnectionBar
        device="robot"
        label="SCARA + MSI"
        connected={connected}
        address={address}
        scannedDevices={scannedDevices}
        isScanning={isScanning}
        onScan={scan}
        onConnect={connect}
        onDisconnect={disconnect}
      />
    </div>
  );
};

// ─── Main RobotPage ───────────────────────────────────────────────────────────

const RobotPage: React.FC = () => {
  const {
    connected,
    address,
    servoAngles,
    error,
    subscribeToEvents,
    clearError,
  } = useRobotStore();

  useEffect(() => {
    const cleanup = subscribeToEvents();
    return cleanup;
  }, [subscribeToEvents]);

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Error banner */}
      {error && (
        <div className="flex-shrink-0 flex items-center gap-3 px-4 py-2 bg-msi-red/10 border-b border-msi-red/30">
          <span className="text-[10px] font-mono text-msi-red flex-1">{error}</span>
          <button onClick={clearError} className="text-[10px] font-mono text-msi-muted hover:text-msi-text">✕</button>
        </div>
      )}

      {/* Top strip — 3 cards (Connection, Motion Mode, Pipeline) */}
      <div className="flex-shrink-0 grid grid-cols-3 gap-px bg-msi-border border-b border-msi-border">
        <ConnectionCard />
        <div className="bg-msi-bg">
          <ModeCard />
        </div>
        <div className="bg-msi-bg">
          <PipelineSummaryCard />
        </div>
      </div>

      {/* Body — 3 columns */}
      <div className="flex flex-1 overflow-hidden gap-px bg-msi-border">
        {/* Left — Servo control */}
        <div className="w-64 flex-shrink-0 bg-msi-bg overflow-y-auto p-3">
          <span className="block text-[9px] font-mono text-msi-muted tracking-widest uppercase mb-3">
            Servo Control
          </span>
          <ServoPanel />
        </div>

        {/* Center — System status */}
        <div className="flex-1 bg-msi-bg overflow-y-auto p-4 flex flex-col gap-4">
          <span className="text-[9px] font-mono text-msi-muted tracking-widest uppercase">
            System Status
          </span>

          {/* Connection status card */}
          <div className="bg-msi-surface border border-msi-border rounded p-3 flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <span className={`w-2 h-2 rounded-full flex-shrink-0 ${connected ? 'bg-msi-green animate-pulse' : 'bg-msi-muted'}`} />
              <span className="text-xs font-mono text-msi-text">
                {connected ? 'Robot connected' : 'Disconnected'}
              </span>
            </div>
            {address && (
              <span className="text-[9px] font-mono text-msi-muted">{address}</span>
            )}
            {connected && (
              <span className="text-[9px] font-mono text-msi-muted leading-relaxed">
                MSI LED controller reachable via Robot UART relay (BB06)
              </span>
            )}
          </div>

          {/* Live servo angles */}
          {connected && (
            <div className="bg-msi-surface border border-msi-border rounded p-3">
              <span className="block text-[9px] font-mono text-msi-muted uppercase tracking-wider mb-2">
                Live Angles
              </span>
              <div className="grid grid-cols-4 gap-2">
                {(SERVO_LABELS).map((name, i) => (
                  <div key={name} className="flex flex-col items-center gap-0.5">
                    <span className="text-[8px] font-mono text-msi-muted uppercase">{name}</span>
                    <span className="text-sm font-mono text-msi-accent">{servoAngles[i]}°</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* LED status info */}
          {connected && (
            <div className="bg-msi-surface border border-msi-border rounded p-3 flex flex-col gap-1.5">
              <span className="text-[9px] font-mono text-msi-muted uppercase tracking-wider">
                MSI LED Channels
              </span>
              {(['UV', 'Blue', 'Green', 'Red', 'IR'] as const).map((band) => (
                <div key={band} className="flex items-center gap-2">
                  <span
                    className="w-2 h-2 rounded-full flex-shrink-0"
                    style={{
                      backgroundColor:
                        band === 'UV' ? '#8b5cf6'
                        : band === 'Blue' ? '#3b82f6'
                        : band === 'Green' ? '#22c55e'
                        : band === 'Red' ? '#ef4444'
                        : '#f0a500',
                    }}
                  />
                  <span className="text-[10px] font-mono text-msi-muted flex-1">{band}</span>
                  <span className="text-[9px] font-mono text-msi-muted">via BB06 relay</span>
                </div>
              ))}
            </div>
          )}

          {/* Instructions when disconnected */}
          {!connected && (
            <div className="flex flex-col items-center justify-center flex-1 gap-3 text-center">
              <span className="text-[10px] font-mono text-msi-muted tracking-wider">
                No device connected
              </span>
              <span className="text-[9px] font-mono text-msi-muted max-w-xs leading-relaxed">
                Scan and connect to the Robot ESP32-C3 ("ScaraRobot").
                Servo and MSI LED controls become available after connection.
                LED commands are relayed automatically through the robot to the MSI module via UART.
              </span>
            </div>
          )}
        </div>

        {/* Right — Pipeline */}
        <div className="w-72 flex-shrink-0 bg-msi-bg overflow-y-auto p-3 flex flex-col">
          <span className="block text-[9px] font-mono text-msi-muted tracking-widest uppercase mb-3">
            Capture Pipeline
          </span>
          <div className="flex-1">
            <PipelinePanel />
          </div>
        </div>
      </div>
    </div>
  );
};

export default RobotPage;
