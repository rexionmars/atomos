import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useCameraStore } from '../../stores/camera.store';
import type { CapturedFrameDTO } from '../../../shared/types/camera.types';

// ── Constants ──────────────────────────────────────────────────────────────

const BAND_COLORS: Record<string, string> = {
  UV:    '#8b5cf6',
  Blue:  '#3b82f6',
  Green: '#22c55e',
  Red:   '#ef4444',
  IR:    '#f97316',
};
const BAND_ORDER = ['UV', 'Blue', 'Green', 'Red', 'IR'];

// ── Image decoding helpers ─────────────────────────────────────────────────

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.src = dataUrl;
  });
}

/**
 * Rec.601 perceptual luminance per pixel from a band image.
 * Returns a Float32Array (0–255) so math downstream stays float.
 */
function extractLuminance(img: HTMLImageElement): Float32Array {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  const out = new Float32Array(c.width * c.height);
  for (let i = 0; i < out.length; i++) {
    out[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  }
  return out;
}

/** Module-level cache keyed by dataUrl */
const lumCache = new Map<string, Float32Array>();

async function getLum(dataUrl: string): Promise<Float32Array> {
  if (lumCache.has(dataUrl)) return lumCache.get(dataUrl)!;
  const img = await loadImage(dataUrl);
  const lum = extractLuminance(img);
  lumCache.set(dataUrl, lum);
  return lum;
}

/** Get image natural size without full decode (uses cache if available) */
async function getImageSize(dataUrl: string): Promise<{ w: number; h: number }> {
  const img = await loadImage(dataUrl);
  return { w: img.naturalWidth, h: img.naturalHeight };
}

// ── Layer compositor types ─────────────────────────────────────────────────

type LayerOp = 'add' | 'sub' | 'ratio' | 'mask';

interface Layer {
  band: string;
  dataUrl: string;
  op: LayerOp;
  weight: number;   // 0-100
  enabled: boolean;
  /** Which output channel this layer writes to: r, g, b, or all (luminance) */
  channel: 'r' | 'g' | 'b' | 'lum';
}

function defaultLayer(frame: CapturedFrameDTO): Layer {
  return {
    band: frame.band,
    dataUrl: frame.dataUrl,
    op: 'add',
    weight: 100,
    enabled: true,
    channel: 'lum',
  };
}

// ── Compositor engine ──────────────────────────────────────────────────────

async function renderComposite(
  layers: Layer[],
  W: number,
  H: number,
): Promise<ImageData> {
  const pixels = W * H;
  const r = new Float32Array(pixels);
  const g = new Float32Array(pixels);
  const b = new Float32Array(pixels);

  const activeLayers = layers.filter((l) => l.enabled);

  for (const layer of activeLayers) {
    const lum = await getLum(layer.dataUrl);
    const w = layer.weight / 100;

    for (let i = 0; i < pixels; i++) {
      const v = lum[i] * w;
      const existing_r = r[i], existing_g = g[i], existing_b = b[i];

      if (layer.channel === 'lum') {
        // Writes as grey (equal to all channels)
        if (layer.op === 'add')   { r[i] += v; g[i] += v; b[i] += v; }
        else if (layer.op === 'sub')  { r[i] -= v; g[i] -= v; b[i] -= v; }
        else if (layer.op === 'ratio') {
          const denom_r = existing_r || 1, denom_g = existing_g || 1, denom_b = existing_b || 1;
          r[i] = (existing_r / denom_r) * v;
          g[i] = (existing_g / denom_g) * v;
          b[i] = (existing_b / denom_b) * v;
        }
        else if (layer.op === 'mask') { r[i] *= v / 255; g[i] *= v / 255; b[i] *= v / 255; }
      } else {
        // Writes to a specific R, G, or B output channel only
        const ch = layer.channel;
        const cur = ch === 'r' ? r[i] : ch === 'g' ? g[i] : b[i];
        let val = cur;
        if (layer.op === 'add')   val = cur + v;
        else if (layer.op === 'sub')  val = cur - v;
        else if (layer.op === 'ratio') val = cur > 0 ? (cur / (cur || 1)) * v : v;
        else if (layer.op === 'mask') val = cur * (v / 255);
        if (ch === 'r') r[i] = val;
        else if (ch === 'g') g[i] = val;
        else b[i] = val;
      }
    }
  }

  // Normalize each channel independently to 0-255
  const normalize = (arr: Float32Array) => {
    let min = Infinity, max = -Infinity;
    for (let i = 0; i < arr.length; i++) {
      if (arr[i] < min) min = arr[i];
      if (arr[i] > max) max = arr[i];
    }
    const range = max - min || 1;
    const out = new Uint8ClampedArray(arr.length);
    for (let i = 0; i < arr.length; i++) out[i] = Math.round(((arr[i] - min) / range) * 255);
    return out;
  };

  const nr = normalize(r), ng = normalize(g), nb = normalize(b);
  const imgData = new ImageData(W, H);
  for (let i = 0; i < pixels; i++) {
    imgData.data[i * 4]     = nr[i];
    imgData.data[i * 4 + 1] = ng[i];
    imgData.data[i * 4 + 2] = nb[i];
    imgData.data[i * 4 + 3] = 255;
  }
  return imgData;
}

// ── Layer row component ────────────────────────────────────────────────────

interface LayerRowProps {
  layer: Layer;
  onChange: (updated: Partial<Layer>) => void;
}

const OP_LABELS: Record<LayerOp, string> = {
  add: 'Add', sub: 'Sub', ratio: 'Ratio', mask: 'Mask',
};
const CH_LABELS: Record<string, string> = {
  lum: 'Grey', r: 'R', g: 'G', b: 'B',
};

const LayerRow: React.FC<LayerRowProps> = ({ layer, onChange }) => {
  const color = BAND_COLORS[layer.band] ?? '#888';
  return (
    <div className={`flex items-center gap-1.5 px-2 py-1.5 rounded border transition-colors ${
      layer.enabled ? 'border-msi-border bg-msi-surface' : 'border-msi-border/40 bg-msi-surface/40 opacity-50'
    }`}>
      {/* Enable toggle */}
      <button
        onClick={() => onChange({ enabled: !layer.enabled })}
        className="w-3 h-3 rounded-sm border border-msi-border flex-shrink-0 flex items-center justify-center"
        style={{ backgroundColor: layer.enabled ? color : 'transparent', borderColor: color }}
        title={layer.enabled ? 'Hide layer' : 'Show layer'}
      />

      {/* Band name */}
      <span className="text-[9px] font-mono text-msi-text uppercase w-8 flex-shrink-0">{layer.band}</span>

      {/* Channel output */}
      <select
        value={layer.channel}
        onChange={(e) => onChange({ channel: e.target.value as Layer['channel'] })}
        className="bg-msi-panel border border-msi-border text-[9px] font-mono text-msi-muted px-1 py-0.5 focus:outline-none w-12 flex-shrink-0"
      >
        {(Object.keys(CH_LABELS) as Layer['channel'][]).map((k) => (
          <option key={k} value={k}>{CH_LABELS[k]}</option>
        ))}
      </select>

      {/* Operation */}
      <select
        value={layer.op}
        onChange={(e) => onChange({ op: e.target.value as LayerOp })}
        className="bg-msi-panel border border-msi-border text-[9px] font-mono text-msi-muted px-1 py-0.5 focus:outline-none w-14 flex-shrink-0"
      >
        {(Object.keys(OP_LABELS) as LayerOp[]).map((k) => (
          <option key={k} value={k}>{OP_LABELS[k]}</option>
        ))}
      </select>

      {/* Weight slider */}
      <input
        type="range" min={0} max={100} step={5}
        value={layer.weight}
        onChange={(e) => onChange({ weight: Number(e.target.value) })}
        className="servo-slider flex-1 h-1"
        style={{ '--pct': `${layer.weight}%` } as React.CSSProperties}
      />
      <span className="text-[9px] font-mono text-msi-muted w-7 text-right flex-shrink-0">{layer.weight}%</span>
    </div>
  );
};

// ── Free compositor panel ──────────────────────────────────────────────────

interface CompositorProps {
  frames: CapturedFrameDTO[];
  onPixelInspect: (x: number, y: number, bands: Record<string, number>) => void;
}

const FreeCompositor: React.FC<CompositorProps> = ({ frames, onPixelInspect }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [layers, setLayers] = useState<Layer[]>([]);
  const [rendering, setRendering] = useState(false);
  const [imgSize, setImgSize] = useState({ w: 0, h: 0 });

  // Sync layers when frames change (add new bands, remove gone ones)
  useEffect(() => {
    setLayers((prev) => {
      const next = frames.map((f) => {
        const existing = prev.find((l) => l.band === f.band);
        return existing ?? defaultLayer(f);
      });
      return next;
    });
  }, [frames]);

  // Get reference dimensions once
  useEffect(() => {
    if (frames.length === 0) { setImgSize({ w: 0, h: 0 }); return; }
    getImageSize(frames[0].dataUrl).then(({ w, h }) => setImgSize({ w, h }));
  }, [frames]);

  // Re-render composite whenever layers or size changes
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || imgSize.w === 0 || frames.length === 0) return;

    let cancelled = false;
    setRendering(true);

    renderComposite(layers, imgSize.w, imgSize.h).then((imgData) => {
      if (cancelled) return;
      canvas.width  = imgSize.w;
      canvas.height = imgSize.h;
      canvas.getContext('2d', { willReadFrequently: true })!.putImageData(imgData, 0, 0);
      setRendering(false);
    });

    return () => { cancelled = true; };
  }, [layers, imgSize, frames]);

  const updateLayer = (idx: number, updated: Partial<Layer>) => {
    setLayers((prev) => prev.map((l, i) => i === idx ? { ...l, ...updated } : l));
  };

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
        {layers.length === 0 && (
          <span className="text-[9px] font-mono text-msi-muted/40">No frames yet</span>
        )}
        {layers.map((layer, i) => (
          <LayerRow key={layer.band} layer={layer} onChange={(u) => updateLayer(i, u)} />
        ))}
      </div>

      {/* Canvas */}
      <div className="flex-1 relative bg-black rounded overflow-hidden flex items-center justify-center min-h-0">
        {frames.length === 0 ? (
          <div className="flex flex-col items-center gap-2 p-4">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" className="text-msi-muted/30">
              <rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/>
              <polyline points="21 15 16 10 5 21"/>
            </svg>
            <span className="text-[9px] font-mono text-msi-muted text-center">
              No frames captured yet
            </span>
          </div>
        ) : (
          <>
            <canvas
              ref={canvasRef}
              className="max-w-full max-h-full object-contain cursor-crosshair"
              onClick={handleCanvasClick}
              title="Click to inspect pixel"
            />
            {rendering && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/60">
                <span className="text-[9px] font-mono text-msi-muted animate-pulse">Compositing…</span>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};

// ── Spectral cube ──────────────────────────────────────────────────────────
// Isometric-projection stack: each band is drawn as a thin slice shifted by
// (dx, dy) in screen space, creating the illusion of a 3D spectral cube.

const SLICE_DX = 14;  // horizontal offset per band slice (isometric X)
const SLICE_DY = 8;   // vertical   offset per band slice (isometric Z/depth)
const SLICE_H_RATIO = 0.35; // height of each slice as fraction of canvas height

interface SpectralCubeProps {
  frames: CapturedFrameDTO[];
  selectedBand: string | null;
  onSelectBand: (band: string) => void;
}

const SpectralCube: React.FC<SpectralCubeProps> = ({ frames, selectedBand, onSelectBand }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || frames.length === 0) return;

    let cancelled = false;

    (async () => {
      // Load all band images as offscreen canvases
      const slices: { band: string; img: HTMLImageElement }[] = [];
      for (const f of frames) {
        const img = await loadImage(f.dataUrl);
        slices.push({ band: f.band, img });
      }
      if (cancelled) return;

      const W = slices[0].img.naturalWidth;
      const H = slices[0].img.naturalHeight;
      const n = slices.length;

      // Canvas size: account for the isometric offset of all slices
      const totalDX = (n - 1) * SLICE_DX;
      const totalDY = (n - 1) * SLICE_DY;
      const sliceH  = Math.round(H * SLICE_H_RATIO);
      const sliceW  = W;

      canvas.width  = sliceW + totalDX;
      canvas.height = sliceH + totalDY + 4;

      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      // Draw back → front (first captured band = back of cube)
      for (let s = n - 1; s >= 0; s--) {
        const { band, img } = slices[s];
        const ox = s * SLICE_DX;
        const oy = (n - 1 - s) * SLICE_DY;

        // Offscreen: draw full image, scale to slice height
        const offscreen = document.createElement('canvas');
        offscreen.width  = sliceW;
        offscreen.height = sliceH;
        const octx = offscreen.getContext('2d', { willReadFrequently: true })!;

        // Grayscale filter
        octx.filter = 'grayscale(100%)';
        octx.drawImage(img, 0, 0, sliceW, sliceH);
        octx.filter = 'none';

        // Tint selected band with its spectral color
        if (band === selectedBand) {
          const color = BAND_COLORS[band] ?? '#888';
          octx.globalCompositeOperation = 'multiply';
          octx.fillStyle = color + '88'; // semi-transparent tint
          octx.fillRect(0, 0, sliceW, sliceH);
          octx.globalCompositeOperation = 'source-over';
        }

        ctx.drawImage(offscreen, ox, oy);

        // Border per slice
        ctx.strokeStyle = band === selectedBand
          ? (BAND_COLORS[band] ?? '#fff')
          : 'rgba(255,255,255,0.15)';
        ctx.lineWidth = band === selectedBand ? 1.5 : 0.5;
        ctx.strokeRect(ox + 0.5, oy + 0.5, sliceW - 1, sliceH - 1);

        // Band label
        ctx.font = '9px monospace';
        ctx.fillStyle = BAND_COLORS[band] ?? '#888';
        ctx.fillText(band.toUpperCase(), ox + 4, oy + sliceH - 4);
      }
    })();

    return () => { cancelled = true; };
  }, [frames, selectedBand]);

  const handleClick = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || frames.length === 0) return;
    const rect = canvas.getBoundingClientRect();
    const cx = (e.clientX - rect.left) * (canvas.width  / rect.width);
    // cy used to determine which slice was clicked based on isometric Y offset
    const cy = (e.clientY - rect.top)  * (canvas.height / rect.height);
    const n = frames.length;
    const sliceH = Math.round(
      (canvas.height - (n - 1) * SLICE_DY) / (1 + SLICE_H_RATIO)
    );

    // Find which slice contains the click (back→front, last drawn on top)
    for (let s = 0; s < n; s++) {
      const ox = s * SLICE_DX;
      const oy = (n - 1 - s) * SLICE_DY;
      const actualSliceH = Math.round(frames[0] ? canvas.height * SLICE_H_RATIO + (n - 1) * SLICE_DY : sliceH);
      const sliceCanvas_h = actualSliceH - (n - 1) * SLICE_DY;
      if (cx >= ox && cx <= ox + (canvas.width - (n - 1) * SLICE_DX) &&
          cy >= oy && cy <= oy + sliceCanvas_h) {
        onSelectBand(frames[s].band);
        return;
      }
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
    <canvas
      ref={canvasRef}
      className="w-full cursor-pointer rounded"
      onClick={handleClick}
      title="Click a slice to select band"
      style={{ imageRendering: 'pixelated' }}
    />
  );
};

