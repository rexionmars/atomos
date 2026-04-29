import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useCameraStore } from '../../stores/camera.store';
import type { CapturedFrameDTO } from '../../../shared/types/camera.types';
import {
  BAND_NM, BAND_COLORS, BAND_ORDER,
  BandData, IndexDef, INDICES,
  getLum, lumCache,
  renderIndexMap,
  classifyMaterial,
  computeStats, SceneStats,
  roiMeanSpectrum,
} from '../../utils/spectral';
import { useROI } from '../../hooks/use_roi';
import ROIFloatingPanel from '../organisms/roi_floating_panel';

// ── Color scale legend ───────────────────────────────────────────────────────

function hexToRgb(hex: string): [number, number, number] {
  const v = parseInt(hex.replace('#', ''), 16);
  return [(v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];
}
function lerp3(lo: [number,number,number], hi: [number,number,number], t: number): [number,number,number] {
  return [Math.round(lo[0]+(hi[0]-lo[0])*t), Math.round(lo[1]+(hi[1]-lo[1])*t), Math.round(lo[2]+(hi[2]-lo[2])*t)];
}

const ColorScaleLegend: React.FC<{ idx: IndexDef }> = ({ idx }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    canvas.width = 160; canvas.height = 8;
    const ctx = canvas.getContext('2d')!;
    const cLo = hexToRgb(idx.colorLow);
    const cHi = hexToRgb(idx.colorHigh);
    for (let x = 0; x < 160; x++) {
      const [r, g, b] = lerp3(cLo, cHi, x / 159);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(x, 0, 1, 8);
    }
  }, [idx]);
  return (
    <div className="flex items-center gap-1.5">
      <span className="text-[8px] font-mono text-msi-muted">{idx.range[0]}</span>
      <canvas ref={ref} className="flex-1 rounded-sm" style={{ height: '6px' }} />
      <span className="text-[8px] font-mono text-msi-muted">{idx.range[1]}</span>
    </div>
  );
};

// ── Pixel profile ────────────────────────────────────────────────────────────

interface PixelProfile {
  x: number;
  y: number;
  bands: Record<string, number>; // normalised 0-1
}

// ── IndexMapPanel ────────────────────────────────────────────────────────────

interface IndexMapPanelProps {
  bandData:        BandData | null;
  imgW:            number;
  imgH:            number;
  activeIdx:       IndexDef;
  onPixelClick:    (profile: PixelProfile) => void;
  onCanvasReady:   (c: HTMLCanvasElement) => void;
  // ROI wiring
  roiHandlers: {
    onMouseDown: (e: React.MouseEvent) => void;
  };
  containerRef:  React.RefObject<HTMLDivElement>;
  roiOverlayRef: React.RefObject<HTMLCanvasElement>;
}

const IndexMapPanel: React.FC<IndexMapPanelProps> = ({
  bandData, imgW, imgH, activeIdx, onPixelClick, onCanvasReady,
  roiHandlers, containerRef, roiOverlayRef,
}) => {
  const canvasRef   = useRef<HTMLCanvasElement>(null);
  const [computing, setComputing] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !bandData || imgW === 0) return;
    if (!activeIdx.requires.every((b) => bandData.has(b))) return;

    setComputing(true);
    const n = imgW * imgH;
    const data = activeIdx.compute(bandData, n);
    const imgData = renderIndexMap(data, imgW, imgH, activeIdx);
    canvas.width  = imgW;
    canvas.height = imgH;
    canvas.getContext('2d')!.putImageData(imgData, 0, 0);
    onCanvasReady(canvas);
    setComputing(false);
  }, [bandData, imgW, imgH, activeIdx, onCanvasReady]);

  const handleClick = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || !bandData) return;
    const rect = canvas.getBoundingClientRect();
    const px = Math.round((e.clientX - rect.left) * (canvas.width  / rect.width));
    const py = Math.round((e.clientY - rect.top)  * (canvas.height / rect.height));
    const profile: Record<string, number> = {};
    for (const [band, lum] of bandData) profile[band] = lum[py * canvas.width + px] / 255;
    onPixelClick({ x: px, y: py, bands: profile });
  }, [bandData, onPixelClick]);

  const hasBands = activeIdx.requires.every((b) => bandData?.has(b) ?? false);

  return (
    <div
      ref={containerRef}
      className="relative flex-1 bg-black rounded overflow-hidden flex items-center justify-center min-h-0"
      onMouseDown={roiHandlers.onMouseDown}
      style={{ cursor: 'crosshair' }}
    >
      {!hasBands ? (
        <div className="flex flex-col items-center gap-2 p-4">
          <span className="text-[9px] font-mono text-msi-muted text-center">
            Missing bands: {activeIdx.requires.filter((b) => !bandData?.has(b)).join(', ')}
          </span>
        </div>
      ) : (
        <>
          <canvas
            ref={canvasRef}
            className="max-w-full max-h-full object-contain"
            onClick={handleClick}
            title="Click to inspect pixel · Drag to draw ROI"
          />
          {computing && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/60" style={{ zIndex: 5 }}>
              <span className="text-[9px] font-mono text-msi-muted animate-pulse">Computing…</span>
            </div>
          )}
        </>
      )}
      {/* ROI overlay */}
      <canvas
        ref={roiOverlayRef}
        className="absolute inset-0 w-full h-full pointer-events-none"
        style={{ zIndex: 10 }}
      />
    </div>
  );
};

