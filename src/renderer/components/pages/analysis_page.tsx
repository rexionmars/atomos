import React, {
  useEffect, useRef, useState, useCallback, useMemo, memo,
} from 'react';
import { useCameraStore } from '../../stores/camera.store';
import type { CapturedFrameDTO } from '../../../shared/types/camera.types';
import {
  BAND_COLORS, BAND_ORDER,
  BandData, getLum, lumCache,
  loadImage,
} from '../../utils/spectral';
import { useROI } from '../../hooks/use_roi';
import ROIFloatingPanel from '../organisms/roi_floating_panel';

// ── Types ──────────────────────────────────────────────────────────────────

type LayerOp = 'add' | 'sub' | 'ratio' | 'mask';

interface Layer {
  band:    string;
  dataUrl: string;
  op:      LayerOp;
  weight:  number;
  enabled: boolean;
  channel: 'r' | 'g' | 'b' | 'lum';
}

function defaultLayer(frame: CapturedFrameDTO): Layer {
  return { band: frame.band, dataUrl: frame.dataUrl, op: 'add', weight: 100, enabled: true, channel: 'lum' };
}

// ── Compositor engine — chunked to avoid blocking the main thread ──────────
// Yields back to the event loop every CHUNK_SIZE pixels via setTimeout(0).

const CHUNK_SIZE = 400_000; // pixels per yielded chunk (~15ms burst on typical HW)

async function renderComposite(
  layers: Layer[],
  W: number,
  H: number,
  signal: { cancelled: boolean },
): Promise<ImageData | null> {
  const n = W * H;
  const r = new Float32Array(n);
  const g = new Float32Array(n);
  const b = new Float32Array(n);

  const enabled = layers.filter((l) => l.enabled);

  // Pre-fetch all luminance arrays (cached after first load)
  const lums: Float32Array[] = await Promise.all(enabled.map((l) => getLum(l.dataUrl)));
  if (signal.cancelled) return null;

  for (let li = 0; li < enabled.length; li++) {
    const layer = enabled[li];
    const lum   = lums[li];
    const w     = layer.weight / 100;
    let i       = 0;

    while (i < n) {
      if (signal.cancelled) return null;
      const end = Math.min(i + CHUNK_SIZE, n);
      for (; i < end; i++) {
        const v = lum[i] * w;
        if (layer.channel === 'lum') {
          if      (layer.op === 'add')   { r[i] += v; g[i] += v; b[i] += v; }
          else if (layer.op === 'sub')   { r[i] -= v; g[i] -= v; b[i] -= v; }
          else if (layer.op === 'ratio') {
            r[i] = (r[i] / (r[i] || 1)) * v;
            g[i] = (g[i] / (g[i] || 1)) * v;
            b[i] = (b[i] / (b[i] || 1)) * v;
          }
          else if (layer.op === 'mask') { r[i] *= v / 255; g[i] *= v / 255; b[i] *= v / 255; }
        } else {
          const ch  = layer.channel;
          const cur = ch === 'r' ? r[i] : ch === 'g' ? g[i] : b[i];
          let   val = cur;
          if      (layer.op === 'add')   val = cur + v;
          else if (layer.op === 'sub')   val = cur - v;
          else if (layer.op === 'ratio') val = cur > 0 ? (cur / (cur || 1)) * v : v;
          else if (layer.op === 'mask')  val = cur * (v / 255);
          if (ch === 'r') r[i] = val; else if (ch === 'g') g[i] = val; else b[i] = val;
        }
      }
      // Yield to event loop between chunks
      if (i < n) await new Promise<void>((res) => setTimeout(res, 0));
    }
  }

  if (signal.cancelled) return null;

  // Normalize
  const norm = (arr: Float32Array): Uint8ClampedArray => {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < n; i++) { if (arr[i] < lo) lo = arr[i]; if (arr[i] > hi) hi = arr[i]; }
    const range = hi - lo || 1;
    const out = new Uint8ClampedArray(n);
    for (let i = 0; i < n; i++) out[i] = ((arr[i] - lo) / range * 255 + 0.5) | 0;
    return out;
  };
  const nr = norm(r), ng = norm(g), nb = norm(b);
  const imgData = new ImageData(W, H);
  for (let i = 0; i < n; i++) {
    imgData.data[i * 4]     = nr[i];
    imgData.data[i * 4 + 1] = ng[i];
    imgData.data[i * 4 + 2] = nb[i];
    imgData.data[i * 4 + 3] = 255;
  }
  return imgData;
}

