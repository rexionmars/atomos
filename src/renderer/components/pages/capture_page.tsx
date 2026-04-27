import React, { useEffect, useRef, useCallback, useState } from 'react';
import { useCameraStore } from '../../stores/camera.store';
import { usePipelineStore } from '../../stores/pipeline.store';
import { useRobotStore } from '../../stores/robot.store';
import Badge from '../atoms/badge';
import Button from '../atoms/button';
import PipelineStepRow from '../molecules/pipeline_step_row';

// ── Shared primitives ──────────────────────────────────────────────────────

interface CardProps {
  title: string;
  subtitle?: string;
  badge?: { label: string; variant: 'active' | 'idle' | 'action' | 'warning' };
  children: React.ReactNode;
}
const Card: React.FC<CardProps> = ({ title, subtitle, badge, children }) => (
  <div className="flex-1 bg-msi-card border border-msi-border px-4 py-2.5 flex flex-col gap-2 min-w-0">
    <div className="flex items-center gap-2">
      <span className="text-[11px] font-semibold tracking-widest text-msi-text uppercase">{title}</span>
      {badge && (
        <span className={`text-[9px] font-bold tracking-widest px-1.5 py-0.5 rounded-sm uppercase ${
          badge.variant === 'active'  ? 'bg-msi-green/20 text-msi-green'
          : badge.variant === 'action'  ? 'bg-msi-accent text-white'
          : badge.variant === 'warning' ? 'bg-msi-amber/20 text-msi-amber'
          : 'bg-msi-muted/20 text-msi-muted'
        }`}>
          {badge.label}
        </span>
      )}
      {subtitle && <span className="text-[9px] font-mono text-msi-muted ml-auto">{subtitle}</span>}
    </div>
    <div className="flex flex-col gap-1.5">{children}</div>
  </div>
);

interface CardRowProps { label: string; value: React.ReactNode; }
const CardRow: React.FC<CardRowProps> = ({ label, value }) => (
  <div className="flex items-center justify-between">
    <span className="text-[11px] text-msi-muted">{label}</span>
    <span className="text-[11px] text-msi-text font-mono">{value}</span>
  </div>
);

interface SectionProps { title: string; children: React.ReactNode; }
const Section: React.FC<SectionProps> = ({ title, children }) => (
  <div className="border-b border-msi-border px-3 py-3">
    <div className="text-[9px] font-mono font-semibold tracking-widest text-msi-muted uppercase mb-2">{title}</div>
    {children}
  </div>
);

// ── Spectral band metadata ─────────────────────────────────────────────────

const BAND_META = [
  { name: 'UV',    nm: 365, color: '#8b5cf6' },
  { name: 'Blue',  nm: 450, color: '#3b82f6' },
  { name: 'Green', nm: 530, color: '#22c55e' },
  { name: 'Red',   nm: 660, color: '#ef4444' },
  { name: 'IR',    nm: 850, color: '#f97316' },
];

interface BandDotRowProps {
  name: string; nm: number; color: string;
  active: boolean; captured: boolean;
}
const BandDotRow: React.FC<BandDotRowProps> = ({ name, nm, color, active, captured }) => (
  <div className="flex items-center gap-2 py-0.5">
    <span
      className={`w-2 h-2 rounded-full flex-shrink-0 ${active ? 'animate-pulse' : ''} ${captured || active ? 'opacity-100' : 'opacity-25'}`}
      style={{ backgroundColor: color }}
    />
    <span className={`text-[10px] font-mono uppercase flex-1 ${captured ? 'text-msi-text' : 'text-msi-muted'}`}>
      {name}
    </span>
    <span className="text-[9px] font-mono text-msi-muted">{nm} nm</span>
    {captured && <span className="text-[9px] font-mono text-msi-green">✓</span>}
    {active   && <span className="text-[9px] font-mono text-msi-amber animate-pulse">●</span>}
  </div>
);

// ── Main CapturePage ───────────────────────────────────────────────────────

