import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { useCameraStore } from '../../stores/camera.store';
import type { CapturedFrameDTO } from '../../../shared/types/camera.types';
import {
  BAND_NM, BAND_COLORS, BAND_ORDER, BandData, getLum, computeStats,
} from '../../utils/spectral';
import {
  calibrateBandData, snvNormalize, spectrumToAbsorbance,
  getCalibration, clearCalibration, pca2D,
} from '../../utils/calibration';
import {
  computeSoilIndices, estimateSoilProperties,
  computeMeatIndices, estimateMeatProperties,
  computeGLCM, computePLSScores, detectSampleMode, reflectanceToAbsorbanceVector,
  type SampleMode, type Spectrum,
} from '../../utils/domain_models';
import { useROI } from '../../hooks/use_roi';

// ── Helpers ───────────────────────────────────────────────────────────────────

function clamp(v: number, lo: number, hi: number) { return Math.max(lo, Math.min(hi, v)); }

function hexToRgb(hex: string): [number, number, number] {
  const v = parseInt(hex.replace('#', ''), 16);
  return [(v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];
}

// ── Gauge bar ─────────────────────────────────────────────────────────────────

const Gauge: React.FC<{
  label: string;
  value: number;
  lo: number;
  hi: number;
  unit?: string;
  colorLo?: string;
  colorHi?: string;
  precision?: number;
}> = ({ label, value, lo, hi, unit = '', colorLo = '#374151', colorHi = '#0ea5e9', precision = 2 }) => {
  const pct = clamp(((value - lo) / (hi - lo)) * 100, 0, 100);
  return (
    <div className="flex items-center gap-2">
      <span className="text-[8px] font-mono text-msi-muted w-28 shrink-0 leading-tight">{label}</span>
      <div className="flex-1 h-2 bg-msi-border rounded-sm overflow-hidden">
        <div
          className="h-full rounded-sm transition-all"
          style={{ width: `${pct}%`, background: `linear-gradient(90deg,${colorLo},${colorHi})` }}
        />
      </div>
      <span className="text-[8px] font-mono text-msi-text w-16 text-right shrink-0">
        {value.toFixed(precision)}{unit}
      </span>
    </div>
  );
};

// ── False-color map canvas ────────────────────────────────────────────────────

function renderPropertyMap(
  bandData: BandData,
  imgW: number, imgH: number,
  mode: 'moisture' | 'organic' | 'oxidation' | 'freshness' | 'fat' | 'redness',
): ImageData {
  const n = imgW * imgH;
  const UV   = bandData.get('UV')   ?? new Float32Array(n);
  const Blue = bandData.get('Blue') ?? new Float32Array(n);
  const Green= bandData.get('Green')?? new Float32Array(n);
  const Red  = bandData.get('Red')  ?? new Float32Array(n);
  const IR   = bandData.get('IR')   ?? new Float32Array(n);

  const imgData = new ImageData(imgW, imgH);

  for (let i = 0; i < n; i++) {
    const s: Partial<Spectrum> = {
      UV:    UV[i]   / 255,
      Blue:  Blue[i] / 255,
      Green: Green[i]/ 255,
      Red:   Red[i]  / 255,
      IR:    IR[i]   / 255,
    };

    let value = 0, lo = 0, hi = 1;
    let cLo: [number,number,number] = [20, 20, 30];
    let cHi: [number,number,number] = [0, 200, 255];

    if (mode === 'moisture') {
      const g = s.Green ?? 0, ir = s.IR ?? 0;
      value = (g + ir) > 0 ? (g - ir) / (g + ir) : 0;
      lo = -0.5; hi = 0.5;
      cLo = [180, 120, 40]; cHi = [30, 120, 220];
    } else if (mode === 'organic') {
      const b = s.Blue??0, g = s.Green??0, r = s.Red??0;
      value = 1 - (b + g + r) / 3;
      lo = 0; hi = 1;
      cLo = [210, 180, 120]; cHi = [30, 20, 10];
    } else if (mode === 'oxidation') {
      const r = s.Red??0, b = s.Blue??0.01;
      value = Math.min(6, r / b);
      lo = 0; hi = 4;
      cLo = [20, 180, 20]; cHi = [200, 40, 20];
    } else if (mode === 'freshness') {
      const r = s.Red??0.01, uv = s.UV??0;
      const oi  = Math.min(6, (s.Red??0) / (s.Blue??0.01));
      const uvf = Math.min(5, uv / r);
      value = 100 - oi * 15 - uvf * 10;
      lo = 0; hi = 100;
      cLo = [200, 40, 20]; cHi = [20, 200, 60];
    } else if (mode === 'fat') {
      const ir = s.IR??0, g = s.Green??0;
      value = 1 - Math.abs(ir - g) / (ir + g + 0.001);
      lo = 0.5; hi = 1;
      cLo = [200, 200, 100]; cHi = [255, 240, 200];
    } else if (mode === 'redness') {
      const r = s.Red??0, g2 = s.Green??0, b2 = s.Blue??0;
      value = 100 * (r - g2) / (r + g2 + b2 + 0.001);
      lo = -20; hi = 60;
      cLo = [100, 100, 100]; cHi = [220, 30, 30];
    }

    const t = clamp((value - lo) / (hi - lo), 0, 1);
    imgData.data[i*4]   = Math.round(cLo[0] + (cHi[0] - cLo[0]) * t);
    imgData.data[i*4+1] = Math.round(cLo[1] + (cHi[1] - cLo[1]) * t);
    imgData.data[i*4+2] = Math.round(cLo[2] + (cHi[2] - cLo[2]) * t);
    imgData.data[i*4+3] = 255;
  }
  return imgData;
}

// ── PCA scatter plot ──────────────────────────────────────────────────────────

const PCAScatterPlot: React.FC<{
  bandData: BandData;
  imgW: number; imgH: number;
  bandX: string; bandY: string;
}> = ({ bandData, imgW, imgH, bandX, bandY }) => {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !bandData.has(bandX) || !bandData.has(bandY)) return;
    const S = 160;
    canvas.width = S; canvas.height = S;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#0d0d11';
    ctx.fillRect(0, 0, S, S);

    const X = bandData.get(bandX)!;
    const Y = bandData.get(bandY)!;
    const n = Math.min(X.length, 8000); // subsample for perf
    const step = Math.max(1, Math.floor(X.length / n));

    const [cxr, cxg, cxb] = hexToRgb(BAND_COLORS[bandX] ?? '#888');
    const [cyr, cyg, cyb] = hexToRgb(BAND_COLORS[bandY] ?? '#888');

    // Grid
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth   = 0.5;
    for (let i = 0; i <= 4; i++) {
      const p = (i / 4) * S;
      ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, S); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(S, p); ctx.stroke();
    }

    // Dots
    for (let i = 0; i < X.length; i += step) {
      const px = (X[i] / 255) * (S - 4) + 2;
      const py = S - (Y[i] / 255) * (S - 4) - 2;
      // Color blends between X and Y band colors
      const t  = X[i] / 255;
      const dr = Math.round(cxr * t + cyr * (1 - t));
      const dg = Math.round(cxg * t + cyg * (1 - t));
      const db = Math.round(cxb * t + cyb * (1 - t));
      ctx.fillStyle = `rgba(${dr},${dg},${db},0.4)`;
      ctx.fillRect(px, py, 1.5, 1.5);
    }

    // PCA principal axis
    const sample: [number, number][] = [];
    for (let i = 0; i < X.length; i += step) {
      sample.push([X[i] / 255, Y[i] / 255]);
    }
    const { angle } = pca2D(sample);
    const cx = S / 2, cy = S / 2, len = S * 0.4;
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth   = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(cx - Math.cos(angle) * len, cy - Math.sin(angle) * len);
    ctx.lineTo(cx + Math.cos(angle) * len, cy + Math.sin(angle) * len);
    ctx.stroke();
    ctx.setLineDash([]);

    // Axis labels
    ctx.font = '8px monospace';
    ctx.fillStyle = BAND_COLORS[bandX] ?? '#888';
    ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
    ctx.fillText(bandX.toUpperCase(), S - 2, S - 2);
    ctx.fillStyle = BAND_COLORS[bandY] ?? '#888';
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText(bandY.toUpperCase(), 2, 2);
  }, [bandData, bandX, bandY, imgW, imgH]);

  return <canvas ref={ref} className="rounded" style={{ width: 160, height: 160 }} />;
};