// ── Layer row — memoized to prevent re-render cascade ─────────────────────

const OP_LABELS: Record<LayerOp, string> = { add: 'Add', sub: 'Sub', ratio: 'Ratio', mask: 'Mask' };
const CH_LABELS: Record<string, string>  = { lum: 'Grey', r: 'R', g: 'G', b: 'B' };

const LayerRow = memo(({ layer, onChange }: {
  layer: Layer;
  onChange: (u: Partial<Layer>) => void;
}) => {
  const color = BAND_COLORS[layer.band] ?? '#888';
  return (
    <div className={`flex items-center gap-1.5 px-2 py-1.5 rounded border transition-colors ${
      layer.enabled ? 'border-msi-border bg-msi-surface' : 'border-msi-border/40 bg-msi-surface/40 opacity-50'
    }`}>
      <button
        onClick={() => onChange({ enabled: !layer.enabled })}
        className="w-3 h-3 rounded-sm border flex-shrink-0"
        style={{ backgroundColor: layer.enabled ? color : 'transparent', borderColor: color }}
      />
      <span className="text-[9px] font-mono text-msi-text uppercase w-8 flex-shrink-0">{layer.band}</span>
      <select value={layer.channel}
        onChange={(e) => onChange({ channel: e.target.value as Layer['channel'] })}
        className="bg-msi-panel border border-msi-border text-[9px] font-mono text-msi-muted px-1 py-0.5 focus:outline-none w-12 flex-shrink-0">
        {(Object.keys(CH_LABELS) as Layer['channel'][]).map((k) => (
          <option key={k} value={k}>{CH_LABELS[k]}</option>
        ))}
      </select>
      <select value={layer.op}
        onChange={(e) => onChange({ op: e.target.value as LayerOp })}
        className="bg-msi-panel border border-msi-border text-[9px] font-mono text-msi-muted px-1 py-0.5 focus:outline-none w-14 flex-shrink-0">
        {(Object.keys(OP_LABELS) as LayerOp[]).map((k) => (
          <option key={k} value={k}>{OP_LABELS[k]}</option>
        ))}
      </select>
      {/* Slider: use uncontrolled ref to avoid state update on every tick */}
      <input type="range" min={0} max={100} step={5} defaultValue={layer.weight}
        onMouseUp={(e)   => onChange({ weight: Number((e.target as HTMLInputElement).value) })}
        onTouchEnd={(e)  => onChange({ weight: Number((e.target as HTMLInputElement).value) })}
        className="servo-slider flex-1 h-1"
        style={{ '--pct': `${layer.weight}%` } as React.CSSProperties}
      />
      <span className="text-[9px] font-mono text-msi-muted w-7 text-right flex-shrink-0">{layer.weight}%</span>
    </div>
  );
});

// ── Free compositor ────────────────────────────────────────────────────────

interface CompositorProps {
  frames:          CapturedFrameDTO[];
  imgSize:         { w: number; h: number };
  onPixelInspect:  (x: number, y: number, bands: Record<string, number>) => void;
  onCanvasReady:   (c: HTMLCanvasElement) => void;
  onBandDataReady: (bd: BandData) => void;
  roiHandlers:     { onMouseDown: (e: React.MouseEvent) => void };
  containerRef:    React.RefObject<HTMLDivElement>;
  roiOverlayRef:   React.RefObject<HTMLCanvasElement>;
}