const CapturePage: React.FC = () => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [pendingAddress, setPendingAddress] = React.useState('');
  const [monoMode, setMonoMode] = useState(false);

  // Camera
  const {
    devices, selectedDeviceId, selectDevice,
    stream, isStreaming,
    enumerateDevices, startStream, stopStream,
    captureFrame, saveFrame, capturedFrames,
    registerVideoEl, captureCurrentFrame,
  } = useCameraStore();

  // BLE / Robot
  const {
    connected: bleConnected, address: bleAddress,
    scannedDevices, isScanning,
    scan, connect, disconnect,
    subscribeToEvents: subscribeRobotEvents,
  } = useRobotStore();

  // Pipeline
  const {
    steps, isRunning, currentStep, totalSteps,
    currentBand, currentStatus, completedBands,
    error: pipelineError,
    updateStep, resetSteps, startPipeline, cancelPipeline,
    subscribeToEvents: subscribePipelineEvents,
    clearError,
  } = usePipelineStore();

  // ── Lifecycle ─────────────────────────────────────────────────────────

  useEffect(() => {
    enumerateDevices();
    navigator.mediaDevices.addEventListener('devicechange', enumerateDevices);
    return () => navigator.mediaDevices.removeEventListener('devicechange', enumerateDevices);
  }, [enumerateDevices]);

  useEffect(() => {
    registerVideoEl(videoRef.current);
    return () => registerVideoEl(null);
  }, [registerVideoEl]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = stream;
  }, [stream]);

  useEffect(() => () => stopStream(), [stopStream]);

  useEffect(() => {
    const cleanup = subscribeRobotEvents();
    return cleanup;
  }, [subscribeRobotEvents]);

  // Pipeline: capture frame on each STEP_READY
  useEffect(() => {
    const cleanup = subscribePipelineEvents(async (band: string) => {
      const meta = BAND_META.find((b) => b.name === band);
      const frame = await captureCurrentFrame(band, meta?.nm ?? 0);
      if (frame) await saveFrame(frame.dataUrl, band);
      window.electronAPI.pipelineStepCaptured();
    });
    return cleanup;
  }, [captureCurrentFrame, saveFrame, subscribePipelineEvents]);

  // ── Derived ───────────────────────────────────────────────────────────

  const track    = stream?.getVideoTracks()[0];
  const settings = track?.getSettings();
  const resStr   = settings?.width ? `${settings.width}×${settings.height}` : '--';
  const fpsStr   = settings?.frameRate ? `${Math.round(settings.frameRate)} fps` : '--';
  const capturedNames  = capturedFrames.map((f) => f.band);
  const progressPct    = totalSteps > 0 ? Math.round((currentStep / totalSteps) * 100) : 0;

  const handleCapture = useCallback(async () => {
    if (!videoRef.current) return;
    const frame = await captureFrame(videoRef.current, 'manual', 0);
    if (frame) await saveFrame(frame.dataUrl, 'manual');
  }, [captureFrame, saveFrame]);

  // ─────────────────────────────────────────────────────────────────────
  return (
    <div className="flex flex-col h-full bg-msi-bg">

      {/* ── Top strip ──────────────────────────────────────────────── */}
      <div className="flex gap-px border-b border-msi-border bg-msi-border shrink-0">

        {/* Card 1 — Camera */}
        <Card
          title="Camera"
          subtitle={devices.find((d) => d.deviceId === selectedDeviceId)?.label ?? 'No device'}
          badge={isStreaming ? { label: 'Live', variant: 'active' } : { label: 'Idle', variant: 'idle' }}
        >
          <CardRow label="Resolution" value={resStr} />
          <CardRow label="Frame rate"  value={fpsStr} />
        </Card>

        {/* Card 2 — BLE / Robot + MSI */}
        <Card
          title="Robot / MSI"
          badge={bleConnected
            ? { label: 'Connected', variant: 'active' }
            : { label: 'Disconnected', variant: 'idle' }}
        >
          {bleConnected ? (
            <>
              <CardRow label="Address" value={<span className="text-msi-green">{bleAddress}</span>} />
              <button
                onClick={disconnect}
                className="text-[9px] font-mono text-msi-red hover:opacity-80 transition-opacity text-left"
              >
                Disconnect
              </button>
            </>
          ) : (
            <div className="flex flex-col gap-1">
              <div className="flex gap-1">
                <select
                  value={pendingAddress}
                  onChange={(e) => setPendingAddress(e.target.value)}
                  className="flex-1 bg-msi-panel border border-msi-border text-msi-text text-[9px] px-1 py-1 rounded-sm focus:outline-none min-w-0"
                >
                  <option value="">— select device —</option>
                  {scannedDevices.map((d) => (
                    <option key={d.address} value={d.address}>{d.name}</option>
                  ))}
                </select>
                <button
                  onClick={scan}
                  disabled={isScanning}
                  className="px-2 py-1 text-[9px] font-mono uppercase border border-msi-border text-msi-muted hover:text-msi-text transition-colors disabled:opacity-40 shrink-0"
                >
                  {isScanning ? '…' : 'Scan'}
                </button>
              </div>
              <button
                onClick={() => pendingAddress && connect(pendingAddress)}
                disabled={!pendingAddress}
                className="py-1 text-[9px] font-mono uppercase border border-msi-accent text-msi-accent hover:bg-msi-accent hover:text-white transition-colors disabled:opacity-40"
              >
                Connect
              </button>
            </div>
          )}
        </Card>

        {/* Card 3 — Pipeline status */}
        <Card
          title="Pipeline"
          badge={
            isRunning
              ? { label: currentStatus === 'warming' ? 'Warming' : currentStatus === 'capturing' ? 'Capturing' : 'Running', variant: 'warning' }
              : completedBands.length > 0 && completedBands.length === steps.length
              ? { label: 'Complete', variant: 'active' }
              : { label: 'Ready', variant: 'idle' }
          }
        >
          <CardRow label="Steps"    value={steps.length} />
          <CardRow label="Captured" value={`${completedBands.length} / ${steps.length}`} />
          {isRunning && currentBand && (
            <CardRow
              label={currentBand}
              value={<span className="text-msi-amber animate-pulse uppercase text-[10px]">{currentStatus}</span>}
            />
          )}
        </Card>

        {/* Card 4 — Session summary */}
        <Card title="Session">
          <CardRow label="Camera" value={isStreaming ? <Badge variant="success">online</Badge> : <Badge variant="default">offline</Badge>} />
          <CardRow label="BLE"    value={bleConnected ? <Badge variant="success">linked</Badge> : <Badge variant="default">unlinked</Badge>} />
          <CardRow label="Frames" value={capturedFrames.length} />
        </Card>

      </div>

      {/* ── Body ───────────────────────────────────────────────────── */}
      <div className="flex flex-1 overflow-hidden">

        {/* Tool sidebar */}
        <div className="w-10 bg-msi-surface border-r border-msi-border flex flex-col items-center pt-3 gap-2 shrink-0">
          {[
            <svg key="sel"  width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M3 3l7.07 16.97 2.51-7.39 7.39-2.51L3 3z"/></svg>,
            <svg key="crop" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><polyline points="6 2 6 6 2 6"/><polyline points="18 2 18 6 22 6"/><polyline points="6 22 6 18 2 18"/><polyline points="18 22 18 18 22 18"/></svg>,
            <svg key="map"  width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/></svg>,
            <svg key="tag"  width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>,
          ].map((icon, i) => (
            <button key={i} className="w-8 h-8 flex items-center justify-center rounded text-msi-muted hover:text-msi-text hover:bg-msi-card transition-colors">
              {icon}
            </button>
          ))}
        </div>

        {/* ── Camera viewport ──────────────────────────────────── */}
        <div className="flex-1 relative bg-black overflow-hidden">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="w-full h-full object-contain transition-all duration-200"
            style={monoMode ? { filter: 'grayscale(1) contrast(1.1)' } : undefined}
          />

          {/* No signal */}
          {!isStreaming && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4">
              <span className="text-[11px] font-semibold tracking-[0.25em] text-msi-muted uppercase">No Signal</span>
              <div className="flex gap-2">
                <select
                  value={selectedDeviceId ?? ''}
                  onChange={(e) => selectDevice(e.target.value)}
                  className="bg-msi-card border border-msi-border text-msi-text text-xs px-2 py-1.5 rounded-sm focus:outline-none"
                >
                  {devices.length === 0
                    ? <option value="">No camera detected</option>
                    : devices.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label}</option>)
                  }
                </select>
                <Button variant="primary" size="sm" onClick={startStream} disabled={devices.length === 0}>
                  Start
                </Button>
              </div>
            </div>
          )}

          {/* Pipeline HUD overlay */}
          {isRunning && (
            <div className="absolute inset-x-0 top-0 px-4 py-2 bg-black/70 flex items-center gap-3">
              <span
                className="w-2.5 h-2.5 rounded-full animate-pulse flex-shrink-0"
                style={{ backgroundColor: BAND_META.find((b) => b.name === currentBand)?.color ?? '#f0a500' }}
              />
              <span className="text-[10px] font-mono text-white uppercase tracking-widest flex-1">
                {currentBand} — {currentStatus}
              </span>
              <div className="w-32 h-1 bg-white/20 rounded overflow-hidden">
                <div
                  className="h-full bg-msi-accent transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <span className="text-[9px] font-mono text-white/60">{currentStep}/{totalSteps}</span>
            </div>
          )}

          {/* Viewport bottom bar */}
          <div className="absolute bottom-0 inset-x-0 h-10 flex items-center justify-end px-4 gap-3 bg-gradient-to-t from-black/60 to-transparent">
            {isStreaming && (
              <>
                {/* Mono toggle — always visible when streaming */}
                <button
                  onClick={() => setMonoMode((m) => !m)}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-sm text-[10px] font-mono uppercase border transition-colors ${
                    monoMode
                      ? 'bg-msi-accent border-msi-accent text-white'
                      : 'bg-msi-card/80 border-msi-border text-msi-muted hover:text-msi-text'
                  }`}
                  title="Toggle monochrome preview"
                >
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="10"/>
                    <path d="M12 2a10 10 0 0 1 0 20" fill="currentColor" stroke="none"/>
                  </svg>
                  Mono
                </button>

                {!isRunning && (
                  <>
                    <button
                      onClick={handleCapture}
                      className="flex items-center gap-1.5 px-3 py-1 bg-msi-card/80 border border-msi-border rounded-sm text-[11px] text-msi-text hover:bg-msi-accent hover:border-msi-accent hover:text-white transition-colors"
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="4"/>
                      </svg>
                      Capture
                    </button>
                    <button
                      onClick={stopStream}
                      className="flex items-center gap-1.5 px-3 py-1 bg-msi-card/80 border border-msi-border rounded-sm text-[11px] text-msi-muted hover:text-msi-text transition-colors"
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                        <rect x="6" y="6" width="12" height="12" rx="1"/>
                      </svg>
                      Stop
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        </div>

        {/* ── Right panel ──────────────────────────────────────── */}
        <div className="w-64 bg-msi-surface border-l border-msi-border flex flex-col shrink-0 overflow-y-auto">

          {/* Spectral bands status */}
          <Section title="Spectral Bands">
            {BAND_META.map((b) => (
              <BandDotRow
                key={b.name}
                name={b.name}
                nm={b.nm}
                color={b.color}
                active={isRunning && currentBand === b.name}
                captured={capturedNames.includes(b.name)}
              />
            ))}
          </Section>

          {/* Capture sequence — live pipeline steps */}
          <Section title="Capture Sequence">
            <div className="flex flex-col gap-0.5 mb-2">
              {steps.map((step, i) => {
                const isActive = isRunning && currentBand === step.band && currentStatus !== 'idle';
                const isDone   = completedBands.includes(step.band);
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

            {isRunning && (
              <div className="h-1 bg-msi-border rounded overflow-hidden mb-2">
                <div
                  className="h-full bg-msi-accent transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            )}

            {pipelineError && (
              <div className="flex items-center gap-2 px-2 py-1.5 mb-2 bg-msi-red/10 border border-msi-red/30 rounded">
                <span className="text-[9px] font-mono text-msi-red flex-1">{pipelineError}</span>
                <button onClick={clearError} className="text-[9px] text-msi-muted hover:text-msi-text">✕</button>
              </div>
            )}

            {!isRunning ? (
              <div className="flex flex-col gap-1">
                <button
                  onClick={startPipeline}
                  disabled={!bleConnected || !isStreaming}
                  className="w-full py-1.5 text-[9px] font-mono uppercase tracking-widest bg-msi-accent text-white hover:opacity-90 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  ▶ Start Pipeline
                </button>
                {(!bleConnected || !isStreaming) && (
                  <span className="text-[8px] font-mono text-msi-muted text-center leading-tight">
                    {!bleConnected ? 'Robot not connected' : 'Start camera stream first'}
                  </span>
                )}
                <button
                  onClick={resetSteps}
                  className="w-full py-1 text-[9px] font-mono uppercase tracking-wider border border-msi-border text-msi-muted hover:text-msi-text hover:border-msi-text transition-colors"
                >
                  Reset Defaults
                </button>
              </div>
            ) : (
              <button
                onClick={cancelPipeline}
                className="w-full py-1.5 text-[9px] font-mono uppercase tracking-widest border border-msi-red text-msi-red hover:bg-msi-red hover:text-white transition-colors"
              >
                ■ Cancel
              </button>
            )}
          </Section>

          {/* Camera device */}
          <Section title="Camera">
            <div className="flex flex-col gap-1.5">
              <select
                value={selectedDeviceId ?? ''}
                onChange={(e) => selectDevice(e.target.value)}
                className="w-full bg-msi-panel border border-msi-border text-msi-text text-[10px] px-1.5 py-1.5 rounded-sm focus:outline-none"
              >
                {devices.length === 0
                  ? <option value="">No cameras found</option>
                  : devices.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label}</option>)
                }
              </select>
              <Button
                variant={isStreaming ? 'danger' : 'primary'}
                size="sm"
                onClick={isStreaming ? stopStream : startStream}
                disabled={devices.length === 0}
                className="w-full"
              >
                {isStreaming ? 'Stop Stream' : 'Start Stream'}
              </Button>
            </div>
          </Section>

        </div>
      </div>
    </div>
  );
};

export default CapturePage;