// ── Spectral signature chart ─────────────────────────────────────────────────

const SigChart: React.FC<{ pixel: PixelProfile | null; mean: Record<string, number> | null }> = ({ pixel, mean }) => {
  const profile = pixel?.bands ?? mean;
  const label   = pixel ? `Pixel (${pixel.x}, ${pixel.y})` : 'Scene Mean';
  if (!profile || Object.keys(profile).length === 0) {
    return (
      <div className="flex flex-col items-center gap-1.5 py-3">
        <span className="text-[8px] font-mono text-msi-muted/40 text-center">Click the index map to inspect a pixel</span>
      </div>
    );
  }
  const present = BAND_ORDER.filter((b) => b in profile);
  const maxVal  = Math.max(...present.map((b) => profile[b]), 0.001);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between mb-0.5">
        <span className="text-[9px] font-mono text-msi-muted uppercase tracking-wider">Spectral Signature</span>
        <span className="text-[8px] font-mono text-msi-muted/60">{label}</span>
      </div>
      {present.map((band) => {
        const val = profile[band];
        const pct = Math.round((val / maxVal) * 100);
        return (
          <div key={band} className="flex items-center gap-1.5">
            <span className="text-[8px] font-mono text-msi-muted w-7 uppercase leading-none">{band}</span>
            <span className="text-[7px] font-mono text-msi-muted/50 w-8 leading-none">{BAND_NM[band] ?? '--'}nm</span>
            <div className="flex-1 h-2.5 bg-msi-border rounded-sm overflow-hidden">
              <div className="h-full rounded-sm transition-all duration-150"
                style={{ width: `${pct}%`, backgroundColor: BAND_COLORS[band] ?? '#888' }} />
            </div>
            <span className="text-[8px] font-mono text-msi-text w-8 text-right leading-none">
              {(val * 100).toFixed(1)}%
            </span>
          </div>
        );
      })}
    </div>
  );
};

// ── Material classifier panel ────────────────────────────────────────────────

const ClassifyPanel: React.FC<{ pixel: PixelProfile | null; mean: Record<string, number> | null }> = ({ pixel, mean }) => {
  const profile = pixel?.bands ?? mean;
  if (!profile || Object.keys(profile).length === 0) return null;
  const results = classifyMaterial(profile).slice(0, 6);
  const top = results[0];
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <span className="text-[9px] font-mono text-msi-muted uppercase tracking-wider">Material Match</span>
        <span className="text-[8px] font-mono text-msi-muted/60">{pixel ? `(${pixel.x}, ${pixel.y})` : 'scene mean'}</span>
      </div>
      <div className="px-2 py-1.5 bg-msi-accent/10 border border-msi-accent/30 rounded flex flex-col gap-0.5">
        <span className="text-[9px] font-mono text-msi-accent font-semibold">{top.material.name}</span>
        <span className="text-[8px] font-mono text-msi-muted leading-relaxed">{top.material.desc}</span>
        <span className="text-[8px] font-mono text-msi-muted/60">similarity: {(top.score * 100).toFixed(1)}%</span>
      </div>
      {results.slice(1).map((r) => (
        <div key={r.material.name} className="flex items-center gap-2">
          <div className="w-12 h-1.5 bg-msi-border rounded-sm overflow-hidden">
            <div className="h-full bg-msi-muted/50 rounded-sm" style={{ width: `${r.score * 100}%` }} />
          </div>
          <span className="text-[8px] font-mono text-msi-muted flex-1">{r.material.name}</span>
          <span className="text-[8px] font-mono text-msi-muted/60">{(r.score * 100).toFixed(0)}%</span>
        </div>
      ))}
    </div>
  );
};