const FreeCompositor: React.FC<CompositorProps> = ({
  frames, imgSize, onPixelInspect, onCanvasReady, onBandDataReady,
  roiHandlers, containerRef, roiOverlayRef,
}) => {
  const canvasRef    = useRef<HTMLCanvasElement>(null);
  const signalRef    = useRef<{ cancelled: boolean }>({ cancelled: false });
  const [layers,     setLayers]    = useState<Layer[]>([]);
  const [rendering,  setRendering] = useState(false);

  useEffect(() => {
    setLayers((prev) => frames.map((f) => prev.find((l) => l.band === f.band) ?? defaultLayer(f)));
  }, [frames]);

  // Build and emit bandData — deferred so the first paint renders before heavy decode begins
  useEffect(() => {
    if (frames.length === 0) return;
    let cancelled = false;
    let tidRef: ReturnType<typeof setTimeout>;
    const rafId = requestAnimationFrame(() => {
      tidRef = setTimeout(async () => {
        const bd: BandData = new Map();
        for (const f of frames) {
          if (cancelled) return;
          bd.set(f.band, await getLum(f.dataUrl));
        }
        if (!cancelled) onBandDataReady(bd);
      }, 0);
    });
    return () => { cancelled = true; cancelAnimationFrame(rafId); clearTimeout(tidRef); };
  }, [frames, onBandDataReady]);

  // Re-render composite — chunked, cancellable, deferred past first paint
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || imgSize.w === 0 || frames.length === 0) return;

    // Cancel any in-flight render
    signalRef.current.cancelled = true;
    const sig = { cancelled: false };
    signalRef.current = sig;

    setRendering(true);
    // Defer past the current frame so the UI shows "Compositing…" before blocking
    const rafId = requestAnimationFrame(() => {
      renderComposite(layers, imgSize.w, imgSize.h, sig).then((imgData) => {
        if (!imgData || sig.cancelled) return;
        canvas.width  = imgSize.w;
        canvas.height = imgSize.h;
        canvas.getContext('2d', { willReadFrequently: true })!.putImageData(imgData, 0, 0);
        onCanvasReady(canvas);
        setRendering(false);
      });
    });
    return () => { sig.cancelled = true; cancelAnimationFrame(rafId); };
  }, [layers, imgSize, frames, onCanvasReady]);

  const updateLayer = useCallback((idx: number, updated: Partial<Layer>) =>
    setLayers((prev) => prev.map((l, i) => i === idx ? { ...l, ...updated } : l)),
  []);

  const handleCanvasClick = useCallback(async (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const px = Math.round((e.clientX - rect.left) * (canvas.width  / rect.width));
    const py = Math.round((e.clientY - rect.top)  * (canvas.height / rect.height));
    const bandValues: Record<string, number> = {};
    for (const f of frames) {
      const lum = await getLum(f.dataUrl);
      bandValues[f.band] = Math.round(lum[py * canvas.width + px] ?? 0);
    }
    onPixelInspect(px, py, bandValues);
  }, [frames, onPixelInspect]);

  return (
    <div className="flex flex-col gap-2 h-full">
      {/* Layer list */}
      <div className="flex-shrink-0 flex flex-col gap-1">
        <div className="flex items-center gap-2 mb-1">
          <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest flex-1">Layers</span>
          <span className="text-[8px] font-mono text-msi-muted/50">Channel · Op · Weight</span>
        </div>
        {layers.length === 0 && <span className="text-[9px] font-mono text-msi-muted/40">No frames yet</span>}
        {layers.map((layer, i) => (
          <LayerRow key={layer.band} layer={layer} onChange={(u) => updateLayer(i, u)} />
        ))}
      </div>

      {/* Canvas viewport */}
      <div
        ref={containerRef}
        className="flex-1 relative bg-black rounded overflow-hidden flex items-center justify-center min-h-0"
        onMouseDown={roiHandlers.onMouseDown}
        style={{ cursor: 'crosshair' }}
      >
        {frames.length === 0 ? (
          <div className="flex flex-col items-center gap-2 p-4">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="1" className="text-msi-muted/30">
              <rect x="3" y="3" width="18" height="18" rx="2"/>
              <circle cx="8.5" cy="8.5" r="1.5"/>
              <polyline points="21 15 16 10 5 21"/>
            </svg>
            <span className="text-[9px] font-mono text-msi-muted text-center">No frames captured yet</span>
          </div>
        ) : (
          <>
            <canvas
              ref={canvasRef}
              className="max-w-full max-h-full object-contain"
              onClick={handleCanvasClick}
              title="Click to inspect pixel · Drag to draw ROI"
            />
            {rendering && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/60" style={{ zIndex: 5 }}>
                <span className="text-[9px] font-mono text-msi-muted animate-pulse">Compositing…</span>
              </div>
            )}
          </>
        )}
        <canvas
          ref={roiOverlayRef}
          className="absolute inset-0 w-full h-full pointer-events-none"
          style={{ zIndex: 10 }}
        />
      </div>
    </div>
  );
};