// ── Property heatmap canvas ───────────────────────────────────────────────────

const PropertyMap: React.FC<{
  bandData: BandData | null;
  imgW: number; imgH: number;
  mapMode: string;
}> = ({ bandData, imgW, imgH, mapMode }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const [computing, setComputing] = useState(false);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !bandData || imgW === 0) return;
    let cancelled = false;
    setComputing(true);
    setTimeout(() => {
      if (cancelled) return;
      const imgData = renderPropertyMap(bandData, imgW, imgH, mapMode as any);
      canvas.width  = imgW;
      canvas.height = imgH;
      canvas.getContext('2d')!.putImageData(imgData, 0, 0);
      setComputing(false);
    }, 0);
    return () => { cancelled = true; };
  }, [bandData, imgW, imgH, mapMode]);

  return (
    <div className="relative flex-1 bg-black rounded overflow-hidden flex items-center justify-center min-h-0">
      {computing && (
        <span className="absolute text-[9px] font-mono text-msi-muted animate-pulse z-10">Computing map…</span>
      )}
      {!bandData && (
        <span className="text-[9px] font-mono text-msi-muted/40">No data</span>
      )}
      <canvas ref={ref} className="max-w-full max-h-full object-contain" />
    </div>
  );
};

// ── Calibration panel ─────────────────────────────────────────────────────────

