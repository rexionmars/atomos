import React, { useEffect, useRef, useCallback, useState } from 'react';
import { useCameraStore } from '../../stores/camera.store';
import Badge from '../atoms/badge';
import Button from '../atoms/button';

// ── Card component (top strip) ─────────────────────────────────────────────
interface CardProps {
  title: string;
  subtitle?: string;
  badge?: { label: string; variant: 'active' | 'idle' | 'action' };
  children: React.ReactNode;
}
const Card: React.FC<CardProps> = ({ title, subtitle, badge, children }) => (
  <div className="flex-1 bg-msi-card border border-msi-border px-4 py-2.5 flex flex-col gap-2 min-w-0">
    <div className="flex items-center justify-between">
      <div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold tracking-widest text-msi-text uppercase">{title}</span>
          {badge && (
            <span
              className={`text-[9px] font-bold tracking-widest px-1.5 py-0.5 rounded-sm uppercase ${
                badge.variant === 'active'
                  ? 'bg-msi-green/20 text-msi-green'
                  : badge.variant === 'action'
                  ? 'bg-msi-accent text-white'
                  : 'bg-msi-muted/20 text-msi-muted'
              }`}
            >
              {badge.label}
            </span>
          )}
        </div>
        {subtitle && <div className="text-[10px] text-msi-muted font-mono mt-0.5">{subtitle}</div>}
      </div>
    </div>
    <div className="flex flex-col gap-1.5">{children}</div>
  </div>
);

// ── Row inside a card ──────────────────────────────────────────────────────
interface CardRowProps { label: string; value: React.ReactNode; }
const CardRow: React.FC<CardRowProps> = ({ label, value }) => (
  <div className="flex items-center justify-between">
    <span className="text-[11px] text-msi-muted">{label}</span>
    <span className="text-[11px] text-msi-text font-mono">{value}</span>
  </div>
);

// ── Segmented control ──────────────────────────────────────────────────────
interface SegmentProps { options: string[]; value: string; onChange: (v: string) => void; }
const Segment: React.FC<SegmentProps> = ({ options, value, onChange }) => (
  <div className="flex bg-msi-panel border border-msi-border rounded-sm overflow-hidden">
    {options.map((opt) => (
      <button
        key={opt}
        onClick={() => onChange(opt)}
        className={`flex-1 text-[10px] py-1 font-semibold uppercase tracking-wider transition-colors ${
          value === opt
            ? 'bg-msi-accent text-white'
            : 'text-msi-muted hover:text-msi-text'
        }`}
      >
        {opt}
      </button>
    ))}
  </div>
);

// ── Right panel section ────────────────────────────────────────────────────
interface PanelSectionProps { title: string; children: React.ReactNode; }
const PanelSection: React.FC<PanelSectionProps> = ({ title, children }) => (
  <div className="border-b border-msi-border px-4 py-3">
    <div className="text-[10px] font-semibold tracking-widest text-msi-muted uppercase mb-2">{title}</div>
    {children}
  </div>
);

// ── Band row in right panel ────────────────────────────────────────────────
interface BandRowProps { name: string; nm: number; active: boolean; captured: boolean; }
const BandRow: React.FC<BandRowProps> = ({ name, nm, active, captured }) => (
  <div className="flex items-center justify-between py-1">
    <div className="flex items-center gap-2">
      <span
        className={`w-1.5 h-1.5 rounded-full ${captured ? 'bg-msi-green' : active ? 'bg-msi-amber' : 'bg-msi-muted/30'}`}
      />
      <span className="text-[11px] text-msi-text font-mono">{name}</span>
    </div>
    <span className="text-[10px] text-msi-muted font-mono">{nm} nm</span>
  </div>
);