// ── Main ChemicalAnalysisPage ────────────────────────────────────────────────

const ChemicalAnalysisPage: React.FC = () => {
  const { capturedFrames } = useCameraStore();

  const orderedFrames = BAND_ORDER
    .map((b) => capturedFrames.find((f) => f.band === b))
    .filter(Boolean) as CapturedFrameDTO[];
  const extraFrames = capturedFrames.filter((f) => !BAND_ORDER.includes(f.band));
  const allFrames   = [...orderedFrames, ...extraFrames];

  const [bandData,    setBandData]    = useState<BandData | null>(null);
  const [imgW,        setImgW]        = useState(0);
  const [imgH,        setImgH]        = useState(0);
  const [meanSpec,    setMeanSpec]    = useState<Record<string, number> | null>(null);
  const [sceneStats,  setSceneStats]  = useState<SceneStats[]>([]);
  const [inspectedPx, setInspectedPx] = useState<PixelProfile | null>(null);
  const [activeIdxKey,setActiveIdxKey]= useState<string>(INDICES[0].key);
  const [indexCanvas, setIndexCanvas] = useState<HTMLCanvasElement | null>(null);
  const [containerSz, setContainerSz] = useState({ w: 0, h: 0 });

  const indexMapContainerRef = useRef<HTMLDivElement>(null);
  const roiOverlayRef        = useRef<HTMLCanvasElement>(null);

  // Pre-compute luminance data
  useEffect(() => {
    if (allFrames.length === 0) { setBandData(null); return; }
    let cancelled = false;
    (async () => {
      const map: BandData = new Map();
      let W = 0, H = 0;
      for (const f of allFrames) {
        const lum = await getLum(f.dataUrl);
        if (!W) {
          const img = new Image();
          await new Promise<void>((res) => { img.onload = () => res(); img.src = f.dataUrl; });
          W = img.naturalWidth; H = img.naturalHeight;
        }
        map.set(f.band, lum);
      }
      if (cancelled) return;
      const meanSpectrum: Record<string, number> = {};
      const stats: SceneStats[] = [];
      for (const [band, lum] of map) {
        const s = computeStats(lum);
        meanSpectrum[band] = s.mean / 255;
        stats.push({ band, ...s });
      }
      setBandData(map);
      setImgW(W); setImgH(H);
      setMeanSpec(meanSpectrum);
      setSceneStats(stats);
    })();
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capturedFrames]);

  const availableIndices = INDICES.filter((idx) =>
    idx.requires.every((b) => bandData?.has(b) ?? false),
  );

  // Auto-select first available index
  useEffect(() => {
    if (availableIndices.length > 0 && !availableIndices.find((i) => i.key === activeIdxKey)) {
      setActiveIdxKey(availableIndices[0].key);
    }
  }, [availableIndices, activeIdxKey]);

  const activeIdx = INDICES.find((i) => i.key === activeIdxKey) ?? INDICES[0];

  // Track index map container size for floating panel
  useEffect(() => {
    const el = indexMapContainerRef.current;
    if (!el) return;
    const obs = new ResizeObserver(([entry]) =>
      setContainerSz({ w: entry.contentRect.width, h: entry.contentRect.height }));
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // ROI hook — overlay drawn directly via RAF inside the hook, no useEffect needed
  const { roi, displayRoi, dragRect, handlers: roiHandlers, clearROI } = useROI(
    indexMapContainerRef,
    imgW,
    imgH,
    {
      onSingleClick: (x, y) => {
        if (!bandData || imgW === 0) return;
        const profile: Record<string, number> = {};
        for (const [band, lum] of bandData) profile[band] = lum[y * imgW + x] / 255;
        setInspectedPx({ x, y, bands: profile });
      },
    },
    roiOverlayRef,
  );

  const handleCanvasReady = useCallback((c: HTMLCanvasElement) => setIndexCanvas(c), []);

  // Compute mean spectrum for ROI (overrides scene mean when ROI active)
  const roiMean = roi && bandData && imgW > 0
    ? roiMeanSpectrum(bandData, roi, imgW)
    : null;

  return (
    <div className="flex flex-col h-full overflow-hidden bg-msi-bg">

      {/* ── Top strip ────────────────────────────────────────── */}
      <div className="flex-shrink-0 flex gap-px border-b border-msi-border bg-msi-border">

        <div className="bg-msi-bg px-4 py-2.5 flex flex-col gap-1 min-w-[120px]">
          <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Session</span>
          <div className="flex gap-4 items-end">
            <div className="flex flex-col">
              <span className="text-xl font-mono text-msi-accent leading-none">{allFrames.length}</span>
              <span className="text-[9px] font-mono text-msi-muted">frames</span>
            </div>
            <div className="flex flex-col">
              <span className="text-sm font-mono text-msi-text leading-none">{imgW || '--'}×{imgH || '--'}</span>
              <span className="text-[9px] font-mono text-msi-muted">resolution</span>
            </div>
          </div>
        </div>

        <div className="flex-1 bg-msi-bg px-4 py-2.5 flex flex-col gap-1.5">
          <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Bands Available</span>
          <div className="flex gap-3 flex-wrap">
            {BAND_ORDER.map((b) => {
              const captured = bandData?.has(b) ?? false;
              return (
                <div key={b} className="flex flex-col items-center gap-0.5">
                  <span className={`w-2.5 h-2.5 rounded-full transition-opacity ${captured ? 'opacity-100' : 'opacity-15'}`}
                    style={{ backgroundColor: BAND_COLORS[b] }} />
                  <span className={`text-[7px] font-mono uppercase ${captured ? 'text-msi-text' : 'text-msi-muted'}`}>{b}</span>
                  <span className="text-[7px] font-mono text-msi-muted/50">{BAND_NM[b]}nm</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex-1 bg-msi-bg px-4 py-2.5 flex flex-col gap-1">
          <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Active Index</span>
          <span className="text-sm font-mono text-msi-accent leading-tight">{activeIdx.abbr}</span>
          <span className="text-[8px] font-mono text-msi-muted leading-relaxed max-w-xs truncate">{activeIdx.name}</span>
        </div>

        <div className="bg-msi-bg px-4 py-2.5 flex flex-col gap-1 min-w-[100px]">
          <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Indices</span>
          <span className="text-xl font-mono text-msi-text leading-none">{availableIndices.length}</span>
          <span className="text-[9px] font-mono text-msi-muted">available / {INDICES.length} total</span>
        </div>
      </div>

      {/* ── Body ─────────────────────────────────────────────── */}
      <div className="flex flex-1 overflow-hidden gap-px bg-msi-border">

        {/* Left — index selector */}
        <div className="w-48 flex-shrink-0 bg-msi-bg overflow-y-auto flex flex-col">
          <div className="p-3 flex flex-col gap-1.5">
            <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest mb-1">Spectral Indices</span>
            {allFrames.length === 0 && (
              <span className="text-[8px] font-mono text-msi-muted/40 leading-relaxed">No frames. Run capture pipeline first.</span>
            )}
            {INDICES.map((idx) => {
              const available = idx.requires.every((b) => bandData?.has(b) ?? false);
              return (
                <button key={idx.key} disabled={!available}
                  onClick={() => { setActiveIdxKey(idx.key); setInspectedPx(null); clearROI(); }}
                  className={`flex flex-col gap-0.5 p-2 rounded border text-left transition-colors ${
                    activeIdxKey === idx.key
                      ? 'border-msi-accent bg-msi-accent/10'
                      : available
                        ? 'border-msi-border bg-msi-surface hover:border-msi-text'
                        : 'border-msi-border/40 bg-msi-surface/40 opacity-40 cursor-not-allowed'
                  }`}>
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[9px] font-mono font-semibold text-msi-accent uppercase">{idx.abbr}</span>
                    {!available && (
                      <span className="text-[7px] font-mono text-msi-muted/50">
                        needs {idx.requires.filter((b) => !bandData?.has(b)).join('+')}
                      </span>
                    )}
                  </div>
                  <span className="text-[8px] font-mono text-msi-muted leading-tight">{idx.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Center — index map + floating panel */}
        <div
          ref={indexMapContainerRef}
          className="flex-1 bg-msi-bg overflow-hidden p-3 flex flex-col gap-2 relative"
        >
          {/* Index description + ROI badge */}
          <div className="flex-shrink-0 flex flex-col gap-1">
            <div className="flex items-center justify-between">
              <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">
                {activeIdx.abbr} — {activeIdx.name}
              </span>
              {roi && (
                <div className="flex items-center gap-1.5">
                  <span className="text-[8px] font-mono text-msi-accent/70">ROI {roi.w}×{roi.h}px</span>
                  <button onClick={clearROI} className="text-[9px] font-mono text-msi-muted hover:text-msi-red transition-colors" title="Clear ROI">×</button>
                </div>
              )}
            </div>
            <span className="text-[8px] font-mono text-msi-muted/70 leading-relaxed">{activeIdx.desc}</span>
            <ColorScaleLegend idx={activeIdx} />
          </div>

          <IndexMapPanel
            bandData={bandData}
            imgW={imgW}
            imgH={imgH}
            activeIdx={activeIdx}
            onPixelClick={setInspectedPx}
            onCanvasReady={handleCanvasReady}
            roiHandlers={roiHandlers}
            containerRef={indexMapContainerRef}
            roiOverlayRef={roiOverlayRef}
          />

          {/* ROI floating panel */}
          {roi && displayRoi && containerSz.w > 0 && (
            <ROIFloatingPanel
              roi={roi}
              displayRoi={displayRoi}
              containerWidth={containerSz.w}
              containerHeight={containerSz.h}
              sourceCanvas={indexCanvas}
              bandData={bandData}
              imageW={imgW}
              imageH={imgH}
              availableIndices={availableIndices}
              onClose={clearROI}
            />
          )}
        </div>

        {/* Right — spectral signature + classifier + stats */}
        <div className="w-64 flex-shrink-0 bg-msi-bg overflow-y-auto flex flex-col divide-y divide-msi-border">

          <div className="p-3">
            <SigChart pixel={inspectedPx} mean={roiMean ?? meanSpec} />
          </div>

          <div className="p-3">
            <ClassifyPanel pixel={inspectedPx} mean={roiMean ?? meanSpec} />
          </div>

          {sceneStats.length > 0 && (
            <div className="p-3 flex flex-col gap-2">
              <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Scene Statistics</span>
              <div className="grid grid-cols-4 gap-x-1 gap-y-0.5 mb-1">
                <span className="text-[7px] font-mono text-msi-muted/50 uppercase">Band</span>
                <span className="text-[7px] font-mono text-msi-muted/50 uppercase text-right">Mean</span>
                <span className="text-[7px] font-mono text-msi-muted/50 uppercase text-right">σ</span>
                <span className="text-[7px] font-mono text-msi-muted/50 uppercase text-right">Range</span>
              </div>
              {sceneStats.map((s) => (
                <div key={s.band} className="grid grid-cols-4 gap-x-1 items-center">
                  <div className="flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ backgroundColor: BAND_COLORS[s.band] ?? '#888' }} />
                    <span className="text-[8px] font-mono text-msi-text uppercase">{s.band}</span>
                  </div>
                  <span className="text-[8px] font-mono text-msi-muted text-right">{s.mean.toFixed(0)}</span>
                  <span className="text-[8px] font-mono text-msi-muted text-right">±{s.stddev.toFixed(0)}</span>
                  <span className="text-[8px] font-mono text-msi-muted text-right">{s.min.toFixed(0)}–{s.max.toFixed(0)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ChemicalAnalysisPage;
