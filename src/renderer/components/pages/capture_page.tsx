import React, { useEffect, useRef, useCallback, useState } from 'react';
import { useCameraStore } from '../../stores/camera.store';
import { usePipelineStore } from '../../stores/pipeline.store';
import { useRobotStore } from '../../stores/robot.store';
import Badge from '../atoms/badge';
import Button from '../atoms/button';
import PipelineStepRow from '../molecules/pipeline_step_row';
import { useROI } from '../../hooks/use_roi';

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
  const videoRef    = useRef<HTMLVideoElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const overlayRef      = useRef<HTMLCanvasElement>(null);
  const pathOverlayRef  = useRef<HTMLCanvasElement>(null);
  const [pendingAddress, setPendingAddress] = React.useState('');
  const [monoMode, setMonoMode] = useState(false);
  const [videoDims, setVideoDims] = useState({ w: 0, h: 0 });

  // Zoom + pan state
  const [zoomLevel, setZoomLevel] = useState(1);
  const [pan,       setPan]       = useState({ x: 0, y: 0 });   // pixels, video-space
  const [spaceHeld, setSpaceHeld] = useState(false);

  // Refs for pan drag (no re-render during drag)
  const panDragRef  = useRef<{ startX: number; startY: number; originX: number; originY: number } | null>(null);
  const panStateRef = useRef({ x: 0, y: 0 });
  panStateRef.current = pan;
  const zoomRef = useRef(1);
  zoomRef.current = zoomLevel;

  // ── Tool mode + pathway state ─────────────────────────────────────────────
  type ToolMode = 'roi' | 'path';

  // Waypoint: where the user clicked (nx, ny in 0..1 of the viewport).
  // The error for each waypoint is simply (nx − 0.5, ny − 0.5) — the pixel
  // offset from the crosshair centre. The robot rotates by that delta,
  // waits for the move to settle, then advances.
  interface Waypoint {
    nx: number;
    ny: number;
  }

  const [toolMode,    setToolMode]    = useState<ToolMode>('roi');
  const [pathPoints,  setPathPoints]  = useState<Waypoint[]>([]);
  const pathRunningRef  = useRef(false);
  const [pathRunning,   setPathRunning]  = useState(false);
  const [pathWpIndex,   setPathWpIndex]  = useState(0);
  const pathRafRef      = useRef(0);
  const pathWpRef       = useRef(0);
  const pathPointsRef   = useRef<Waypoint[]>([]);
  pathPointsRef.current = pathPoints;

  // ── Robotic tracking state ────────────────────────────────────────────────
  const [tracking,    setTracking]    = useState(false);
  const [trackError,  setTrackError]  = useState<{ x: number; y: number } | null>(null); // −1..+1
  const trackingRef   = useRef(false);   // read inside rAF loop without stale closure
  const trackRafRef   = useRef(0);
  const trackCanvas   = useRef<HTMLCanvasElement | null>(null);   // off-screen 64×36 scratch pad
  // Last sent angles — throttle BLE writes (one per axis per TRACK_INTERVAL ms)
  const trackAnglesRef = useRef<[number, number, number, number]>([90, 90, 90, 90]);
  const lastSendRef    = useRef(0);
  const TRACK_INTERVAL = 120; // ms between servo commands
  const TRACK_GAIN     = 35;  // degrees of correction per unit error (error is −1..+1)
  const DEAD_ZONE      = 0.04; // ignore errors smaller than 4% of half-frame

  // ROI selection — roi is in video-pixel space when videoDims are set
  const { roi: captureROI, displayRoi, handlers: roiHandlers, clearROI } = useROI(
    viewportRef,
    videoDims.w,
    videoDims.h,
    undefined,
    overlayRef,
  );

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
    sendServo, servoAngles: liveAngles,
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

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    const onLoaded = () => setVideoDims({ w: vid.videoWidth, h: vid.videoHeight });
    vid.addEventListener('loadedmetadata', onLoaded);
    if (vid.videoWidth) setVideoDims({ w: vid.videoWidth, h: vid.videoHeight });
    return () => vid.removeEventListener('loadedmetadata', onLoaded);
  }, [stream]);

  useEffect(() => () => stopStream(), [stopStream]);

  useEffect(() => {
    const cleanup = subscribeRobotEvents();
    return cleanup;
  }, [subscribeRobotEvents]);

  // Keep a ref to the latest ROI so the pipeline callback always sees the current value
  const captureROIRef = useRef(captureROI);
  captureROIRef.current = captureROI;

  // Pipeline: capture frame on each STEP_READY
  useEffect(() => {
    const cleanup = subscribePipelineEvents(async (band: string) => {
      const meta = BAND_META.find((b) => b.name === band);
      const frame = await captureCurrentFrame(band, meta?.nm ?? 0, captureROIRef.current ?? undefined);
      if (frame) await saveFrame(frame.dataUrl, band);
      window.electronAPI.pipelineStepCaptured();
    });
    return cleanup;
  }, [captureCurrentFrame, saveFrame, subscribePipelineEvents]);

  // ── Robotic tracking loop ─────────────────────────────────────────────

  const stopTracking = useCallback(() => {
    trackingRef.current = false;
    setTracking(false);
    setTrackError(null);
    cancelAnimationFrame(trackRafRef.current);
  }, []);

  const startTracking = useCallback(() => {
    if (!videoRef.current || !bleConnected) return;
    // Clone live angles as baseline
    trackAnglesRef.current = [...liveAngles] as [number, number, number, number];
    trackingRef.current = true;
    lastSendRef.current = 0;
    setTracking(true);

    // Ensure off-screen scratch canvas exists
    if (!trackCanvas.current) {
      trackCanvas.current = document.createElement('canvas');
      trackCanvas.current.width  = 64;
      trackCanvas.current.height = 36;
    }
    const W = trackCanvas.current.width;
    const H = trackCanvas.current.height;
    const ctx = trackCanvas.current.getContext('2d', { willReadFrequently: true })!;

    const loop = () => {
      if (!trackingRef.current) return;
      trackRafRef.current = requestAnimationFrame(loop);

      const vid = videoRef.current;
      if (!vid || vid.readyState < 2) return;

      // Sample video into small scratch canvas
      ctx.drawImage(vid, 0, 0, W, H);
      const { data } = ctx.getImageData(0, 0, W, H);

      // Brightness-weighted centroid
      let sumX = 0, sumY = 0, sumW = 0;
      for (let py = 0; py < H; py++) {
        for (let px = 0; px < W; px++) {
          const i = (py * W + px) * 4;
          const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          sumX += px * lum;
          sumY += py * lum;
          sumW += lum;
        }
      }
      if (sumW < 1) return;
      // Normalised error: −1 (left/top) .. +1 (right/bottom)
      const ex = ((sumX / sumW) / W - 0.5) * 2;
      const ey = ((sumY / sumW) / H - 0.5) * 2;
      setTrackError({ x: ex, y: ey });

      // Throttle BLE writes
      const now = performance.now();
      if (now - lastSendRef.current < TRACK_INTERVAL) return;
      lastSendRef.current = now;

      const angles = trackAnglesRef.current;

      // Servo 0 — base rotation, corrects horizontal error
      if (Math.abs(ex) > DEAD_ZONE) {
        angles[0] = Math.max(0, Math.min(180, angles[0] - ex * TRACK_GAIN));
        sendServo(0, Math.round(angles[0]));
      }
      // Servo 2 — payload rotation, corrects vertical error (tilt)
      if (Math.abs(ey) > DEAD_ZONE) {
        angles[2] = Math.max(0, Math.min(180, angles[2] - ey * TRACK_GAIN));
        sendServo(2, Math.round(angles[2]));
      }
    };

    trackRafRef.current = requestAnimationFrame(loop);
  }, [bleConnected, liveAngles, sendServo]);

  // Stop tracking when BLE disconnects or stream stops
  useEffect(() => {
    if ((!bleConnected || !isStreaming) && trackingRef.current) stopTracking();
  }, [bleConnected, isStreaming, stopTracking]);

  // Cleanup on unmount
  useEffect(() => () => { trackingRef.current = false; cancelAnimationFrame(trackRafRef.current); }, []);

  // ── Derived ───────────────────────────────────────────────────────────

  const track    = stream?.getVideoTracks()[0];
  const settings = track?.getSettings();
  const resStr   = settings?.width ? `${settings.width}×${settings.height}` : '--';
  const fpsStr   = settings?.frameRate ? `${Math.round(settings.frameRate)} fps` : '--';
  const capturedNames  = capturedFrames.map((f) => f.band);
  const progressPct    = totalSteps > 0 ? Math.round((currentStep / totalSteps) * 100) : 0;

  const handleCapture = useCallback(async () => {
    if (!videoRef.current) return;
    const frame = await captureFrame(videoRef.current, 'manual', 0, captureROI ?? undefined);
    if (frame) await saveFrame(frame.dataUrl, 'manual');
  }, [captureFrame, saveFrame, captureROI]);

  // Clamp pan so the video never slides fully off-screen
  const clampPan = useCallback((x: number, y: number, zoom: number) => {
    const el = viewportRef.current;
    if (!el) return { x, y };
    const maxX = (el.clientWidth  / 2) * (zoom - 1);
    const maxY = (el.clientHeight / 2) * (zoom - 1);
    return { x: Math.max(-maxX, Math.min(maxX, x)), y: Math.max(-maxY, Math.min(maxY, y)) };
  }, []);

  // Wheel zoom — native listener so we can preventDefault (passive:false)
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const handler = (e: WheelEvent) => {
      e.preventDefault();
      setZoomLevel((prev) => {
        const next = Math.max(1, Math.min(8, prev * (e.deltaY < 0 ? 1.12 : 0.9)));
        // When zooming back to 1:1, reset pan
        if (next === 1) setPan({ x: 0, y: 0 });
        else setPan((p) => clampPan(p.x, p.y, next));
        return next;
      });
    };
    el.addEventListener('wheel', handler, { passive: false });
    return () => el.removeEventListener('wheel', handler);
  }, [clampPan]);

  // Space key — toggle pan mode
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => { if (e.code === 'Space' && !e.repeat) { e.preventDefault(); setSpaceHeld(true);  } };
    const onUp   = (e: KeyboardEvent) => { if (e.code === 'Space')               { e.preventDefault(); setSpaceHeld(false); } };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup',   onUp);
    return () => { window.removeEventListener('keydown', onDown); window.removeEventListener('keyup', onUp); };
  }, []);

  // Pan drag — native listeners to avoid React synthetic event overhead
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const onMouseDown = (e: MouseEvent) => {
      // Middle-click always pans; left-click pans only when Space is held
      if (e.button !== 1 && !(e.button === 0 && spaceHeld)) return;
      e.preventDefault();
      panDragRef.current = {
        startX:  e.clientX,
        startY:  e.clientY,
        originX: panStateRef.current.x,
        originY: panStateRef.current.y,
      };

      const onMove = (ev: MouseEvent) => {
        const d = panDragRef.current;
        if (!d) return;
        const raw = { x: d.originX + ev.clientX - d.startX, y: d.originY + ev.clientY - d.startY };
        const clamped = clampPan(raw.x, raw.y, zoomRef.current);
        setPan(clamped);
      };
      const onUp = () => {
        panDragRef.current = null;
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup',   onUp);
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup',   onUp);
    };

    el.addEventListener('mousedown', onMouseDown);
    return () => el.removeEventListener('mousedown', onMouseDown);
  // Re-register when spaceHeld changes so the closure sees the latest value
  }, [spaceHeld, clampPan]);

  // ROI overlay is managed by useROI via overlayRef — no manual draw needed

  // ── Path overlay draw ─────────────────────────────────────────────────

  const drawPath = useCallback((pts: { nx: number; ny: number; pw?: number; ph?: number }[], activeWp: number) => {
    const canvas = pathOverlayRef.current;
    if (!canvas) return;
    const W = canvas.offsetWidth;
    const H = canvas.offsetHeight;
    if (W <= 0 || H <= 0) return;
    if (canvas.width !== W)  canvas.width  = W;
    if (canvas.height !== H) canvas.height = H;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, W, H);
    if (pts.length === 0) return;

    const px = (p: { nx: number }) => p.nx * W;
    const py = (p: { ny: number }) => p.ny * H;

    // Path line
    ctx.beginPath();
    ctx.moveTo(px(pts[0]), py(pts[0]));
    for (let i = 1; i < pts.length; i++) ctx.lineTo(px(pts[i]), py(pts[i]));
    ctx.strokeStyle = 'rgba(251,191,36,0.7)';  // amber
    ctx.lineWidth   = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Waypoint dots
    pts.forEach((p, i) => {
      const done = pathRunningRef.current && i < activeWp;
      const cur  = pathRunningRef.current && i === activeWp;
      ctx.beginPath();
      ctx.arc(px(p), py(p), cur ? 7 : 5, 0, Math.PI * 2);
      ctx.fillStyle   = done ? 'rgba(34,197,94,0.7)' : cur ? 'rgba(251,191,36,1)' : 'rgba(251,191,36,0.5)';
      ctx.strokeStyle = done ? '#22c55e' : '#fbbf24';
      ctx.lineWidth   = 1.5;
      ctx.fill();
      ctx.stroke();

      // Index label
      ctx.fillStyle   = '#fff';
      ctx.font        = 'bold 8px monospace';
      ctx.textAlign   = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(i + 1), px(p), py(p));
    });

    // Arrow heads between consecutive points
    for (let i = 0; i + 1 < pts.length; i++) {
      const ax = px(pts[i]),   ay = py(pts[i]);
      const bx = px(pts[i+1]), by = py(pts[i+1]);
      const mx = (ax + bx) / 2, my = (ay + by) / 2;
      const angle = Math.atan2(by - ay, bx - ax);
      const hs = 6;
      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(-hs, -hs / 2);
      ctx.lineTo(-hs,  hs / 2);
      ctx.closePath();
      ctx.fillStyle = 'rgba(251,191,36,0.8)';
      ctx.fill();
      ctx.restore();
    }
  }, []);

  // Redraw path whenever points or active waypoint change
  useEffect(() => {
    drawPath(pathPoints, pathWpIndex);
  }, [pathPoints, pathWpIndex, drawPath]);

  // ── Path click handler ────────────────────────────────────────────────
  // Registra o ponto clicado (nx, ny em 0..1). O erro de cada waypoint é
  // (nx − 0.5, ny − 0.5): o quanto o alvo está deslocado do centro (+).

  const handlePathClick = useCallback((e: React.MouseEvent) => {
    if (toolMode !== 'path' || pathRunning) return;
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button, a, select, input')) return;
    const el = viewportRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top)  / rect.height;
    setPathPoints((prev) => [...prev, { nx, ny }]);
  }, [toolMode, pathRunning]);

  const clearPath = useCallback(() => {
    setPathPoints([]);
    setPathWpIndex(0);
    pathWpRef.current = 0;
  }, []);

  // ── Path execution — geometria pura ──────────────────────────────────
  // Para cada waypoint:
  //   erro_x = nx − 0.5   (positivo → alvo está à direita do centro)
  //   erro_y = ny − 0.5   (positivo → alvo está abaixo do centro)
  // Converte erro em delta de ângulo (graus por unidade de erro).
  // Envia os novos ângulos ao robô e aguarda SETTLE_MS para o movimento
  // físico completar antes de avançar ao próximo waypoint.

  const PATH_DEG_PER_UNIT = 60;   // graus de correção por unidade de erro (−0.5..+0.5)
  const SETTLE_MS         = 800;  // ms de espera após enviar o comando (movimento físico)

  const stopPathRun = useCallback(() => {
    pathRunningRef.current = false;
    setPathRunning(false);
    clearTimeout(pathRafRef.current);
    drawPath(pathPointsRef.current, -1);
  }, [drawPath]);

  const startPathRun = useCallback(() => {
    const pts = pathPointsRef.current;
    if (pts.length < 1 || !bleConnected) return;

    pathRunningRef.current = true;
    pathWpRef.current      = 0;
    setPathRunning(true);
    setPathWpIndex(0);
    trackAnglesRef.current = [...liveAngles] as [number, number, number, number];

    // Executa waypoints sequencialmente com async/await — sem rAF loop
    (async () => {
      for (let wi = 0; wi < pathPointsRef.current.length; wi++) {
        if (!pathRunningRef.current) break;

        pathWpRef.current = wi;
        setPathWpIndex(wi);

        const wp = pathPointsRef.current[wi];

        // Erro: distância do clique ao centro (+)
        const ex = wp.nx - 0.5;   // positivo → alvo à direita → servo 0 gira para direita
        const ey = wp.ny - 0.5;   // positivo → alvo abaixo   → servo 2 inclina para baixo

        const angles = trackAnglesRef.current;

        // Aplica correção — servo 0: pan horizontal, servo 2: tilt vertical
        if (Math.abs(ex) > DEAD_ZONE) {
          angles[0] = Math.max(0, Math.min(180, angles[0] + ex * PATH_DEG_PER_UNIT));
          await sendServo(0, Math.round(angles[0]));
        }
        if (Math.abs(ey) > DEAD_ZONE) {
          angles[2] = Math.max(0, Math.min(180, angles[2] + ey * PATH_DEG_PER_UNIT));
          await sendServo(2, Math.round(angles[2]));
        }

        // Aguarda o robô chegar fisicamente na posição
        await new Promise<void>((res) => {
          pathRafRef.current = window.setTimeout(res, SETTLE_MS) as unknown as number;
        });
      }

      if (pathRunningRef.current) stopPathRun();
    })();
  }, [bleConnected, liveAngles, sendServo, stopPathRun]);

  // Stop path run on disconnect / stream stop
  useEffect(() => {
    if ((!bleConnected || !isStreaming) && pathRunningRef.current) stopPathRun();
  }, [bleConnected, isStreaming, stopPathRun]);

  // Cleanup path on unmount
  useEffect(() => () => { pathRunningRef.current = false; clearTimeout(pathRafRef.current); }, []);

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
          {/* ROI tool */}
          <button
            onClick={() => setToolMode('roi')}
            className={`w-8 h-8 flex items-center justify-center rounded transition-colors ${
              toolMode === 'roi' ? 'text-msi-accent bg-msi-accent/10' : 'text-msi-muted hover:text-msi-text hover:bg-msi-card'
            }`}
            title="ROI selection — drag to draw"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <rect x="3" y="3" width="18" height="18" rx="1" strokeDasharray="4 2"/>
            </svg>
          </button>

          {/* Path tool */}
          <button
            onClick={() => { setToolMode('path'); }}
            className={`w-8 h-8 flex items-center justify-center rounded transition-colors ${
              toolMode === 'path' ? 'text-msi-amber bg-msi-amber/10' : 'text-msi-muted hover:text-msi-text hover:bg-msi-card'
            }`}
            title="Path tool — click to add waypoints"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <circle cx="5"  cy="19" r="2"/>
              <circle cx="12" cy="5"  r="2"/>
              <circle cx="19" cy="14" r="2"/>
              <polyline points="7,17 11,7" strokeDasharray="3 2"/>
              <polyline points="13,7 17,12" strokeDasharray="3 2"/>
            </svg>
          </button>

          {/* Clear active tool data */}
          {toolMode === 'roi' && displayRoi && (
            <button
              onClick={clearROI}
              className="w-8 h-8 flex items-center justify-center rounded text-msi-muted hover:text-msi-red hover:bg-msi-red/10 transition-colors"
              title="Clear ROI"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
              </svg>
            </button>
          )}
          {toolMode === 'path' && pathPoints.length > 0 && (
            <button
              onClick={() => { clearPath(); }}
              className="w-8 h-8 flex items-center justify-center rounded text-msi-muted hover:text-msi-red hover:bg-msi-red/10 transition-colors"
              title="Clear path"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
              </svg>
            </button>
          )}

          {/* Undo last waypoint */}
          {toolMode === 'path' && pathPoints.length > 0 && !pathRunning && (
            <button
              onClick={() => setPathPoints((p) => p.slice(0, -1))}
              className="w-8 h-8 flex items-center justify-center rounded text-msi-muted hover:text-msi-text hover:bg-msi-card transition-colors"
              title="Undo last waypoint"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="9 14 4 9 9 4"/>
                <path d="M20 20v-7a4 4 0 0 0-4-4H4"/>
              </svg>
            </button>
          )}
        </div>

        {/* ── Camera viewport ──────────────────────────────────── */}
        <div
          ref={viewportRef}
          className="flex-1 relative bg-black overflow-hidden"
          onMouseDown={spaceHeld ? undefined : toolMode === 'roi' ? roiHandlers.onMouseDown : undefined}
          onClick={toolMode === 'path' && !spaceHeld ? handlePathClick : undefined}
          style={{ cursor: spaceHeld ? (panDragRef.current ? 'grabbing' : 'grab') : toolMode === 'path' ? 'crosshair' : 'crosshair' }}
        >
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="w-full h-full object-contain"
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoomLevel})`,
              transformOrigin: 'center center',
              transition: panDragRef.current ? 'none' : 'transform 0.06s ease-out',
              filter: monoMode ? 'grayscale(1) contrast(1.1)' : undefined,
            }}
          />

          {/* ROI overlay canvas */}
          <canvas
            ref={overlayRef}
            className="absolute inset-0 w-full h-full pointer-events-none"
            style={{ zIndex: 10 }}
          />

          {/* Path overlay canvas */}
          <canvas
            ref={pathOverlayRef}
            className="absolute inset-0 w-full h-full pointer-events-none"
            style={{ zIndex: 11 }}
          />

          {/* Center crosshair */}
          {isStreaming && (
            <div
              className="absolute inset-0 flex items-center justify-center pointer-events-none"
              style={{ zIndex: 15 }}
            >
              <svg width="20" height="20" viewBox="0 0 20 20" fill="none" style={{ opacity: 0.7 }}>
                <line x1="10" y1="2" x2="10" y2="8"  stroke="white" strokeWidth="1.5" strokeLinecap="round"/>
                <line x1="10" y1="12" x2="10" y2="18" stroke="white" strokeWidth="1.5" strokeLinecap="round"/>
                <line x1="2"  y1="10" x2="8"  y2="10" stroke="white" strokeWidth="1.5" strokeLinecap="round"/>
                <line x1="12" y1="10" x2="18" y2="10" stroke="white" strokeWidth="1.5" strokeLinecap="round"/>
              </svg>
            </div>
          )}

          {/* Zoom / pan badge */}
          {(zoomLevel > 1.01 || pan.x !== 0 || pan.y !== 0) && (
            <div className="absolute top-2 left-2 flex items-center gap-1.5 px-2 py-1 bg-black/70 border border-msi-border rounded-sm" style={{ zIndex: 20 }}>
              <span className="text-[10px] font-mono text-msi-text">{zoomLevel.toFixed(1)}×</span>
              {(pan.x !== 0 || pan.y !== 0) && (
                <span className="text-[9px] font-mono text-msi-muted">
                  {pan.x > 0 ? '+' : ''}{Math.round(pan.x)},{pan.y > 0 ? '+' : ''}{Math.round(pan.y)}
                </span>
              )}
              <button
                onClick={() => { setZoomLevel(1); setPan({ x: 0, y: 0 }); clearROI(); }}
                className="text-[9px] font-mono text-msi-muted hover:text-msi-red transition-colors"
                title="Reset zoom and pan"
              >
                Reset
              </button>
            </div>
          )}

          {/* ROI crop badge */}
          {captureROI && toolMode === 'roi' && (
            <div className="absolute top-2 right-2 flex items-center gap-1.5 px-2 py-1 bg-black/70 border border-orange-500/60 rounded-sm" style={{ zIndex: 20 }}>
              <span className="w-1.5 h-1.5 rounded-full bg-orange-500 flex-shrink-0" />
              <span className="text-[9px] font-mono text-orange-400">ROI {captureROI.w}×{captureROI.h}px — captures will be cropped</span>
              <button onClick={clearROI} className="text-[9px] font-mono text-msi-muted hover:text-msi-red transition-colors ml-1">×</button>
            </div>
          )}

          {/* Path mode hint */}
          {toolMode === 'path' && !pathRunning && !spaceHeld && (
            <div className="absolute bottom-14 left-1/2 -translate-x-1/2 px-2 py-1 bg-black/70 border border-msi-amber/40 rounded-sm pointer-events-none" style={{ zIndex: 20 }}>
              <span className="text-[9px] font-mono text-msi-amber">
                {pathPoints.length === 0 ? 'Click to place waypoints' : `${pathPoints.length} waypoint${pathPoints.length > 1 ? 's' : ''} — click to add more`}
              </span>
            </div>
          )}

          {/* Pan mode hint */}
          {spaceHeld && (
            <div className="absolute bottom-14 left-1/2 -translate-x-1/2 px-2 py-1 bg-black/70 border border-msi-border rounded-sm pointer-events-none" style={{ zIndex: 20 }}>
              <span className="text-[9px] font-mono text-msi-muted">Pan mode — drag to move</span>
            </div>
          )}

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

          {/* Path run HUD */}
          {pathRunning && (
            <div
              className="absolute top-2 right-2 flex items-center gap-1.5 px-2 py-1 bg-black/70 border border-msi-amber/40 rounded-sm pointer-events-none"
              style={{ zIndex: 21 }}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-msi-amber animate-pulse"/>
              <span className="text-[9px] font-mono text-msi-amber uppercase tracking-wider">Path</span>
              <span className="text-[8px] font-mono text-msi-muted">
                {pathWpIndex + 1} / {pathPoints.length}
              </span>
            </div>
          )}

          {/* Tracking HUD — centroid error vector */}
          {tracking && trackError && (
            <div
              className="absolute inset-0 pointer-events-none"
              style={{ zIndex: 16 }}
            >
              {/* Error arrow from center to centroid */}
              <svg className="absolute inset-0 w-full h-full">
                <defs>
                  <marker id="arrowhead" markerWidth="6" markerHeight="6" refX="3" refY="3" orient="auto">
                    <path d="M0,0 L6,3 L0,6 Z" fill="#22c55e" opacity="0.85"/>
                  </marker>
                </defs>
                <line
                  x1="50%" y1="50%"
                  x2={`${50 + trackError.x * 18}%`}
                  y2={`${50 + trackError.y * 18}%`}
                  stroke="#22c55e" strokeWidth="1.5" opacity="0.85"
                  markerEnd="url(#arrowhead)"
                />
              </svg>
              {/* Status pill */}
              <div className="absolute top-2 right-2 flex items-center gap-1.5 px-2 py-1 bg-black/70 border border-msi-green/40 rounded-sm">
                <span className="w-1.5 h-1.5 rounded-full bg-msi-green animate-pulse"/>
                <span className="text-[9px] font-mono text-msi-green uppercase tracking-wider">Track</span>
                <span className="text-[8px] font-mono text-msi-muted">
                  S0:{Math.round(trackAnglesRef.current[0])}° S2:{Math.round(trackAnglesRef.current[2])}°
                </span>
              </div>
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
                    {/* Path run button — visible when path has waypoints */}
                    {pathPoints.length > 0 && (
                      <button
                        onClick={pathRunning ? stopPathRun : startPathRun}
                        disabled={!bleConnected}
                        title={!bleConnected ? 'Connect robot first' : pathRunning ? 'Stop path' : `Run path (${pathPoints.length} waypoints)`}
                        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-sm text-[10px] font-mono uppercase border transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${
                          pathRunning
                            ? 'bg-msi-amber/20 border-msi-amber text-msi-amber'
                            : 'bg-msi-card/80 border-msi-border text-msi-muted hover:text-msi-text'
                        }`}
                      >
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          {pathRunning ? (
                            <rect x="6" y="6" width="12" height="12" rx="1" fill="currentColor" stroke="none"/>
                          ) : (
                            <>
                              <circle cx="5"  cy="19" r="2"/>
                              <circle cx="12" cy="5"  r="2"/>
                              <circle cx="19" cy="14" r="2"/>
                              <polyline points="7,17 11,7"/>
                              <polyline points="13,7 17,12"/>
                              <polygon points="19,14 23,12 19,18" fill="currentColor" stroke="none"/>
                            </>
                          )}
                        </svg>
                        {pathRunning ? `WP ${pathWpIndex + 1}/${pathPoints.length}` : `Run (${pathPoints.length})`}
                      </button>
                    )}

                    {/* Robot track button */}
                    <button
                      onClick={tracking ? stopTracking : startTracking}
                      disabled={!bleConnected}
                      title={!bleConnected ? 'Connect robot first' : tracking ? 'Stop tracking' : 'Start robotic tracking'}
                      className={`flex items-center gap-1.5 px-2.5 py-1 rounded-sm text-[10px] font-mono uppercase border transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${
                        tracking
                          ? 'bg-msi-green/20 border-msi-green text-msi-green'
                          : 'bg-msi-card/80 border-msi-border text-msi-muted hover:text-msi-text'
                      }`}
                    >
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <circle cx="12" cy="12" r="9"/>
                        <circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"/>
                        <line x1="12" y1="3"  x2="12" y2="6"/>
                        <line x1="12" y1="18" x2="12" y2="21"/>
                        <line x1="3"  y1="12" x2="6"  y2="12"/>
                        <line x1="18" y1="12" x2="21" y2="12"/>
                      </svg>
                      {tracking ? 'Tracking' : 'Track'}
                    </button>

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