// ── Main page ──────────────────────────────────────────────────────────────
const CapturePage: React.FC = () => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [captureMode, setCaptureMode] = useState('Auto');
  const [lensMode, setLensMode] = useState('Wide');

  const {
    devices,
    selectedDeviceId,
    selectDevice,
    stream,
    isStreaming,
    enumerateDevices,
    startStream,
    stopStream,
    captureFrame,
    saveFrame,
    capturedFrames,
    registerVideoEl,
  } = useCameraStore();

  // Enumerate on mount
  useEffect(() => {
    enumerateDevices();
    navigator.mediaDevices.addEventListener('devicechange', enumerateDevices);
    return () => navigator.mediaDevices.removeEventListener('devicechange', enumerateDevices);
  }, [enumerateDevices]);

  // Register video element in store so pipeline can capture from any page
  useEffect(() => {
    registerVideoEl(videoRef.current);
    return () => registerVideoEl(null);
  }, [registerVideoEl]);

  // Bind stream to video
  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = stream;
  }, [stream]);

  useEffect(() => () => stopStream(), [stopStream]);

  const handleCapture = useCallback(async () => {
    if (!videoRef.current) return;
    const frame = await captureFrame(videoRef.current, 'manual', 0);
    if (frame) await saveFrame(frame.dataUrl, 'manual');
  }, [captureFrame, saveFrame]);

  // Derive stream info
  const track    = stream?.getVideoTracks()[0];
  const settings = track?.getSettings();
  const resStr   = settings?.width ? `${settings.width}×${settings.height}` : '--';
  const fpsStr   = settings?.frameRate ? `${Math.round(settings.frameRate)} fps` : '--';

  const bands = [
    { name: 'UV',    nm: 400 },
    { name: 'Blue',  nm: 450 },
    { name: 'Green', nm: 530 },
    { name: 'Red',   nm: 620 },
    { name: 'IR',    nm: 850 },
  ];

  const capturedNames = capturedFrames.map((f) => f.band);

  return (
    <div className="flex flex-col h-full bg-msi-bg">

      {/* ── Top strip: 4 cards ───────────────────────────────── */}
      <div className="flex gap-px border-b border-msi-border shrink-0">

        {/* Card 1 — Camera */}
        <Card
          title="Camera"
          subtitle={devices.find((d) => d.deviceId === selectedDeviceId)?.label ?? 'No device'}
          badge={isStreaming ? { label: 'Live', variant: 'active' } : { label: 'Idle', variant: 'idle' }}
        >
          <CardRow label="Resolution" value={resStr} />
          <CardRow label="Frame rate"  value={fpsStr} />
        </Card>

        {/* Card 2 — Capture setup */}
        <Card title="Capture Setup" subtitle="Configuration" badge={{ label: 'Action', variant: 'action' }}>
          <CardRow label="Mode" value={<Segment options={['Auto', 'Manual']} value={captureMode} onChange={setCaptureMode} />} />
          <CardRow label="Lens" value={<Segment options={['Precision', 'Wide']} value={lensMode} onChange={setLensMode} />} />
        </Card>

        {/* Card 3 — Session */}
        <Card title="Session" subtitle="Acquisition">
          <CardRow label="Frames"    value={capturedFrames.length} />
          <CardRow label="Bands"     value={`${capturedNames.length} / ${bands.length}`} />
        </Card>

        {/* Card 4 — Status */}
        <Card title="Status" subtitle="Hardware">
          <CardRow label="Camera"  value={isStreaming ? <Badge variant="success">connected</Badge> : <Badge variant="default">offline</Badge>} />
          <CardRow label="BLE"     value={<Badge variant="default">pending</Badge>} />
        </Card>

      </div>

      {/* ── Body: sidebar tools + viewport + right panel ─────── */}
      <div className="flex flex-1 overflow-hidden">

        {/* Tool sidebar */}
        <div className="w-10 bg-msi-surface border-r border-msi-border flex flex-col items-center pt-3 gap-2 shrink-0">
          {[
            <svg key="sel" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M3 3l7.07 16.97 2.51-7.39 7.39-2.51L3 3z"/></svg>,
            <svg key="crop" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><polyline points="6 2 6 6 2 6"/><polyline points="18 2 18 6 22 6"/><polyline points="6 22 6 18 2 18"/><polyline points="18 22 18 18 22 18"/></svg>,
            <svg key="map" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/></svg>,
            <svg key="tag" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>,
          ].map((icon, i) => (
            <button key={i} className="w-8 h-8 flex items-center justify-center rounded text-msi-muted hover:text-msi-text hover:bg-msi-card transition-colors">
              {icon}
            </button>
          ))}
        </div>

        {/* Viewport */}
        <div className="flex-1 relative bg-black overflow-hidden">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="w-full h-full object-contain"
          />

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

          {/* Viewport bottom bar */}
          <div className="absolute bottom-0 inset-x-0 h-10 flex items-center justify-end px-4 gap-3 bg-gradient-to-t from-black/60 to-transparent">
            {isStreaming && (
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
          </div>
        </div>

        {/* Right panel */}
        <div className="w-56 bg-msi-surface border-l border-msi-border flex flex-col shrink-0 overflow-y-auto">

          {/* Panel tab bar */}
          <div className="flex border-b border-msi-border shrink-0">
            {[
              <svg key="l" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>,
              <svg key="t" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>,
              <svg key="g" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="21" x2="9" y2="9"/></svg>,
              <svg key="e" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><line x1="17" y1="3" x2="17" y2="11"/><path d="M10.2 3 5 7 10.2 11"/></svg>,
              <svg key="c" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="12" cy="12" r="3"/><path d="M12 1v4M12 19v4M4.22 4.22l2.83 2.83M16.95 16.95l2.83 2.83M1 12h4M19 12h4M4.22 19.78l2.83-2.83M16.95 7.05l2.83-2.83"/></svg>,
            ].map((icon, i) => (
              <button
                key={i}
                className={`flex-1 h-9 flex items-center justify-center transition-colors ${
                  i === 2 ? 'text-msi-accent border-b-2 border-msi-accent' : 'text-msi-muted hover:text-msi-text'
                }`}
              >
                {icon}
              </button>
            ))}
          </div>

          {/* Spectral bands */}
          <PanelSection title="Spectral Bands">
            {bands.map((b) => (
              <BandRow
                key={b.name}
                name={b.name}
                nm={b.nm}
                active={false}
                captured={capturedNames.includes(b.name.toLowerCase())}
              />
            ))}
          </PanelSection>

          {/* Camera controls */}
          <PanelSection title="Camera">
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-msi-muted">Device</span>
                <select
                  value={selectedDeviceId ?? ''}
                  onChange={(e) => selectDevice(e.target.value)}
                  className="text-[10px] bg-msi-panel border border-msi-border text-msi-text px-1.5 py-1 rounded-sm focus:outline-none max-w-[110px] truncate"
                >
                  {devices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>{d.label}</option>
                  ))}
                </select>
              </div>
              <Button
                variant={isStreaming ? 'danger' : 'primary'}
                size="sm"
                onClick={isStreaming ? stopStream : startStream}
                disabled={devices.length === 0}
                className="w-full mt-1"
              >
                {isStreaming ? 'Stop Stream' : 'Start Stream'}
              </Button>
            </div>
          </PanelSection>

          {/* Placeholder */}
          <div className="flex-1 flex flex-col items-center justify-center gap-2 p-4">
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" className="text-msi-muted/30">
              <rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="21" x2="9" y2="9"/>
            </svg>
            <span className="text-[10px] text-msi-muted text-center">Select a band configuration</span>
            <span className="text-[9px] text-msi-muted/50 text-center">Configure LED sequence to begin acquisition</span>
          </div>

        </div>
      </div>
    </div>
  );
};

export default CapturePage;