// ── Spectral chart (per-pixel bar chart) ───────────────────────────────────

interface SpectralChartProps {
  pixel: { x: number; y: number; bands: Record<string, number> } | null;
}

const SpectralChart: React.FC<SpectralChartProps> = ({ pixel }) => {
  if (!pixel) {
    return (
      <div className="flex flex-col items-center gap-1.5 py-2">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-msi-muted/30">
          <polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>
        </svg>
        <span className="text-[8px] font-mono text-msi-muted/40 text-center">
          Click composite to inspect pixel
        </span>
      </div>
    );
  }

  const allBands = [...BAND_ORDER, ...Object.keys(pixel.bands).filter((b) => !BAND_ORDER.includes(b))];
  const present  = allBands.filter((b) => b in pixel.bands);
  const maxVal   = Math.max(...present.map((b) => pixel.bands[b]), 1);

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between mb-0.5">
        <span className="text-[9px] font-mono text-msi-muted uppercase tracking-wider">Spectral Profile</span>
        <span className="text-[8px] font-mono text-msi-muted">({pixel.x}, {pixel.y})</span>
      </div>
      {present.map((band) => {
        const val = pixel.bands[band];
        const pct = Math.round((val / maxVal) * 100);
        const color = BAND_COLORS[band] ?? '#888';
        return (
          <div key={band} className="flex items-center gap-1.5">
            <span className="text-[8px] font-mono text-msi-muted w-8 uppercase leading-none">{band}</span>
            <div className="flex-1 h-2.5 bg-msi-border rounded-sm overflow-hidden">
              <div
                className="h-full rounded-sm transition-all duration-150"
                style={{ width: `${pct}%`, backgroundColor: color }}
              />
            </div>
            <span className="text-[8px] font-mono text-msi-text w-6 text-right leading-none">{val}</span>
          </div>
        );
      })}
    </div>
  );
};