const CalibrationPanel: React.FC<{
  frames: CapturedFrameDTO[];
  onCalibrated: () => void;
}> = ({ frames, onCalibrated }) => {
  const cal = getCalibration();
  const hasDark  = cal.dark  !== null;
  const hasWhite = cal.white !== null;

  const captureRef = async (type: 'dark' | 'white') => {
    if (frames.length === 0) return;
    const map = new Map<string, Float32Array>();
    for (const f of frames) map.set(f.band, await getLum(f.dataUrl));
    if (type === 'dark')  { const { setDarkFrames  } = await import('../../utils/calibration'); setDarkFrames(map); }
    if (type === 'white') { const { setWhiteFrames } = await import('../../utils/calibration'); setWhiteFrames(map); }
    onCalibrated();
  };

  return (
    <div className="flex flex-col gap-2">
      <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Radiometric Calibration</span>
      <div className="text-[8px] font-mono text-msi-muted/60 leading-relaxed">
        Capture dark → capture white reference → apply to measurements.
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <button
            onClick={() => captureRef('dark')}
            disabled={frames.length === 0}
            className="flex-1 px-2 py-1 text-[8px] font-mono uppercase border border-msi-border text-msi-muted hover:border-msi-text hover:text-msi-text transition-colors disabled:opacity-30"
          >
            Set Dark Frame
          </button>
          <span className={`text-[7px] font-mono ${hasDark ? 'text-green-400' : 'text-msi-muted/30'}`}>
            {hasDark ? '✓ set' : '—'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => captureRef('white')}
            disabled={frames.length === 0}
            className="flex-1 px-2 py-1 text-[8px] font-mono uppercase border border-msi-border text-msi-muted hover:border-msi-text hover:text-msi-text transition-colors disabled:opacity-30"
          >
            Set White Reference
          </button>
          <span className={`text-[7px] font-mono ${hasWhite ? 'text-green-400' : 'text-msi-muted/30'}`}>
            {hasWhite ? '✓ set' : '—'}
          </span>
        </div>
        <button
          onClick={() => { clearCalibration(); onCalibrated(); }}
          className="px-2 py-1 text-[8px] font-mono uppercase border border-msi-border/40 text-msi-muted/40 hover:border-red-500/40 hover:text-red-400 transition-colors"
        >
          Clear Calibration
        </button>
      </div>
      {(hasDark || hasWhite) && (
        <div className="text-[7px] font-mono text-msi-muted/50 leading-relaxed pt-1 border-t border-msi-border">
          Active: {[hasDark && 'dark subtraction', hasWhite && 'white normalization + flat-field'].filter(Boolean).join(' + ')}
        </div>
      )}
    </div>
  );
};

// ── Mode selector ─────────────────────────────────────────────────────────────

const MAP_MODES = [
  { key: 'moisture',  label: 'Moisture',      domain: 'soil',  desc: '(G−IR)/(G+IR)' },
  { key: 'organic',   label: 'Organic Matter',domain: 'soil',  desc: '1−Brightness' },
  { key: 'redness',   label: 'Iron Oxide',    domain: 'soil',  desc: 'Red/Blue ratio' },
  { key: 'oxidation', label: 'Oxidation',     domain: 'meat',  desc: 'R/B ratio' },
  { key: 'freshness', label: 'Freshness',     domain: 'meat',  desc: 'OI + UV-F composite' },
  { key: 'fat',       label: 'Fat Proxy',     domain: 'meat',  desc: 'Spectral flatness' },
];

// ── Main page ─────────────────────────────────────────────────────────────────