// ── Spectral cube — memoized, only redraws when frames/selection change ────

const CUBE_SLICE_H  = 28;
const CUBE_DEPTH_DY = 18;
const CUBE_LABEL_W  = 28;

const SpectralCube = memo(({ frames, selectedBand, onSelectBand }: {
  frames:       CapturedFrameDTO[];
  selectedBand: string | null;
  onSelectBand: (band: string) => void;
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || frames.length === 0) return;
    let cancelled = false;
    (async () => {
      const slices: { band: string; img: HTMLImageElement }[] = [];
      for (const f of frames) slices.push({ band: f.band, img: await loadImage(f.dataUrl) });
      if (cancelled) return;

      const n = slices.length;
      const displayW = 180;
      const cW = CUBE_LABEL_W + displayW;
      const cH = (n - 1) * CUBE_DEPTH_DY + CUBE_SLICE_H + 2;
      canvas.width = cW; canvas.height = cH;
      const ctx = canvas.getContext('2d')!;
      ctx.clearRect(0, 0, cW, cH);

      for (let s = n - 1; s >= 0; s--) {
        const { band, img } = slices[s];
        const oy = (n - 1 - s) * CUBE_DEPTH_DY;
        const ox = CUBE_LABEL_W;
        const off = document.createElement('canvas');
        off.width = displayW; off.height = CUBE_SLICE_H;
        const octx = off.getContext('2d')!;
        octx.filter = 'grayscale(100%) brightness(1.1)';
        octx.drawImage(img, 0, 0, displayW, CUBE_SLICE_H);
        octx.filter = 'none';
        const color  = BAND_COLORS[band] ?? '#888';
        const isSel  = band === selectedBand;
        octx.globalCompositeOperation = 'multiply';
        octx.fillStyle = color + (isSel ? 'bb' : '55');
        octx.fillRect(0, 0, displayW, CUBE_SLICE_H);
        octx.globalCompositeOperation = 'source-over';
        octx.fillStyle = 'rgba(255,255,255,0.12)';
        octx.fillRect(0, 0, displayW, 3);
        ctx.drawImage(off, ox, oy);
        ctx.strokeStyle = isSel ? color : 'rgba(255,255,255,0.12)';
        ctx.lineWidth   = isSel ? 1.5 : 0.5;
        ctx.strokeRect(ox + 0.5, oy + 0.5, displayW - 1, CUBE_SLICE_H - 1);
        ctx.font        = `${isSel ? 'bold ' : ''}9px monospace`;
        ctx.fillStyle   = color;
        ctx.textBaseline = 'middle';
        ctx.fillText(band.toUpperCase(), 2, oy + CUBE_SLICE_H / 2);
      }

      ctx.strokeStyle = 'rgba(255,255,255,0.25)';
      ctx.lineWidth   = 0.5;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(CUBE_LABEL_W - 4, 0);
      ctx.lineTo(CUBE_LABEL_W - 4, cH);
      ctx.stroke();
      ctx.setLineDash([]);
    })();
    return () => { cancelled = true; };
  }, [frames, selectedBand]);

  const handleClick = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || frames.length === 0) return;
    const rect = canvas.getBoundingClientRect();
    const cy   = (e.clientY - rect.top) * (canvas.height / rect.height);
    const n    = frames.length;
    for (let s = 0; s < n; s++) {
      const oy = (n - 1 - s) * CUBE_DEPTH_DY;
      if (cy >= oy && cy <= oy + CUBE_SLICE_H) { onSelectBand(frames[s].band); return; }
    }
  }, [frames, onSelectBand]);

  if (frames.length === 0) {
    return (
      <div className="flex items-center justify-center h-24 border border-dashed border-msi-border rounded">
        <span className="text-[9px] font-mono text-msi-muted/40">Spectral cube — waiting for frames</span>
      </div>
    );
  }
  return (
    <canvas ref={canvasRef} className="w-full cursor-pointer rounded"
      onClick={handleClick} style={{ imageRendering: 'auto' }} />
  );
});

// ── Spectral chart — memoized ──────────────────────────────────────────────

