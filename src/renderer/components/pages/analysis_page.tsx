import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useCameraStore } from '../../stores/camera.store';
import type { CapturedFrameDTO } from '../../../shared/types/camera.types';

// ── Helpers ────────────────────────────────────────────────────────────────

const BAND_COLORS: Record<string, string> = {
  UV:    '#8b5cf6',
  Blue:  '#3b82f6',
  Green: '#22c55e',
  Red:   '#ef4444',
  IR:    '#f97316',
};

const BAND_ORDER = ['UV', 'Blue', 'Green', 'Red', 'IR'];

/** Load a data-URL into a HTMLImageElement, resolving when loaded. */
function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.src = dataUrl;
  });
}

/** Extract the red channel (0-255) of every pixel from a loaded image. */
function extractChannel(img: HTMLImageElement): Uint8ClampedArray {
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  // Return a Float32 luminance array (average of R/G/B)
  const lum = new Uint8ClampedArray(img.naturalWidth * img.naturalHeight);
  for (let i = 0; i < lum.length; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    lum[i] = Math.round((r + g + b) / 3);
  }
  return lum;
}

// ── Sub-components ─────────────────────────────────────────────────────────

interface BandThumbProps {
  frame: CapturedFrameDTO;
  isSelected: boolean;
  onClick: () => void;
}

const BandThumb: React.FC<BandThumbProps> = ({ frame, isSelected, onClick }) => {
  const color = BAND_COLORS[frame.band] ?? '#888';
  return (
    <button
      onClick={onClick}
      className={`flex flex-col gap-1.5 p-2 rounded border transition-colors text-left ${
        isSelected
          ? 'border-msi-accent bg-msi-accent/10'
          : 'border-msi-border bg-msi-surface hover:border-msi-text'
      }`}
    >
      <div className="relative w-full" style={{ paddingBottom: '56.25%' }}>
        <img
          src={frame.dataUrl}
          alt={frame.band}
          className="absolute inset-0 w-full h-full object-cover rounded-sm grayscale"
        />
        <span
          className="absolute top-1 left-1 w-2 h-2 rounded-full"
          style={{ backgroundColor: color }}
        />
      </div>
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-mono text-msi-text uppercase">{frame.band}</span>
        <span className="text-[9px] font-mono text-msi-muted">{frame.wavelengthNm || '--'} nm</span>
      </div>
    </button>
  );
};

// ── False-color composite compositor ──────────────────────────────────────

type ChannelMap = { r: string | null; g: string | null; b: string | null };

const PRESETS: { label: string; map: ChannelMap }[] = [
  { label: 'RGB',        map: { r: 'Red',   g: 'Green', b: 'Blue' } },
  { label: 'NIR-R-G',   map: { r: 'IR',    g: 'Red',   b: 'Green' } },
  { label: 'UV-G-IR',   map: { r: 'UV',    g: 'Green', b: 'IR' } },
  { label: 'NDVI-like', map: { r: 'IR',    g: 'Red',   b: 'Blue' } },
];

interface CompositorProps {
  frames: CapturedFrameDTO[];
  onPixelInspect: (x: number, y: number, bands: Record<string, number>) => void;
}