// ── Main AnalysisPage ──────────────────────────────────────────────────────

const AnalysisPage: React.FC = () => {
  const { capturedFrames, clearFrames } = useCameraStore();
  const [selectedBand, setSelectedBand] = useState<string | null>(null);
  const [inspectedPixel, setInspectedPixel] = useState<{
    x: number; y: number; bands: Record<string, number>;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveResult, setSaveResult] = useState<string | null>(null);

  const orderedFrames = BAND_ORDER
    .map((b) => capturedFrames.find((f) => f.band === b))
    .filter(Boolean) as CapturedFrameDTO[];
  const extraFrames = capturedFrames.filter((f) => !BAND_ORDER.includes(f.band));
  const allFrames = [...orderedFrames, ...extraFrames];

  const selectedFrame = allFrames.find((f) => f.band === selectedBand) ?? allFrames[0] ?? null;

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
                <button
                  key={b}
                  onClick={() => captured && setSelectedBand(b)}
                  className="flex flex-col items-center gap-0.5"
                >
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
            <button
              onClick={handleSaveSession}
              disabled={saving || allFrames.length === 0}
              className="px-3 py-1 text-[9px] font-mono uppercase tracking-wider border border-msi-accent text-msi-accent hover:bg-msi-accent hover:text-white transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {saving ? 'Saving…' : 'Export'}
            </button>
            <button
              onClick={() => { lumCache.clear(); clearFrames(); setInspectedPixel(null); setSaveResult(null); setSelectedBand(null); }}
              disabled={allFrames.length === 0}
              className="px-3 py-1 text-[9px] font-mono uppercase tracking-wider border border-msi-border text-msi-muted hover:border-msi-red hover:text-msi-red transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Clear
            </button>
          </div>
          {saveResult && (
            <span className="text-[8px] font-mono text-msi-green max-w-[200px] truncate" title={saveResult}>{saveResult}</span>
          )}
        </div>
      </div>

      {/* ── Body ───────────────────────────────────────────────── */}
      <div className="flex flex-1 overflow-hidden gap-px bg-msi-border">

        {/* Left — band strip + single band viewer */}
        <div className="w-48 flex-shrink-0 bg-msi-bg overflow-y-auto flex flex-col">

          {/* Band thumbnails */}
          <div className="p-3 flex flex-col gap-2 border-b border-msi-border">
            <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Bands</span>
            {allFrames.length === 0 ? (
              <span className="text-[8px] font-mono text-msi-muted/40 leading-relaxed">
                No frames. Run capture pipeline first.
              </span>
            ) : (
              allFrames.map((frame) => {
                const color = BAND_COLORS[frame.band] ?? '#888';
                return (
                  <button
                    key={frame.band}
                    onClick={() => setSelectedBand(frame.band)}
                    className={`flex items-center gap-2 p-1.5 rounded border transition-colors text-left ${
                      selectedBand === frame.band
                        ? 'border-msi-accent bg-msi-accent/10'
                        : 'border-msi-border bg-msi-surface hover:border-msi-text'
                    }`}
                  >
                    <div className="relative w-12 h-8 flex-shrink-0 rounded-sm overflow-hidden bg-black">
                      <img src={frame.dataUrl} alt={frame.band} className="w-full h-full object-cover grayscale" />
                      <span className="absolute top-0.5 left-0.5 w-1.5 h-1.5 rounded-full" style={{ backgroundColor: color }} />
                    </div>
                    <div className="flex flex-col min-w-0">
                      <span className="text-[9px] font-mono text-msi-text uppercase">{frame.band}</span>
                      <span className="text-[8px] font-mono text-msi-muted">{frame.wavelengthNm || '--'} nm</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Selected band detail view */}
          {selectedFrame && (
            <div className="p-3 flex flex-col gap-1.5">
              <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Band View</span>
              <div className="relative w-full rounded overflow-hidden bg-black" style={{ paddingBottom: '75%' }}>
                <img
                  src={selectedFrame.dataUrl}
                  alt={selectedFrame.band}
                  className="absolute inset-0 w-full h-full object-contain grayscale"
                />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[9px] font-mono text-msi-text uppercase">{selectedFrame.band}</span>
                <span className="text-[8px] font-mono text-msi-muted">{selectedFrame.wavelengthNm} nm</span>
              </div>
              <span className="text-[8px] font-mono text-msi-muted">{selectedFrame.width}×{selectedFrame.height}px</span>
            </div>
          )}
        </div>

        {/* Center — free compositor */}
        <div className="flex-1 bg-msi-bg overflow-hidden p-3 flex flex-col gap-0">
          <span className="block text-[9px] font-mono text-msi-muted uppercase tracking-widest mb-2">
            Free Compositor
          </span>
          <div className="flex-1 min-h-0">
            <FreeCompositor
              frames={allFrames}
              onPixelInspect={(x, y, bands) => setInspectedPixel({ x, y, bands })}
            />
          </div>
        </div>

        {/* Right — spectral cube + pixel inspector */}
        <div className="w-60 flex-shrink-0 bg-msi-bg overflow-y-auto flex flex-col">

          {/* Spectral cube */}
          <div className="p-3 border-b border-msi-border flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Spectral Cube</span>
              <span className="text-[8px] font-mono text-msi-muted/50">{allFrames.length} slices</span>
            </div>
            <SpectralCube
              frames={allFrames}
              selectedBand={selectedBand}
              onSelectBand={setSelectedBand}
            />
            <span className="text-[8px] font-mono text-msi-muted/40 text-center">
              Click a slice to select band
            </span>
          </div>

          {/* Pixel inspector */}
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