const SpectralChart = memo(({ pixel }: {
  pixel: { x: number; y: number; bands: Record<string, number> } | null;
}) => {
  if (!pixel) {
    return (
      <div className="flex flex-col items-center gap-1.5 py-2">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.5" className="text-msi-muted/30">
          <polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>
        </svg>
        <span className="text-[8px] font-mono text-msi-muted/40 text-center">Click composite to inspect pixel</span>
      </div>
    );
  }
  const present = [
    ...BAND_ORDER.filter((b) => b in pixel.bands),
    ...Object.keys(pixel.bands).filter((b) => !BAND_ORDER.includes(b)),
  ];
  const maxVal = Math.max(...present.map((b) => pixel.bands[b]), 1);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between mb-0.5">
        <span className="text-[9px] font-mono text-msi-muted uppercase tracking-wider">Spectral Profile</span>
        <span className="text-[8px] font-mono text-msi-muted">({pixel.x}, {pixel.y})</span>
      </div>
      {present.map((band) => {
        const val = pixel.bands[band];
        const pct = Math.round((val / maxVal) * 100);
        return (
          <div key={band} className="flex items-center gap-1.5">
            <span className="text-[8px] font-mono text-msi-muted w-8 uppercase leading-none">{band}</span>
            <div className="flex-1 h-2.5 bg-msi-border rounded-sm overflow-hidden">
              <div className="h-full rounded-sm transition-all duration-150"
                style={{ width: `${pct}%`, backgroundColor: BAND_COLORS[band] ?? '#888' }} />
            </div>
            <span className="text-[8px] font-mono text-msi-text w-6 text-right leading-none">{val}</span>
          </div>
        );
      })}
    </div>
  );
});

// ── Main AnalysisPage ──────────────────────────────────────────────────────