const AppliedAnalysisPage: React.FC = () => {
  const { capturedFrames } = useCameraStore();

  const orderedFrames = BAND_ORDER
    .map((b) => capturedFrames.find((f) => f.band === b))
    .filter(Boolean) as CapturedFrameDTO[];
  const allFrames = [...orderedFrames, ...capturedFrames.filter((f) => !BAND_ORDER.includes(f.band))];

  const [rawBandData,  setRawBandData]  = useState<BandData | null>(null);
  const [bandData,     setBandData]     = useState<BandData | null>(null);
  const [imgW,         setImgW]         = useState(0);
  const [imgH,         setImgH]         = useState(0);
  const [mapMode,      setMapMode]      = useState('moisture');
  const [sampleMode,   setSampleMode]   = useState<SampleMode>('unknown');
  const [scatterX,     setScatterX]     = useState('Red');
  const [scatterY,     setScatterY]     = useState('IR');
  const [calRev,       setCalRev]       = useState(0); // bump to re-run calibration
  const [roiSpectrum,  setRoiSpectrum]  = useState<Record<string, number> | null>(null);
  const [roiGLCM,      setRoiGLCM]      = useState<ReturnType<typeof computeGLCM> | null>(null);
  const [glcmBand,     setGlcmBand]     = useState('Red');
  const [showAbsorbance, setShowAbsorbance] = useState(false);

  const containerRef   = useRef<HTMLDivElement>(null);
  const overlayRef     = useRef<HTMLCanvasElement>(null);

  // ── Load raw data ──────────────────────────────────────────────────────────
  useEffect(() => {
    if (allFrames.length === 0) { setRawBandData(null); setBandData(null); return; }
    let cancelled = false;
    (async () => {
      const map: BandData = new Map();
      let W = 0, H = 0;
      for (const f of allFrames) {
        const lum = await getLum(f.dataUrl);
        if (!W) {
          const img = new Image();
          await new Promise<void>((r) => { img.onload = () => r(); img.src = f.dataUrl; });
          W = img.naturalWidth; H = img.naturalHeight;
        }
        map.set(f.band, lum);
      }
      if (cancelled) return;
      setRawBandData(map);
      setImgW(W); setImgH(H);
    })();
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capturedFrames]);

  // ── Apply calibration ──────────────────────────────────────────────────────
  useEffect(() => {
    if (!rawBandData) { setBandData(null); return; }
    const calibrated = calibrateBandData(rawBandData);
    setBandData(calibrated);
  }, [rawBandData, calRev]);

  // ── Mean spectrum & mode detection ─────────────────────────────────────────
  const meanSpec = useMemo<Partial<Spectrum>>(() => {
    if (!bandData) return {};
    const ms: Partial<Spectrum> = {};
    for (const [band, lum] of bandData) {
      const stats = computeStats(lum);
      (ms as Record<string, number>)[band] = stats.mean / 255;
    }
    return ms;
  }, [bandData]);

  useEffect(() => {
    setSampleMode(detectSampleMode(meanSpec));
  }, [meanSpec]);

  // ── ROI — compute mean spectrum + GLCM for selected region ─────────────────
  const { roi, handlers: roiHandlers, clearROI } = useROI(
    containerRef, imgW, imgH, {
      onSingleClick: () => { setRoiSpectrum(null); setRoiGLCM(null); },
    },
    overlayRef,
  );

  useEffect(() => {
    if (!roi || !bandData || imgW === 0) { setRoiSpectrum(null); setRoiGLCM(null); return; }
    const handle = setTimeout(() => {
      const ms: Record<string, number> = {};
      for (const [band, lum] of bandData) {
        let sum = 0, cnt = 0;
        for (let ry = roi.y; ry < roi.y + roi.h; ry++) {
          for (let rx = roi.x; rx < roi.x + roi.w; rx++) {
            sum += lum[ry * imgW + rx] ?? 0; cnt++;
          }
        }
        ms[band] = cnt > 0 ? sum / cnt / 255 : 0;
      }
      setRoiSpectrum(ms);

      // GLCM texture on selected band
      const lum = bandData.get(glcmBand);
      if (lum) {
        const slice = new Float32Array(roi.w * roi.h);
        let si = 0;
        for (let ry = roi.y; ry < roi.y + roi.h; ry++)
          for (let rx = roi.x; rx < roi.x + roi.w; rx++)
            slice[si++] = lum[ry * imgW + rx] ?? 0;
        setRoiGLCM(computeGLCM(slice, roi.w, roi.h));
      }
    }, 0);
    return () => clearTimeout(handle);
  }, [roi, bandData, imgW, glcmBand]);

  // Active spectrum for indices (ROI overrides scene mean)
  const activeSpectrum = useMemo(() => roiSpectrum ?? meanSpec, [roiSpectrum, meanSpec]);

  const displaySpectrum = useMemo(() =>
    showAbsorbance ? reflectanceToAbsorbanceVector(activeSpectrum) : activeSpectrum,
  [activeSpectrum, showAbsorbance]);

  // SNV-normalized for models
  const snvSpectrum = useMemo(() => snvNormalize(activeSpectrum), [activeSpectrum]);
  const absSpectrum = useMemo(() => spectrumToAbsorbance(activeSpectrum), [activeSpectrum]);

  const soilIdx     = useMemo(() => computeSoilIndices(activeSpectrum as Partial<Spectrum>), [activeSpectrum]);
  const soilEst     = useMemo(() => estimateSoilProperties(soilIdx),     [soilIdx]);
  const meatIdx     = useMemo(() => computeMeatIndices(activeSpectrum as Partial<Spectrum>), [activeSpectrum]);
  const meatEst     = useMemo(() => estimateMeatProperties(meatIdx),     [meatIdx]);
  const plsScores   = useMemo(() => computePLSScores(activeSpectrum as Partial<Spectrum>), [activeSpectrum]);

  const hasData     = allFrames.length > 0 && bandData !== null;
  const availBands  = BAND_ORDER.filter((b) => bandData?.has(b));
  const autoMode    = sampleMode !== 'unknown' ? sampleMode : (mapMode.startsWith('moisture') || mapMode === 'organic' || mapMode === 'redness' ? 'soil' : 'meat');

  // ── Mode badge colors ──────────────────────────────────────────────────────
  const modeBadge: Record<SampleMode, string> = {
    soil:              'text-amber-400 bg-amber-400/10 border-amber-400/30',
    meat:              'text-red-400 bg-red-400/10 border-red-400/30',
    vegetation:        'text-green-400 bg-green-400/10 border-green-400/30',
    forensic_document: 'text-violet-400 bg-violet-400/10 border-violet-400/30',
    unknown:           'text-msi-muted bg-msi-border border-msi-border',
  };

  return (
    <div className="flex flex-col h-full overflow-hidden bg-msi-bg">

      {/* ── Top strip ─────────────────────────────────────────────────────── */}
      <div className="flex-shrink-0 flex gap-px border-b border-msi-border bg-msi-border">

        <div className="bg-msi-bg px-4 py-2.5 flex flex-col gap-1 min-w-[100px]">
          <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Session</span>
          <span className="text-xl font-mono text-msi-accent leading-none">{allFrames.length}</span>
          <span className="text-[9px] font-mono text-msi-muted">frames</span>
        </div>

        <div className="bg-msi-bg px-4 py-2.5 flex flex-col gap-1">
          <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Bands</span>
          <div className="flex gap-2 flex-wrap">
            {BAND_ORDER.map((b) => (
              <div key={b} className="flex flex-col items-center gap-0.5">
                <span className={`w-2 h-2 rounded-full ${bandData?.has(b) ? 'opacity-100' : 'opacity-15'}`}
                  style={{ backgroundColor: BAND_COLORS[b] }} />
                <span className={`text-[7px] font-mono uppercase ${bandData?.has(b) ? 'text-msi-text' : 'text-msi-muted'}`}>{b}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-msi-bg px-4 py-2.5 flex flex-col gap-1 min-w-[110px]">
          <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Sample Mode</span>
          <span className={`text-[9px] font-mono px-2 py-0.5 rounded border w-fit uppercase ${modeBadge[sampleMode]}`}>
            {sampleMode}
          </span>
          <span className="text-[7px] font-mono text-msi-muted/50">auto-detected</span>
        </div>

        <div className="flex-1 bg-msi-bg px-4 py-2.5 flex flex-col gap-1">
          <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Property Map</span>
          <div className="flex gap-1 flex-wrap">
            {MAP_MODES.map((m) => (
              <button key={m.key} onClick={() => setMapMode(m.key)}
                className={`px-2 py-0.5 text-[8px] font-mono uppercase rounded border transition-colors ${
                  mapMode === m.key
                    ? 'border-msi-accent text-msi-accent bg-msi-accent/10'
                    : m.domain === 'soil'
                      ? 'border-amber-500/30 text-amber-400/70 hover:border-amber-400 hover:text-amber-400'
                      : 'border-red-500/30 text-red-400/70 hover:border-red-400 hover:text-red-400'
                }`}>
                {m.label}
              </button>
            ))}
          </div>
        </div>

        {roi && (
          <div className="bg-msi-bg px-3 py-2.5 flex flex-col gap-1 justify-center">
            <span className="text-[8px] font-mono text-msi-accent">ROI {roi.w}×{roi.h}px</span>
            <button onClick={clearROI} className="text-[8px] font-mono text-msi-muted hover:text-red-400 transition-colors">
              Clear ×
            </button>
          </div>
        )}
      </div>

      {/* ── Body ──────────────────────────────────────────────────────────── */}
      {!hasData ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-2 text-msi-muted/40">
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1">
            <path d="M9 3h6M9 3v6l-5 9a1 1 0 0 0 .9 1.5h10.2A1 1 0 0 0 21 18l-5-9V3"/>
          </svg>
          <span className="text-[10px] font-mono">No frames captured. Run capture pipeline first.</span>
        </div>
      ) : (
        <div className="flex flex-1 overflow-hidden gap-px bg-msi-border">

          {/* ── Left: Calibration + scatter ─────────────────────────────── */}
          <div className="w-56 flex-shrink-0 bg-msi-bg overflow-y-auto flex flex-col divide-y divide-msi-border">

            <div className="p-3">
              <CalibrationPanel frames={allFrames} onCalibrated={() => setCalRev((v) => v + 1)} />
            </div>

            <div className="p-3 flex flex-col gap-2">
              <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Band Scatter</span>
              <div className="flex gap-1 items-center">
                <span className="text-[7px] font-mono text-msi-muted">X</span>
                <select value={scatterX} onChange={(e) => setScatterX(e.target.value)}
                  className="flex-1 bg-msi-panel border border-msi-border text-[8px] font-mono text-msi-muted px-1 py-0.5 focus:outline-none">
                  {availBands.map((b) => <option key={b} value={b}>{b}</option>)}
                </select>
                <span className="text-[7px] font-mono text-msi-muted">Y</span>
                <select value={scatterY} onChange={(e) => setScatterY(e.target.value)}
                  className="flex-1 bg-msi-panel border border-msi-border text-[8px] font-mono text-msi-muted px-1 py-0.5 focus:outline-none">
                  {availBands.map((b) => <option key={b} value={b}>{b}</option>)}
                </select>
              </div>
              {bandData && (
                <PCAScatterPlot bandData={bandData} imgW={imgW} imgH={imgH}
                  bandX={scatterX} bandY={scatterY} />
              )}
              <span className="text-[7px] font-mono text-msi-muted/40">
                Dashed line = PCA principal axis
              </span>
            </div>

            <div className="p-3 flex flex-col gap-2">
              <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Texture (GLCM)</span>
              <div className="flex items-center gap-1">
                <span className="text-[7px] font-mono text-msi-muted">Band</span>
                <select value={glcmBand} onChange={(e) => setGlcmBand(e.target.value)}
                  className="flex-1 bg-msi-panel border border-msi-border text-[8px] font-mono text-msi-muted px-1 py-0.5 focus:outline-none">
                  {availBands.map((b) => <option key={b} value={b}>{b}</option>)}
                </select>
              </div>
              {roiGLCM ? (
                <div className="flex flex-col gap-1">
                  <Gauge label="Contrast"    value={roiGLCM.contrast}    lo={0} hi={50} precision={2} />
                  <Gauge label="Homogeneity" value={roiGLCM.homogeneity} lo={0} hi={1}  precision={3} />
                  <Gauge label="Energy"      value={roiGLCM.energy}      lo={0} hi={0.5}precision={3} />
                  <Gauge label="Entropy"     value={roiGLCM.entropy}     lo={0} hi={4}  precision={2} unit=" bits" />
                </div>
              ) : (
                <span className="text-[7px] font-mono text-msi-muted/40">Draw ROI on map to compute</span>
              )}
            </div>

          </div>

          {/* ── Center: property map ─────────────────────────────────────── */}
          <div className="flex-1 bg-msi-bg overflow-hidden flex flex-col gap-0 relative">
            <div className="flex-shrink-0 px-3 pt-2 pb-1 flex items-center gap-3">
              <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">
                {MAP_MODES.find((m) => m.key === mapMode)?.label} Map
              </span>
              <span className="text-[7px] font-mono text-msi-muted/50">
                {MAP_MODES.find((m) => m.key === mapMode)?.desc}
              </span>
              <span className="text-[7px] font-mono text-msi-muted/40 ml-auto">
                Drag to draw ROI · Click to clear
              </span>
            </div>

            <div ref={containerRef} className="flex-1 relative overflow-hidden"
              onMouseDown={roiHandlers.onMouseDown}>
              <PropertyMap bandData={bandData} imgW={imgW} imgH={imgH} mapMode={mapMode} />
              <canvas ref={overlayRef}
                className="absolute inset-0 w-full h-full pointer-events-none"
                style={{ zIndex: 10 }} />
            </div>

            {/* Map legend */}
            <div className="flex-shrink-0 px-3 py-1.5 border-t border-msi-border flex items-center gap-3">
              {(() => {
                const m = MAP_MODES.find((x) => x.key === mapMode);
                return m ? (
                  <>
                    <span className="text-[7px] font-mono text-msi-muted/50">Low</span>
                    <div className="flex-1 h-2 rounded-sm" style={{
                      background: mapMode === 'moisture'
                        ? 'linear-gradient(90deg,#b45309,#1d4ed8)'
                        : mapMode === 'organic'
                          ? 'linear-gradient(90deg,#d4b896,#1e1409)'
                          : mapMode === 'redness'
                            ? 'linear-gradient(90deg,#646464,#dc1e1e)'
                            : mapMode === 'oxidation'
                              ? 'linear-gradient(90deg,#14b814,#c82814)'
                              : mapMode === 'freshness'
                                ? 'linear-gradient(90deg,#c82814,#14c83c)'
                                : 'linear-gradient(90deg,#c8c864,#ffd0a0)',
                    }} />
                    <span className="text-[7px] font-mono text-msi-muted/50">High</span>
                    <span className="text-[7px] font-mono text-msi-muted/30 ml-2">
                      {m.domain.toUpperCase()}
                    </span>
                  </>
                ) : null;
              })()}
            </div>
          </div>

          {/* ── Right: indices + estimates ───────────────────────────────── */}
          <div className="w-72 flex-shrink-0 bg-msi-bg overflow-y-auto flex flex-col divide-y divide-msi-border">

            {/* Spectrum display toggle */}
            <div className="p-3 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">
                  Spectrum {roiSpectrum ? '(ROI)' : '(Scene)'}
                </span>
                <button
                  onClick={() => setShowAbsorbance((v) => !v)}
                  className={`text-[7px] font-mono px-1.5 py-0.5 rounded border transition-colors ${
                    showAbsorbance
                      ? 'border-msi-accent text-msi-accent'
                      : 'border-msi-border text-msi-muted hover:border-msi-text'
                  }`}>
                  {showAbsorbance ? 'Absorbance A(λ)' : 'Reflectance R(λ)'}
                </button>
              </div>
              <div className="flex flex-col gap-1">
                {BAND_ORDER.filter((b) => b in displaySpectrum).map((b) => {
                  const v = (displaySpectrum as Record<string, number>)[b] ?? 0;
                  const maxV = showAbsorbance ? 3 : 1;
                  const pct  = clamp(Math.abs(v) / maxV * 100, 0, 100);
                  return (
                    <div key={b} className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: BAND_COLORS[b] }} />
                      <span className="text-[7px] font-mono text-msi-muted uppercase w-7">{b}</span>
                      <span className="text-[7px] font-mono text-msi-muted/50 w-8">{BAND_NM[b]}nm</span>
                      <div className="flex-1 h-1.5 bg-msi-border rounded-sm overflow-hidden">
                        <div className="h-full rounded-sm" style={{ width: `${pct}%`, backgroundColor: BAND_COLORS[b] }} />
                      </div>
                      <span className="text-[7px] font-mono text-msi-text w-10 text-right">{v.toFixed(3)}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Soil analysis */}
            <div className="p-3 flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Soil Analysis</span>
                <span className={`text-[7px] font-mono px-1 rounded border ${
                  sampleMode === 'soil' ? 'border-amber-400/40 text-amber-400' : 'border-msi-border text-msi-muted/40'
                }`}>{sampleMode === 'soil' ? 'Active' : 'Inactive'}</span>
              </div>
              <div className="flex flex-col gap-1">
                <Gauge label="Moisture Index"  value={soilIdx.moistureIndex}      lo={-0.5} hi={0.5}  colorLo="#b45309" colorHi="#1d4ed8" precision={3} />
                <Gauge label="Organic Matter"  value={soilIdx.organicMatterProxy} lo={0}    hi={1}    colorLo="#d4b896" colorHi="#1e1409" precision={3} />
                <Gauge label="Redness (FeO)"   value={soilIdx.rednessIndex}       lo={0}    hi={10}   colorLo="#888"   colorHi="#dc2626"  precision={2} />
                <Gauge label="Brightness"      value={soilIdx.brightnessIndex}    lo={0}    hi={1}    colorLo="#111"   colorHi="#fff"     precision={3} />
                <Gauge label="Humic Fluor."    value={soilIdx.humicIndex}         lo={0}    hi={3}    colorLo="#1e1b4b" colorHi="#c4b5fd" precision={3} />
                <Gauge label="TSAVI"           value={soilIdx.tsavi}              lo={-1}   hi={1}    colorLo="#713f12" colorHi="#4ade80" precision={3} />
              </div>
              <div className="pt-1 border-t border-msi-border flex flex-col gap-1">
                <span className="text-[8px] font-mono text-msi-muted/60 uppercase tracking-wider">Estimates (uncalibrated)</span>
                <Gauge label="Organic Carbon" value={soilEst.organicCarbon_pct ?? 0} lo={0} hi={15} unit="%" colorHi="#4ade80" precision={1} />
                <Gauge label="Moisture"       value={soilEst.moisture_pct ?? 0}      lo={0} hi={50} unit="%" colorHi="#38bdf8" precision={1} />
                <Gauge label="Iron Oxide"     value={soilEst.ironOxide_rel}          lo={0} hi={1}            colorHi="#ef4444" precision={3} />
                <Gauge label="pH (est.)"      value={soilEst.ph_estimate ?? 0}       lo={4} hi={8}            colorLo="#e11d48" colorHi="#10b981" precision={1} />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[7px] font-mono text-msi-muted/50">Texture class:</span>
                <span className="text-[8px] font-mono text-amber-400">{soilIdx.textureClass}</span>
              </div>
            </div>

            {/* Meat analysis */}
            <div className="p-3 flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Meat Analysis</span>
                <span className={`text-[7px] font-mono px-1 rounded border ${
                  sampleMode === 'meat' ? 'border-red-400/40 text-red-400' : 'border-msi-border text-msi-muted/40'
                }`}>{sampleMode === 'meat' ? 'Active' : 'Inactive'}</span>
              </div>

              {/* Myoglobin redox forms — Krzywicki approximation */}
              <div className="flex flex-col gap-1">
                <span className="text-[8px] font-mono text-msi-muted/60 uppercase tracking-wider">Myoglobin Redox (Krzywicki approx.)</span>
                <Gauge label="OxyMb %"    value={meatIdx.pctOxymyoglobin}    lo={0} hi={100} unit="%" colorLo="#7f1d1d" colorHi="#ef4444" precision={1} />
                <Gauge label="MetMb %"    value={meatIdx.pctMetmyoglobin}    lo={0} hi={100} unit="%" colorLo="#1c1917" colorHi="#92400e" precision={1} />
                <Gauge label="DeoxyMb %"  value={meatIdx.pctDeoxymyoglobin}  lo={0} hi={100} unit="%" colorLo="#1e1b4b" colorHi="#7c3aed" precision={1} />
              </div>

              {/* Colour & freshness indices */}
              <div className="pt-1 border-t border-msi-border flex flex-col gap-1">
                <span className="text-[8px] font-mono text-msi-muted/60 uppercase tracking-wider">Colour &amp; Freshness Indices</span>
                <Gauge label="TVB-N ratio"        value={meatIdx.tvbnFreshnessRatio}   lo={0}   hi={3}   colorLo="#ef4444" colorHi="#22c55e" precision={3} />
                <Gauge label="Oxidation A660/530" value={meatIdx.oxidationIndex}        lo={0}   hi={2}   colorLo="#22c55e" colorHi="#c82814" precision={3} />
                <Gauge label="Colour Stability"   value={meatIdx.colorStabilityIndex}  lo={0}   hi={4}   colorLo="#22c55e" colorHi="#92400e" precision={3} />
                <Gauge label="CIE a* (proxy)"     value={meatIdx.cieAStarProxy}        lo={-10} hi={50}  colorLo="#64748b" colorHi="#dc2626" precision={1} />
                <Gauge label="UV Fluoresc."        value={meatIdx.uvFluorescenceIndex}  lo={0}   hi={3}   colorHi="#a78bfa" precision={3} />
                <Gauge label="Browning Idx"        value={meatIdx.browningIndex}        lo={-1}  hi={1}   colorLo="#16a34a" colorHi="#92400e" precision={3} />
              </div>

              {/* Compositional proxies */}
              <div className="pt-1 border-t border-msi-border flex flex-col gap-1">
                <span className="text-[8px] font-mono text-msi-muted/60 uppercase tracking-wider">Compositional Proxies</span>
                <Gauge label="Water Proxy"        value={meatIdx.waterProxy}           lo={0}  hi={1}  colorHi="#38bdf8" precision={3} />
                <Gauge label="Fat Proxy"          value={meatIdx.fatProxy}             lo={0}  hi={1}  colorHi="#fcd34d" precision={3} />
                <Gauge label="Protein Denat."     value={meatIdx.proteinDenaturProxy}  lo={-1} hi={1}  colorLo="#22c55e" colorHi="#7c3aed" precision={3} />
              </div>

              {/* Estimates */}
              <div className="pt-1 border-t border-msi-border flex flex-col gap-1">
                <span className="text-[8px] font-mono text-msi-muted/60 uppercase tracking-wider">Estimates (uncalibrated)</span>
                <Gauge label="Water"     value={meatEst.water_pct}        lo={50} hi={80}  unit="%" colorHi="#38bdf8" precision={1} />
                <Gauge label="Fat"       value={meatEst.fat_pct}          lo={0}  hi={30}  unit="%" colorHi="#fcd34d" precision={1} />
                <Gauge label="Freshness" value={meatEst.freshness_pct}    lo={0}  hi={100} unit="%" colorLo="#ef4444" colorHi="#22c55e" precision={0} />
                <Gauge label="pH (est.)" value={meatEst.ph_estimate ?? 0} lo={5.4} hi={6.8}         colorLo="#10b981" colorHi="#e11d48" precision={2} />
              </div>

              {/* Freshness badge */}
              <div className="flex items-center gap-2 pt-1">
                <span className="text-[7px] font-mono text-msi-muted/50">Freshness:</span>
                <span className={`text-[9px] font-mono font-bold px-2 py-0.5 rounded ${
                  meatIdx.freshnessClass === 'Fresh'    ? 'bg-green-900/40 text-green-400 border border-green-700/40'  :
                  meatIdx.freshnessClass === 'Moderate' ? 'bg-amber-900/40 text-amber-400 border border-amber-700/40'  :
                  meatIdx.freshnessClass === 'Degraded' ? 'bg-red-900/40 text-red-400 border border-red-700/40'        :
                  'text-msi-muted border border-msi-border'
                }`}>{meatIdx.freshnessClass}</span>
                <span className="text-[7px] font-mono text-msi-muted/40">TVB-N ratio: {meatIdx.tvbnFreshnessRatio.toFixed(2)}</span>
              </div>
            </div>

            {/* PLS scores */}
            <div className="p-3 flex flex-col gap-2">
              <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">PLS Scores (1-comp.)</span>
              <div className="flex flex-col gap-1">
                <Gauge label="Soil OM"       value={plsScores.soil_om_score}       lo={-1} hi={1} colorLo="#1e1409" colorHi="#4ade80" precision={3} />
                <Gauge label="Soil Moisture" value={plsScores.soil_moisture_score}  lo={-1} hi={1} colorLo="#b45309" colorHi="#38bdf8" precision={3} />
                <Gauge label="Meat Water"    value={plsScores.meat_water_score}     lo={-1} hi={1} colorHi="#38bdf8" precision={3} />
                <Gauge label="Meat Fat"      value={plsScores.meat_fat_score}       lo={-1} hi={1} colorHi="#fcd34d" precision={3} />
              </div>
              <div className="text-[7px] font-mono text-msi-muted/40 leading-relaxed">
                PLS loadings are template vectors — require supervised calibration with ground-truth data for absolute estimates.
              </div>
            </div>

          </div>
        </div>
      )}
    </div>
  );
};

export default AppliedAnalysisPage;