const Compositor: React.FC<CompositorProps> = ({ frames, onPixelInspect }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [channelMap, setChannelMap] = useState<ChannelMap>({ r: 'Red', g: 'Green', b: 'Blue' });
  const [rendering, setRendering] = useState(false);
  const [presetIdx, setPresetIdx] = useState(0);

  // Render composite whenever channel map or frames change
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || frames.length === 0) return;

    let cancelled = false;
    setRendering(true);

    (async () => {
      const needed = [channelMap.r, channelMap.g, channelMap.b].filter(Boolean) as string[];
      const loaded: Record<string, Uint8ClampedArray> = {};
      let W = 0, H = 0;

      for (const band of needed) {
        const frame = frames.find((f) => f.band === band);
        if (!frame) continue;
        const img = await loadImage(frame.dataUrl);
        W = img.naturalWidth;
        H = img.naturalHeight;
        loaded[band] = extractChannel(img);
      }

      if (cancelled || W === 0 || H === 0) return;

      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d')!;
      const imgData = ctx.createImageData(W, H);

      for (let i = 0; i < W * H; i++) {
        imgData.data[i * 4]     = channelMap.r && loaded[channelMap.r] ? loaded[channelMap.r][i] : 0;
        imgData.data[i * 4 + 1] = channelMap.g && loaded[channelMap.g] ? loaded[channelMap.g][i] : 0;
        imgData.data[i * 4 + 2] = channelMap.b && loaded[channelMap.b] ? loaded[channelMap.b][i] : 0;
        imgData.data[i * 4 + 3] = 255;
      }

      ctx.putImageData(imgData, 0, 0);
      setRendering(false);
    })();

    return () => { cancelled = true; };
  }, [channelMap, frames]);

  const handlePreset = (idx: number) => {
    setPresetIdx(idx);
    setChannelMap(PRESETS[idx].map);
  };

  const handleCanvasClick = useCallback(async (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const px = Math.round((e.clientX - rect.left) * scaleX);
    const py = Math.round((e.clientY - rect.top) * scaleY);

    const bandValues: Record<string, number> = {};
    for (const frame of frames) {
      const img = await loadImage(frame.dataUrl);
      const lum = extractChannel(img);
      const idx = py * img.naturalWidth + px;
      bandValues[frame.band] = lum[idx] ?? 0;
    }

    onPixelInspect(px, py, bandValues);
  }, [frames, onPixelInspect]);

  const availableBands = ['—', ...frames.map((f) => f.band)];

  return (
    <div className="flex flex-col gap-3 h-full">
      {/* Controls */}
      <div className="flex-shrink-0 flex flex-col gap-2">
        {/* Preset buttons */}
        <div className="flex gap-1">
          {PRESETS.map((p, i) => (
            <button
              key={p.label}
              onClick={() => handlePreset(i)}
              className={`flex-1 py-1 text-[9px] font-mono uppercase tracking-wider border transition-colors ${
                presetIdx === i
                  ? 'border-msi-accent text-msi-accent bg-msi-accent/10'
                  : 'border-msi-border text-msi-muted hover:border-msi-text hover:text-msi-text'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {/* Manual channel selectors */}
        <div className="grid grid-cols-3 gap-1">
          {(['r', 'g', 'b'] as const).map((ch) => (
            <div key={ch} className="flex flex-col gap-0.5">
              <span
                className="text-[9px] font-mono uppercase tracking-widest"
                style={{ color: ch === 'r' ? '#ef4444' : ch === 'g' ? '#22c55e' : '#3b82f6' }}
              >
                {ch.toUpperCase()} Channel
              </span>
              <select
                value={channelMap[ch] ?? ''}
                onChange={(e) => setChannelMap((m) => ({ ...m, [ch]: e.target.value || null }))}
                className="bg-msi-panel border border-msi-border text-msi-text text-[10px] px-1.5 py-1 rounded-sm focus:outline-none"
              >
                {availableBands.map((b) => (
                  <option key={b} value={b === '—' ? '' : b}>{b}</option>
                ))}
              </select>
            </div>
          ))}
        </div>
      </div>

      {/* Canvas */}
      <div className="flex-1 relative bg-black rounded overflow-hidden flex items-center justify-center">
        {frames.length === 0 ? (
          <div className="flex flex-col items-center gap-2">
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" className="text-msi-muted/30">
              <rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/>
              <polyline points="21 15 16 10 5 21"/>
            </svg>
            <span className="text-[10px] font-mono text-msi-muted">No frames captured</span>
            <span className="text-[9px] font-mono text-msi-muted/50 text-center max-w-[160px]">
              Run the capture pipeline on the Robot page to acquire multispectral frames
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
              <div className="absolute inset-0 flex items-center justify-center bg-black/50">
                <span className="text-[10px] font-mono text-msi-muted animate-pulse">Rendering…</span>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};

// ── Spectral chart (per-pixel bar chart) ───────────────────────────────────

interface SpectralChartProps {
  pixel: { x: number; y: number; bands: Record<string, number> } | null;
}

const SpectralChart: React.FC<SpectralChartProps> = ({ pixel }) => {
  if (!pixel) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-1.5">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-msi-muted/40">
          <polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>
        </svg>
        <span className="text-[9px] font-mono text-msi-muted/50 text-center">
          Click on the composite to inspect pixel spectrum
        </span>
      </div>
    );
  }

  const maxVal = Math.max(...Object.values(pixel.bands), 1);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <span className="text-[9px] font-mono text-msi-muted uppercase tracking-wider">Spectral Profile</span>
        <span className="text-[9px] font-mono text-msi-muted">({pixel.x}, {pixel.y})</span>
      </div>
      <div className="flex flex-col gap-1.5">
        {BAND_ORDER.filter((b) => b in pixel.bands).map((band) => {
          const val = pixel.bands[band];
          const pct = Math.round((val / maxVal) * 100);
          const color = BAND_COLORS[band] ?? '#888';
          return (
            <div key={band} className="flex items-center gap-2">
              <span className="text-[9px] font-mono text-msi-muted w-8 uppercase">{band}</span>
              <div className="flex-1 h-3 bg-msi-border rounded-sm overflow-hidden">
                <div
                  className="h-full rounded-sm transition-all duration-200"
                  style={{ width: `${pct}%`, backgroundColor: color }}
                />
              </div>
              <span className="text-[9px] font-mono text-msi-text w-7 text-right">{val}</span>
            </div>
          );
        })}
      </div>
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

  // Sort frames in spectral order
  const orderedFrames = BAND_ORDER
    .map((b) => capturedFrames.find((f) => f.band === b))
    .filter(Boolean) as CapturedFrameDTO[];

  // Unordered manual frames (e.g. "manual" band from single capture)
  const extraFrames = capturedFrames.filter((f) => !BAND_ORDER.includes(f.band));

  const allFrames = [...orderedFrames, ...extraFrames];

  const selectedFrame = allFrames.find((f) => f.band === selectedBand) ?? allFrames[0] ?? null;

  const handleSaveSession = async () => {
    if (allFrames.length === 0) return;
    setSaving(true);
    setSaveResult(null);
    try {
      const sessionId = Date.now().toString(36).toUpperCase();
      const payload = allFrames.map((f) => ({
        band: f.band,
        dataUrl: f.dataUrl,
        wavelengthNm: f.wavelengthNm,
        timestamp: f.timestamp,
      }));
      const result = await window.electronAPI.saveSession(payload, sessionId);
      if (result.ok) {
        setSaveResult(`Saved to ${result.dir}`);
      } else if (!result.cancelled) {
        setSaveResult(result.error ?? 'Save failed');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col h-full overflow-hidden bg-msi-bg">

      {/* Top strip */}
      <div className="flex-shrink-0 flex gap-px border-b border-msi-border bg-msi-border">

        {/* Session stats */}
        <div className="flex-1 bg-msi-bg px-4 py-2.5 flex flex-col gap-1.5">
          <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Session</span>
          <div className="flex gap-4">
            <div className="flex flex-col">
              <span className="text-lg font-mono text-msi-accent leading-none">{allFrames.length}</span>
              <span className="text-[9px] font-mono text-msi-muted">frames</span>
            </div>
            <div className="flex flex-col">
              <span className="text-lg font-mono text-msi-text leading-none">
                {allFrames[0]?.width ?? '--'}×{allFrames[0]?.height ?? '--'}
              </span>
              <span className="text-[9px] font-mono text-msi-muted">resolution</span>
            </div>
            <div className="flex flex-col">
              <span className="text-lg font-mono text-msi-text leading-none">
                {allFrames[0]?.timestamp
                  ? new Date(allFrames[0].timestamp).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })
                  : '--'}
              </span>
              <span className="text-[9px] font-mono text-msi-muted">captured</span>
            </div>
          </div>
        </div>

        {/* Band status */}
        <div className="flex-1 bg-msi-bg px-4 py-2.5 flex flex-col gap-1.5">
          <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Spectral Bands</span>
          <div className="flex gap-2">
            {BAND_ORDER.map((b) => {
              const captured = allFrames.some((f) => f.band === b);
              return (
                <div key={b} className="flex flex-col items-center gap-0.5">
                  <span
                    className={`w-2.5 h-2.5 rounded-full ${captured ? 'opacity-100' : 'opacity-20'}`}
                    style={{ backgroundColor: BAND_COLORS[b] }}
                  />
                  <span className={`text-[8px] font-mono uppercase ${captured ? 'text-msi-text' : 'text-msi-muted'}`}>
                    {b}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Actions */}
        <div className="bg-msi-bg px-4 py-2.5 flex flex-col justify-center gap-1.5">
          <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Actions</span>
          <div className="flex gap-2">
            <button
              onClick={handleSaveSession}
              disabled={saving || allFrames.length === 0}
              className="px-3 py-1 text-[9px] font-mono uppercase tracking-wider border border-msi-accent text-msi-accent hover:bg-msi-accent hover:text-white transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {saving ? 'Saving…' : 'Export Session'}
            </button>
            <button
              onClick={() => { clearFrames(); setInspectedPixel(null); setSaveResult(null); }}
              disabled={allFrames.length === 0}
              className="px-3 py-1 text-[9px] font-mono uppercase tracking-wider border border-msi-border text-msi-muted hover:border-msi-red hover:text-msi-red transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Clear
            </button>
          </div>
          {saveResult && (
            <span className="text-[8px] font-mono text-msi-green max-w-[220px] truncate" title={saveResult}>
              {saveResult}
            </span>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="flex flex-1 overflow-hidden gap-px bg-msi-border">

        {/* Left — band thumbnails */}
        <div className="w-44 flex-shrink-0 bg-msi-bg overflow-y-auto p-3 flex flex-col gap-2">
          <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest mb-1">Bands</span>
          {allFrames.length === 0 ? (
            <span className="text-[9px] font-mono text-msi-muted/50 leading-relaxed">
              No frames yet. Use the Robot page to run the capture pipeline.
            </span>
          ) : (
            allFrames.map((frame) => (
              <BandThumb
                key={frame.band}
                frame={frame}
                isSelected={selectedBand === frame.band}
                onClick={() => setSelectedBand(frame.band)}
              />
            ))
          )}
        </div>

        {/* Center — false-color compositor */}
        <div className="flex-1 bg-msi-bg overflow-hidden p-4">
          <span className="block text-[9px] font-mono text-msi-muted uppercase tracking-widest mb-3">
            False-Color Composite
          </span>
          <div className="h-[calc(100%-28px)]">
            <Compositor
              frames={allFrames}
              onPixelInspect={(x, y, bands) => setInspectedPixel({ x, y, bands })}
            />
          </div>
        </div>

        {/* Right — single band viewer + spectral inspector */}
        <div className="w-56 flex-shrink-0 bg-msi-bg overflow-y-auto p-3 flex flex-col gap-4">

          {/* Single band view */}
          <div className="flex flex-col gap-2">
            <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">
              Band View
            </span>
            {selectedFrame ? (
              <div className="flex flex-col gap-1">
                <div className="relative w-full rounded overflow-hidden bg-black" style={{ paddingBottom: '75%' }}>
                  <img
                    src={selectedFrame.dataUrl}
                    alt={selectedFrame.band}
                    className="absolute inset-0 w-full h-full object-contain grayscale"
                  />
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-mono text-msi-text uppercase">{selectedFrame.band}</span>
                  <span className="text-[9px] font-mono text-msi-muted">{selectedFrame.wavelengthNm} nm</span>
                </div>
                <span className="text-[9px] font-mono text-msi-muted">
                  {selectedFrame.width}×{selectedFrame.height}px
                </span>
              </div>
            ) : (
              <span className="text-[9px] font-mono text-msi-muted/50">
                Select a band from the left panel
              </span>
            )}
          </div>

          {/* Spectral inspector */}
          <div className="flex flex-col gap-2 border-t border-msi-border pt-3">
            <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">
              Pixel Inspector
            </span>
            <SpectralChart pixel={inspectedPixel} />
          </div>
        </div>
      </div>
    </div>
  );
};

export default AnalysisPage;