const AnalysisPage: React.FC = () => {
  const { capturedFrames, clearFrames } = useCameraStore();
  const [selectedBand,   setSelectedBand]   = useState<string | null>(null);
  const [inspectedPixel, setInspectedPixel] = useState<{ x: number; y: number; bands: Record<string, number> } | null>(null);
  const [saving,         setSaving]         = useState(false);
  const [saveResult,     setSaveResult]     = useState<string | null>(null);
  const [imgSize,        setImgSize]        = useState({ w: 0, h: 0 });
  const [bandData,       setBandData]       = useState<BandData | null>(null);
  const [compCanvas,     setCompCanvas]     = useState<HTMLCanvasElement | null>(null);
  const [containerSz,    setContainerSz]    = useState({ w: 0, h: 0 });

  const compositorContainerRef = useRef<HTMLDivElement>(null);
  const roiOverlayRef          = useRef<HTMLCanvasElement>(null);

  const orderedFrames = useMemo(() =>
    BAND_ORDER.map((b) => capturedFrames.find((f) => f.band === b)).filter(Boolean) as CapturedFrameDTO[],
  [capturedFrames]);
  const allFrames = useMemo(() =>
    [...orderedFrames, ...capturedFrames.filter((f) => !BAND_ORDER.includes(f.band))],
  [orderedFrames, capturedFrames]);

  const selectedFrame = allFrames.find((f) => f.band === selectedBand) ?? allFrames[0] ?? null;

  useEffect(() => {
    if (allFrames.length === 0) { setImgSize({ w: 0, h: 0 }); return; }
    loadImage(allFrames[0].dataUrl).then((img) =>
      setImgSize({ w: img.naturalWidth, h: img.naturalHeight }));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capturedFrames]);

  useEffect(() => {
    const el = compositorContainerRef.current;
    if (!el) return;
    const obs = new ResizeObserver(([entry]) =>
      setContainerSz({ w: entry.contentRect.width, h: entry.contentRect.height }));
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const { roi, displayRoi, handlers: roiHandlers, clearROI } = useROI(
    compositorContainerRef,
    imgSize.w,
    imgSize.h,
    {
      onSingleClick: (x, y) => {
        if (!bandData || imgSize.w === 0) return;
        const bands: Record<string, number> = {};
        for (const [band, lum] of bandData)
          bands[band] = Math.round(lum[y * imgSize.w + x] ?? 0);
        setInspectedPixel({ x, y, bands });
      },
    },
    roiOverlayRef,
  );

  const handleSaveSession = async () => {
    if (allFrames.length === 0) return;
    setSaving(true); setSaveResult(null);
    try {
      const sessionId = Date.now().toString(36).toUpperCase();
      const result = await window.electronAPI.saveSession(
        allFrames.map((f) => ({ band: f.band, dataUrl: f.dataUrl, wavelengthNm: f.wavelengthNm, timestamp: f.timestamp })),
        sessionId,
      );
      if (result.ok) setSaveResult(`Saved → ${result.dir}`);
      else if (!result.cancelled) setSaveResult(result.error ?? 'Save failed');
    } finally { setSaving(false); }
  };

  const handleBandDataReady = useCallback((bd: BandData) => setBandData(bd), []);
  const handleCanvasReady   = useCallback((c: HTMLCanvasElement) => setCompCanvas(c), []);

  return (
    <div className="flex flex-col h-full overflow-hidden bg-msi-bg">

      {/* ── Top strip ──────────────────────────────────────────── */}
      <div className="flex-shrink-0 flex gap-px border-b border-msi-border bg-msi-border">

        <div className="flex-1 bg-msi-bg px-4 py-2.5 flex flex-col gap-1">
          <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Session</span>
          <div className="flex gap-4 items-end">
            <div className="flex flex-col">
              <span className="text-xl font-mono text-msi-accent leading-none">{allFrames.length}</span>
              <span className="text-[9px] font-mono text-msi-muted">frames</span>
            </div>
            <div className="flex flex-col">
              <span className="text-sm font-mono text-msi-text leading-none">
                {allFrames[0]?.width ?? '--'}×{allFrames[0]?.height ?? '--'}
              </span>
              <span className="text-[9px] font-mono text-msi-muted">resolution</span>
            </div>
          </div>
        </div>

        <div className="flex-1 bg-msi-bg px-4 py-2.5 flex flex-col gap-1.5">
          <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Spectral Bands</span>
          <div className="flex gap-2">
            {BAND_ORDER.map((b) => {
              const captured = allFrames.some((f) => f.band === b);
              return (
                <button key={b} onClick={() => captured && setSelectedBand(b)}
                  className="flex flex-col items-center gap-0.5">
                  <span
                    className={`w-2.5 h-2.5 rounded-full transition-opacity ${captured ? 'opacity-100' : 'opacity-20'} ${selectedBand === b ? 'ring-1 ring-white ring-offset-1 ring-offset-msi-bg' : ''}`}
                    style={{ backgroundColor: BAND_COLORS[b] }}
                  />
                  <span className={`text-[8px] font-mono uppercase ${captured ? 'text-msi-text' : 'text-msi-muted'}`}>{b}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="bg-msi-bg px-4 py-2.5 flex flex-col justify-center gap-1.5">
          <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Actions</span>
          <div className="flex gap-2">
            <button onClick={handleSaveSession} disabled={saving || allFrames.length === 0}
              className="px-3 py-1 text-[9px] font-mono uppercase tracking-wider border border-msi-accent text-msi-accent hover:bg-msi-accent hover:text-white transition-colors disabled:opacity-40 disabled:cursor-not-allowed">
              {saving ? 'Saving…' : 'Export'}
            </button>
            <button
              onClick={() => {
                lumCache.clear(); clearFrames();
                setInspectedPixel(null); setSaveResult(null);
                setSelectedBand(null); clearROI();
              }}
              disabled={allFrames.length === 0}
              className="px-3 py-1 text-[9px] font-mono uppercase tracking-wider border border-msi-border text-msi-muted hover:border-msi-red hover:text-msi-red transition-colors disabled:opacity-40 disabled:cursor-not-allowed">
              Clear
            </button>
          </div>
          {saveResult && (
            <span className="text-[8px] font-mono text-msi-green max-w-[200px] truncate" title={saveResult}>
              {saveResult}
            </span>
          )}
        </div>
      </div>

      {/* ── Body ───────────────────────────────────────────────── */}
      <div className="flex flex-1 overflow-hidden gap-px bg-msi-border">

        {/* Left — band list + band viewer */}
        <div className="w-48 flex-shrink-0 bg-msi-bg overflow-y-auto flex flex-col">
          <div className="p-3 flex flex-col gap-2 border-b border-msi-border">
            <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Bands</span>
            {allFrames.length === 0 ? (
              <span className="text-[8px] font-mono text-msi-muted/40 leading-relaxed">
                No frames. Run capture pipeline first.
              </span>
            ) : allFrames.map((frame) => {
              const color = BAND_COLORS[frame.band] ?? '#888';
              return (
                <button key={frame.band} onClick={() => setSelectedBand(frame.band)}
                  className={`flex items-center gap-2 p-1.5 rounded border transition-colors text-left ${
                    selectedBand === frame.band
                      ? 'border-msi-accent bg-msi-accent/10'
                      : 'border-msi-border bg-msi-surface hover:border-msi-text'
                  }`}>
                  <div className="relative w-12 h-8 flex-shrink-0 rounded-sm overflow-hidden bg-black">
                    <img src={frame.dataUrl} alt={frame.band} className="w-full h-full object-cover grayscale" />
                    <span className="absolute top-0.5 left-0.5 w-1.5 h-1.5 rounded-full"
                      style={{ backgroundColor: color }} />
                  </div>
                  <div className="flex flex-col min-w-0">
                    <span className="text-[9px] font-mono text-msi-text uppercase">{frame.band}</span>
                    <span className="text-[8px] font-mono text-msi-muted">{frame.wavelengthNm || '--'} nm</span>
                  </div>
                </button>
              );
            })}
          </div>

          {selectedFrame && (
            <div className="p-3 flex flex-col gap-1.5">
              <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Band View</span>
              <div className="relative w-full rounded overflow-hidden bg-black" style={{ paddingBottom: '75%' }}>
                <img src={selectedFrame.dataUrl} alt={selectedFrame.band}
                  className="absolute inset-0 w-full h-full object-contain grayscale" />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[9px] font-mono text-msi-text uppercase">{selectedFrame.band}</span>
                <span className="text-[8px] font-mono text-msi-muted">{selectedFrame.wavelengthNm} nm</span>
              </div>
              <span className="text-[8px] font-mono text-msi-muted">
                {selectedFrame.width}×{selectedFrame.height}px
              </span>
            </div>
          )}
        </div>

        {/* Center — compositor */}
        <div
          ref={compositorContainerRef}
          className="flex-1 bg-msi-bg overflow-hidden p-3 flex flex-col gap-0 relative"
        >
          <div className="flex items-center gap-2 mb-2 flex-shrink-0">
            <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest flex-1">
              Free Compositor
            </span>
            {roi && (
              <div className="flex items-center gap-1.5">
                <span className="text-[8px] font-mono text-msi-accent/70">ROI {roi.w}×{roi.h}px</span>
                <button onClick={clearROI}
                  className="text-[9px] font-mono text-msi-muted hover:text-msi-red transition-colors">×</button>
              </div>
            )}
          </div>

          <div className="flex-1 min-h-0">
            <FreeCompositor
              frames={allFrames}
              imgSize={imgSize}
              onPixelInspect={(x, y, bands) => setInspectedPixel({ x, y, bands })}
              onCanvasReady={handleCanvasReady}
              onBandDataReady={handleBandDataReady}
              roiHandlers={roiHandlers}
              containerRef={compositorContainerRef}
              roiOverlayRef={roiOverlayRef}
            />
          </div>

          {roi && displayRoi && containerSz.w > 0 && (
            <ROIFloatingPanel
              roi={roi}
              displayRoi={displayRoi}
              containerWidth={containerSz.w}
              containerHeight={containerSz.h}
              sourceCanvas={compCanvas}
              bandData={bandData}
              imageW={imgSize.w}
              imageH={imgSize.h}
              availableIndices={[]}
              onClose={clearROI}
            />
          )}
        </div>

        {/* Right — spectral cube + pixel inspector */}
        <div className="w-60 flex-shrink-0 bg-msi-bg overflow-y-auto flex flex-col">
          <div className="p-3 border-b border-msi-border flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Spectral Cube</span>
              <span className="text-[8px] font-mono text-msi-muted/50">{allFrames.length} slices</span>
            </div>
            <SpectralCube frames={allFrames} selectedBand={selectedBand} onSelectBand={setSelectedBand} />
            <span className="text-[8px] font-mono text-msi-muted/40 text-center">
              Click a slice to select band
            </span>
          </div>
          <div className="p-3 flex flex-col gap-2">
            <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Pixel Inspector</span>
            <SpectralChart pixel={inspectedPixel} />
          </div>
        </div>

      </div>
    </div>
  );
};

export default AnalysisPage;
