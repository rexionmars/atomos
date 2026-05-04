import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { useCameraStore } from '../../stores/camera.store';
import { usePythonAnalysis, type PyMeat } from '../../hooks/use_python_analysis';
import {
  BAND_NM, BAND_COLORS, BAND_ORDER,
  BandData, getLum, roiMeanSpectrum,
  type Rect,
} from '../../utils/spectral';
import {
  computeMeatIndices, estimateMeatProperties,
  type Spectrum,
} from '../../utils/domain_models';
import { useROI } from '../../hooks/use_roi';

// ── Palette ────────────────────────────────────────────────────────────────────
const C_FRESH    = '#22c55e';
const C_MODERATE = '#f59e0b';
const C_DEGRADED = '#ef4444';
const C_OXY      = '#ef4444';
const C_MET      = '#92400e';
const C_DEOXY    = '#7c3aed';
const C_WATER    = '#38bdf8';
const C_FAT      = '#fcd34d';
const C_UV       = '#a78bfa';

// ── Helpers ────────────────────────────────────────────────────────────────────
function clamp(v: number, lo: number, hi: number) { return Math.max(lo, Math.min(hi, v)); }

function hexToRgb(hex: string): [number, number, number] {
  const v = parseInt(hex.replace('#', ''), 16);
  return [(v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];
}

function lerpColor(a: string, b: string, t: number): string {
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  const r = Math.round(ar + (br - ar) * t);
  const g = Math.round(ag + (bg - ag) * t);
  const bl = Math.round(ab + (bb - ab) * t);
  return `rgb(${r},${g},${bl})`;
}

// ── Sub-components ─────────────────────────────────────────────────────────────

const PropBar: React.FC<{
  label: string; value: number | null | undefined;
  lo: number; hi: number; unit?: string;
  colorLo?: string; colorHi?: string;
  precision?: number; note?: string;
}> = ({ label, value, lo, hi, unit = '', colorLo = '#1e293b', colorHi = C_FRESH,
        precision = 2, note }) => {
  const v   = value ?? 0;
  const pct = clamp(((v - lo) / (hi - lo)) * 100, 0, 100);
  return (
    <div className="flex items-center gap-2">
      <span className="text-[8px] font-mono text-msi-muted w-32 shrink-0 leading-none truncate">{label}</span>
      <div className="flex-1 h-2.5 bg-msi-border rounded-sm overflow-hidden">
        <div className="h-full rounded-sm transition-all duration-300"
          style={{ width: `${pct}%`, background: `linear-gradient(90deg,${colorLo},${colorHi})` }} />
      </div>
      <span className="text-[8px] font-mono text-msi-text w-14 text-right shrink-0 leading-none">
        {value !== null && value !== undefined ? `${v.toFixed(precision)}${unit}` : '—'}
      </span>
      {note && <span className="text-[7px] font-mono text-msi-muted/40 w-12 text-right shrink-0">{note}</span>}
    </div>
  );
};

// Stacked bar for OxyMb / MetMb / DeoxyMb
const MyoglobinBar: React.FC<{
  pctOxy: number; pctMet: number; pctDeoxy: number;
}> = ({ pctOxy, pctMet, pctDeoxy }) => (
  <div className="flex flex-col gap-1">
    <div className="flex items-center gap-2">
      <span className="text-[8px] font-mono text-msi-muted w-32 shrink-0">Myoglobin forms</span>
      <div className="flex-1 h-4 rounded-sm overflow-hidden flex">
        <div className="h-full transition-all duration-300" style={{ width: `${pctOxy}%`, background: C_OXY }} />
        <div className="h-full transition-all duration-300" style={{ width: `${pctMet}%`, background: C_MET }} />
        <div className="h-full transition-all duration-300" style={{ width: `${pctDeoxy}%`, background: C_DEOXY }} />
      </div>
    </div>
    <div className="flex gap-3 ml-[8.5rem]">
      <div className="flex items-center gap-1">
        <div className="w-2 h-2 rounded-sm" style={{ background: C_OXY }} />
        <span className="text-[7px] font-mono text-msi-muted">OxyMb {pctOxy.toFixed(1)}%</span>
      </div>
      <div className="flex items-center gap-1">
        <div className="w-2 h-2 rounded-sm" style={{ background: C_MET }} />
        <span className="text-[7px] font-mono text-msi-muted">MetMb {pctMet.toFixed(1)}%</span>
      </div>
      <div className="flex items-center gap-1">
        <div className="w-2 h-2 rounded-sm" style={{ background: C_DEOXY }} />
        <span className="text-[7px] font-mono text-msi-muted">DeoxyMb {pctDeoxy.toFixed(1)}%</span>
      </div>
    </div>
  </div>
);

// Freshness badge
const FreshnessBadge: React.FC<{ cls: string; pct: number }> = ({ cls, pct }) => {
  const color =
    cls === 'Fresh'    ? 'bg-green-900/40 border-green-600/50 text-green-400' :
    cls === 'Moderate' ? 'bg-amber-900/40 border-amber-600/50 text-amber-400'  :
    cls === 'Degraded' ? 'bg-red-900/40   border-red-600/50   text-red-400'    :
                         'bg-msi-card border-msi-border text-msi-muted';
  const dotColor = cls === 'Fresh' ? C_FRESH : cls === 'Moderate' ? C_MODERATE : cls === 'Degraded' ? C_DEGRADED : '#64748b';
  return (
    <div className={`flex items-center gap-3 px-4 py-2 rounded border ${color}`}>
      <div className="w-2.5 h-2.5 rounded-full animate-pulse" style={{ background: dotColor }} />
      <div>
        <div className="text-[11px] font-mono font-bold tracking-widest uppercase">{cls}</div>
        <div className="text-[9px] font-mono opacity-70">Freshness score: {pct.toFixed(0)}%</div>
      </div>
    </div>
  );
};

// Radial gauge (canvas)
const RadialGauge: React.FC<{
  label: string; value: number; lo: number; hi: number;
  color: string; unit?: string; precision?: number;
}> = ({ label, value, lo, hi, color, unit = '', precision = 2 }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const pct = clamp((value - lo) / (hi - lo), 0, 1);
  const SIZE = 80;

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    c.width = SIZE; c.height = SIZE;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, SIZE, SIZE);
    const cx = SIZE / 2, cy = SIZE / 2, R = SIZE * 0.36;
    const startA = Math.PI * 0.75, sweepA = Math.PI * 1.5;
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy, R, startA, startA + sweepA);
    ctx.stroke();
    if (pct > 0) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(cx, cy, R, startA, startA + sweepA * pct);
      ctx.stroke();
    }
    ctx.fillStyle = color;
    ctx.font = `bold ${SIZE * 0.18}px monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${value.toFixed(precision)}${unit}`, cx, cy);
    ctx.fillStyle = '#64748b';
    ctx.font = `${SIZE * 0.115}px monospace`;
    ctx.fillText(label, cx, cy + SIZE * 0.22);
  }, [value, pct, color, label, unit, precision]);

  return <canvas ref={ref} width={SIZE} height={SIZE} />;
};

// Spectral curve canvas
const SpectrumCurve: React.FC<{
  spectrum: Partial<Spectrum> | null;
  width?: number; height?: number;
  canvasRef?: React.RefObject<HTMLCanvasElement>;
}> = ({ spectrum, width = 320, height = 100, canvasRef }) => {
  const internalRef = useRef<HTMLCanvasElement>(null);
  const ref = canvasRef ?? internalRef;

  useEffect(() => {
    const c = ref.current;
    if (!c || !spectrum) return;
    c.width = width; c.height = height;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, width, height);

    const PAD_L = 28, PAD_R = 12, PAD_T = 10, PAD_B = 24;
    const W = width - PAD_L - PAD_R;
    const H = height - PAD_T - PAD_B;

    // Grid
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 0.5;
    for (let i = 0; i <= 4; i++) {
      const y = PAD_T + (H / 4) * i;
      ctx.beginPath(); ctx.moveTo(PAD_L, y); ctx.lineTo(PAD_L + W, y); ctx.stroke();
      ctx.fillStyle = '#475569';
      ctx.font = '7px monospace';
      ctx.textAlign = 'right';
      ctx.fillText((1 - i / 4).toFixed(2), PAD_L - 3, y + 3);
    }

    const bands = BAND_ORDER.filter(b => spectrum[b as keyof Spectrum] !== undefined);
    if (bands.length < 2) return;

    const xOf = (i: number) => PAD_L + (i / (bands.length - 1)) * W;
    const yOf = (v: number) => PAD_T + H * (1 - clamp(v, 0, 1));

    // Filled area
    ctx.beginPath();
    ctx.moveTo(xOf(0), PAD_T + H);
    bands.forEach((b, i) => ctx.lineTo(xOf(i), yOf(spectrum[b as keyof Spectrum]!)));
    ctx.lineTo(xOf(bands.length - 1), PAD_T + H);
    ctx.closePath();
    const grad = ctx.createLinearGradient(PAD_L, 0, PAD_L + W, 0);
    bands.forEach((b, i) => grad.addColorStop(i / (bands.length - 1), BAND_COLORS[b as keyof typeof BAND_COLORS] + '60'));
    ctx.fillStyle = grad;
    ctx.fill();

    // Line
    ctx.beginPath();
    bands.forEach((b, i) => {
      const x = xOf(i), y = yOf(spectrum[b as keyof Spectrum]!);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    const lineGrad = ctx.createLinearGradient(PAD_L, 0, PAD_L + W, 0);
    bands.forEach((b, i) => lineGrad.addColorStop(i / (bands.length - 1), BAND_COLORS[b as keyof typeof BAND_COLORS]));
    ctx.strokeStyle = lineGrad;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Dots + labels
    bands.forEach((b, i) => {
      const x = xOf(i), y = yOf(spectrum[b as keyof Spectrum]!);
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fillStyle = BAND_COLORS[b as keyof typeof BAND_COLORS];
      ctx.fill();
      ctx.fillStyle = '#94a3b8';
      ctx.font = '7px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`${BAND_NM[b as keyof typeof BAND_NM]}`, x, PAD_T + H + 14);
    });
  }, [spectrum, width, height]);

  return <canvas ref={ref as React.RefObject<HTMLCanvasElement>} width={width} height={height} className="w-full" />;
};

// ── CSV export ─────────────────────────────────────────────────────────────────
function buildCSV(meat: PyMeat, spectrum: Record<string, number> | null): string {
  const rows: string[][] = [
    ['Property', 'Value', 'Unit', 'Method'],
    ['freshness_class',        meat.freshness_class,                         '',  'spectral'],
    ['freshness_pct',          meat.freshness_pct.toFixed(1),                '%', 'spectral'],
    ['pct_oxymyoglobin',       meat.pct_oxymyoglobin.toFixed(1),             '%', 'Krzywicki approx.'],
    ['pct_metmyoglobin',       meat.pct_metmyoglobin.toFixed(1),             '%', 'Krzywicki approx.'],
    ['pct_deoxymyoglobin',     meat.pct_deoxymyoglobin.toFixed(1),           '%', 'Krzywicki approx.'],
    ['tvbn_freshness_ratio',   meat.tvbn_freshness_ratio.toFixed(4),         '',  'A530/A660'],
    ['oxidation_index',        meat.oxidation_index.toFixed(4),              '',  'A660/A530'],
    ['color_stability_index',  meat.color_stability_index.toFixed(4),        '',  'R660/R530'],
    ['cie_a_star_proxy',       meat.cie_a_star_proxy.toFixed(2),             '',  'VIS proxy'],
    ['water_pct',              meat.water_pct.toFixed(1),                    '%', 'heuristic'],
    ['fat_pct',                meat.fat_pct.toFixed(1),                      '%', 'heuristic'],
    ['ph_estimate',            meat.ph_estimate.toFixed(2),                  '',  'heuristic'],
    ['water_proxy',            meat.water_proxy.toFixed(4),                  '',  '1-IR'],
    ['fat_proxy',              meat.fat_proxy.toFixed(4),                    '',  'IR/(R+G)'],
    ['uv_fluorescence_index',  meat.uv_fluorescence_index.toFixed(4),        '',  'UV/R'],
    ['browning_index',         meat.browning_index.toFixed(4),               '',  '(R-G)/(R+G)'],
    ['redness_proxy',          meat.redness_proxy.toFixed(2),                '',  'a* proxy'],
    ['protein_denatur_proxy',  meat.protein_denatur_proxy.toFixed(4),        '',  '(G-IR)/(G+IR)'],
    ['', '', '', ''],
    ['Band', 'Reflectance', '%'],
    ...Object.entries(spectrum ?? {}).map(([b, v]) => [b, (v * 100).toFixed(3), '%']),
  ];
  return rows.map(r => r.join(',')).join('\n');
}

// ── Captured frame thumbnail ───────────────────────────────────────────────────
const BAND_ORDER_NM: { band: string; nm: number; color: string }[] = [
  { band: 'UV',    nm: 365, color: '#a78bfa' },
  { band: 'Blue',  nm: 450, color: '#60a5fa' },
  { band: 'Green', nm: 530, color: '#4ade80' },
  { band: 'Red',   nm: 660, color: '#f87171' },
  { band: 'IR',    nm: 850, color: '#fb923c' },
];

const FrameThumb: React.FC<{
  frame: { band: string; wavelengthNm: number; dataUrl: string; width: number; height: number };
  reflectance?: number;
}> = ({ frame, reflectance }) => {
  const meta = BAND_ORDER_NM.find(b => b.band.toLowerCase() === frame.band.toLowerCase());
  const color = meta?.color ?? '#94a3b8';

  return (
    <div className="flex flex-col gap-1 group">
      <div className="relative rounded overflow-hidden border border-msi-border group-hover:border-msi-accent/40 transition-colors">
        <img
          src={frame.dataUrl}
          alt={frame.band}
          className="w-full object-cover"
          style={{ imageRendering: 'pixelated', aspectRatio: '4/3', display: 'block' }}
        />
        {/* Band label overlay */}
        <div className="absolute top-1 left-1 flex items-center gap-1 bg-black/60 rounded px-1 py-0.5">
          <div className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: color }} />
          <span className="text-[7px] font-mono font-bold leading-none" style={{ color }}>
            {frame.band.toUpperCase()}
          </span>
        </div>
        {/* Wavelength bottom-right */}
        <div className="absolute bottom-1 right-1 bg-black/60 rounded px-1 py-0.5">
          <span className="text-[7px] font-mono text-msi-muted/80 leading-none">
            {frame.wavelengthNm} nm
          </span>
        </div>
      </div>
      {/* Reflectance below thumb */}
      {reflectance !== undefined && (
        <div className="flex items-center gap-1.5">
          <div className="flex-1 h-1 bg-msi-border rounded-sm overflow-hidden">
            <div
              className="h-full rounded-sm"
              style={{ width: `${clamp(reflectance * 100, 0, 100)}%`, background: color }}
            />
          </div>
          <span className="text-[7px] font-mono text-msi-muted shrink-0 w-8 text-right leading-none">
            {(reflectance * 100).toFixed(1)}%
          </span>
        </div>
      )}
    </div>
  );
};

// ── Main page ──────────────────────────────────────────────────────────────────
const MeatAnalysisPage: React.FC = () => {
  const { capturedFrames } = useCameraStore();
  const { analyse, result, loading, error, ready } = usePythonAnalysis();

  const [lastAnalysed, setLastAnalysed] = useState<number>(0);
  const analysedRef = useRef(false);

  // ── Build BandData from captured frames ──────────────────────────────────
  const bandData = useMemo<BandData>(() => {
    const bd = new Map<string, Float32Array>();
    for (const f of capturedFrames) {
      const img = new Image();
      img.src = f.dataUrl;
      // Sync decode for thumbnail — full decode happens in Python
    }
    return bd;
  }, [capturedFrames]);

  // ── Derive mean spectrum from Python result ───────────────────────────────
  const spectrum = useMemo<Partial<Spectrum> | null>(() => {
    if (!result?.mean_spectrum) return null;
    return result.mean_spectrum as Partial<Spectrum>;
  }, [result]);

  // ── Local JS indices (instant, no network) ───────────────────────────────
  const localMeat = useMemo(() => {
    if (!spectrum) return null;
    return computeMeatIndices(spectrum);
  }, [spectrum]);

  const localEst = useMemo(() => {
    if (!localMeat) return null;
    return estimateMeatProperties(localMeat);
  }, [localMeat]);

  // ── Prefer Python result when available ──────────────────────────────────
  const meat: PyMeat | null = result?.meat ?? null;

  const oxy    = meat?.pct_oxymyoglobin   ?? localMeat?.pctOxymyoglobin   ?? 0;
  const metmb  = meat?.pct_metmyoglobin   ?? localMeat?.pctMetmyoglobin   ?? 0;
  const deoxy  = meat?.pct_deoxymyoglobin ?? localMeat?.pctDeoxymyoglobin ?? 0;
  const tvbn   = meat?.tvbn_freshness_ratio ?? localMeat?.tvbnFreshnessRatio ?? 0;
  const oxIdx  = meat?.oxidation_index    ?? localMeat?.oxidationIndex    ?? 0;
  const colStb = meat?.color_stability_index ?? localMeat?.colorStabilityIndex ?? 0;
  const cieA   = meat?.cie_a_star_proxy   ?? localMeat?.cieAStarProxy     ?? 0;
  const uvf    = meat?.uv_fluorescence_index ?? localMeat?.uvFluorescenceIndex ?? 0;
  const brown  = meat?.browning_index     ?? localMeat?.browningIndex     ?? 0;
  const redness = meat?.redness_proxy     ?? localMeat?.rednessProxy      ?? 0;
  const protDen = meat?.protein_denatur_proxy ?? localMeat?.proteinDenaturProxy ?? 0;
  const waterP  = meat?.water_proxy       ?? localMeat?.waterProxy        ?? 0;
  const fatP    = meat?.fat_proxy         ?? localMeat?.fatProxy          ?? 0;
  const freshCls = meat?.freshness_class  ?? localMeat?.freshnessClass    ?? 'Unknown';
  const freshPct = meat?.freshness_pct    ?? localEst?.freshness_pct      ?? 0;
  const waterPct = meat?.water_pct        ?? localEst?.water_pct          ?? 0;
  const fatPct   = meat?.fat_pct          ?? localEst?.fat_pct            ?? 0;
  const phEst    = meat?.ph_estimate      ?? localEst?.ph_estimate        ?? null;

  const sampleMode = result?.sample_mode ?? 'unknown';
  const isMeatMode = sampleMode === 'meat';

  // ── Auto-analyse on new frames ────────────────────────────────────────────
  useEffect(() => {
    if (!ready || capturedFrames.length === 0) return;
    const ts = capturedFrames[capturedFrames.length - 1]?.timestamp ?? 0;
    if (ts === lastAnalysed) return;
    setLastAnalysed(ts);
    analyse({ frames: capturedFrames });
  }, [capturedFrames, ready, lastAnalysed, analyse]);

  // ── Export state ──────────────────────────────────────────────────────────
  const [exportMenu,  setExportMenu]  = useState(false);
  const [exporting,   setExporting]   = useState(false);
  const spectrumCanvasRef = useRef<HTMLCanvasElement>(null);

  const ts = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

  const handleExportCSV = useCallback(async () => {
    if (!meat) return;
    setExportMenu(false);
    const filePath = await window.electronAPI.saveFileDialog(
      `meat_analysis_${ts()}.csv`,
      [{ name: 'CSV File', extensions: ['csv'] }],
    );
    if (!filePath) return;
    const csv = buildCSV(meat, result?.mean_spectrum ?? null);
    await window.electronAPI.writeFile(filePath, csv, 'utf8');
  }, [meat, result]);

  const handleExportPNG = useCallback(async () => {
    setExportMenu(false);
    setExporting(true);
    try {
      const filePath = await window.electronAPI.saveFileDialog(
        `meat_analysis_${ts()}.png`,
        [{ name: 'PNG Image', extensions: ['png'] }],
      );
      if (!filePath) return;

      // Build a composite canvas: spectrum curve + summary text
      const W = 800, H = 500;
      const out = document.createElement('canvas');
      out.width = W; out.height = H;
      const ctx = out.getContext('2d')!;

      // Dark background
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, W, H);

      // Title
      ctx.fillStyle = '#f1f5f9';
      ctx.font = 'bold 18px monospace';
      ctx.fillText('Meat Quality Analysis — Atomos MSI', 20, 36);
      ctx.fillStyle = '#64748b';
      ctx.font = '11px monospace';
      ctx.fillText(new Date().toLocaleString(), 20, 54);

      // Freshness badge area
      const fc = freshCls === 'Fresh' ? '#22c55e' : freshCls === 'Moderate' ? '#f59e0b' : '#ef4444';
      ctx.fillStyle = fc + '33';
      ctx.beginPath();
      ctx.roundRect(20, 68, 200, 44, 4);
      ctx.fill();
      ctx.fillStyle = fc;
      ctx.font = 'bold 16px monospace';
      ctx.fillText(freshCls.toUpperCase(), 36, 92);
      ctx.font = '10px monospace';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(`Freshness: ${freshPct.toFixed(0)}%`, 36, 104);

      // Spectrum canvas (copy from the live canvas if available)
      const specCanvas = spectrumCanvasRef.current;
      if (specCanvas) {
        ctx.drawImage(specCanvas, 240, 60, 540, 160);
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1;
        ctx.strokeRect(240, 60, 540, 160);
      }

      // Key metrics table
      const metrics: [string, string, string][] = [
        ['OxyMb',          `${oxy.toFixed(1)} %`,      'Krzywicki'],
        ['MetMb',          `${metmb.toFixed(1)} %`,    'Krzywicki'],
        ['DeoxyMb',        `${deoxy.toFixed(1)} %`,    'Krzywicki'],
        ['TVB-N ratio',    tvbn.toFixed(3),             'A530/A660'],
        ['Oxidation idx',  oxIdx.toFixed(3),            'A660/A530'],
        ['Colour stab.',   colStb.toFixed(3),           'R660/R530'],
        ['CIE a*',         cieA.toFixed(1),             'VIS proxy'],
        ['Water',          `${waterPct.toFixed(1)} %`,  'heuristic'],
        ['Fat',            `${fatPct.toFixed(1)} %`,    'heuristic'],
        ['pH est.',        (phEst ?? 0).toFixed(2),     'heuristic'],
      ];
      ctx.font = '10px monospace';
      metrics.forEach(([label, value, method], i) => {
        const col = i < 5 ? 0 : 1;
        const row = i < 5 ? i : i - 5;
        const x = 20 + col * 390, y = 240 + row * 40;
        ctx.fillStyle = '#1e293b';
        ctx.beginPath();
        ctx.roundRect(x, y, 360, 30, 3);
        ctx.fill();
        ctx.fillStyle = '#94a3b8';
        ctx.fillText(label, x + 10, y + 12);
        ctx.fillStyle = '#f1f5f9';
        ctx.font = 'bold 11px monospace';
        ctx.fillText(value, x + 130, y + 12);
        ctx.fillStyle = '#475569';
        ctx.font = '9px monospace';
        ctx.fillText(method, x + 240, y + 12);
        ctx.font = '10px monospace';
      });

      // Footer
      ctx.fillStyle = '#334155';
      ctx.fillRect(0, H - 24, W, 24);
      ctx.fillStyle = '#64748b';
      ctx.font = '9px monospace';
      ctx.fillText('Atomos MSI · 365/450/530/660/850 nm · Krzywicki (1979) approximation', 20, H - 8);

      const base64 = out.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
      await window.electronAPI.writeFile(filePath, base64, 'base64');
    } finally {
      setExporting(false);
    }
  }, [meat, freshCls, freshPct, oxy, metmb, deoxy, tvbn, oxIdx, colStb, cieA, waterPct, fatPct, phEst]);

  const hasData = !!spectrum;

  return (
    <div className="flex h-full w-full overflow-hidden bg-msi-bg text-msi-text">

      {/* ── Left panel: frames + spectrum + myoglobin ────────────────────── */}
      <div className="w-72 shrink-0 border-r border-msi-border flex flex-col overflow-y-auto">

        {/* Header */}
        <div className="p-3 border-b border-msi-border flex items-center gap-2">
          <div className="w-2 h-2 rounded-full" style={{ background: C_OXY }} />
          <span className="text-[10px] font-mono text-msi-muted uppercase tracking-widest font-semibold">
            Meat Quality Analysis
          </span>
          <div className={`ml-auto text-[7px] font-mono px-1.5 py-0.5 rounded border ${
            isMeatMode
              ? 'border-red-500/40 text-red-400 bg-red-900/20'
              : 'border-msi-border text-msi-muted/40'
          }`}>
            {isMeatMode ? 'MEAT' : sampleMode.toUpperCase()}
          </div>
        </div>

        {/* Captured frames grid */}
        <div className="p-3 border-b border-msi-border flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-[8px] font-mono text-msi-muted/60 uppercase tracking-wider">
              Captured Frames
            </span>
            <span className="text-[7px] font-mono text-msi-muted/40">
              {capturedFrames.length}/5 bands
            </span>
          </div>

          {capturedFrames.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-6 text-center">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#334155" strokeWidth="1.2">
                <rect x="3" y="3" width="18" height="18" rx="2"/>
                <circle cx="8.5" cy="8.5" r="1.5"/>
                <polyline points="21 15 16 10 5 21"/>
              </svg>
              <span className="text-[8px] font-mono text-msi-muted/50">
                No frames captured yet.<br/>Go to Capture page to scan bands.
              </span>
              {loading && (
                <span className="text-[7px] font-mono text-msi-accent animate-pulse">Analysing…</span>
              )}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2">
                {capturedFrames.map((f) => {
                  const key = f.band.charAt(0).toUpperCase() + f.band.slice(1).toLowerCase();
                  const refl = spectrum?.[key as keyof Spectrum] ??
                               result?.mean_spectrum?.[key];
                  return (
                    <FrameThumb
                      key={f.band}
                      frame={f}
                      reflectance={refl}
                    />
                  );
                })}
              </div>
              {loading && (
                <div className="flex items-center gap-1.5 mt-1">
                  <div className="w-1.5 h-1.5 rounded-full bg-msi-accent animate-pulse" />
                  <span className="text-[7px] font-mono text-msi-accent animate-pulse">
                    Analysing…
                  </span>
                </div>
              )}
            </>
          )}
        </div>

        {/* Status / no analysis data */}
        {!hasData && capturedFrames.length > 0 && (
          <div className="flex flex-col items-center justify-center gap-2 p-4 text-center">
            <span className="text-[8px] font-mono text-msi-muted/50">
              {loading ? 'Running analysis…' : 'Waiting for analysis result'}
            </span>
          </div>
        )}

        {hasData && (
          <>
            {/* Spectral curve */}
            <div className="p-3 border-b border-msi-border">
              <span className="text-[8px] font-mono text-msi-muted/60 uppercase tracking-wider">
                Reflectance Spectrum
              </span>
              <div className="mt-2">
                <SpectrumCurve spectrum={spectrum} width={240} height={90} canvasRef={spectrumCanvasRef} />
              </div>
              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
                {BAND_ORDER.filter(b => spectrum?.[b as keyof Spectrum] !== undefined).map(b => (
                  <div key={b} className="flex items-center gap-1">
                    <div className="w-1.5 h-1.5 rounded-full" style={{ background: BAND_COLORS[b as keyof typeof BAND_COLORS] }} />
                    <span className="text-[7px] font-mono text-msi-muted">
                      {b} {((spectrum![b as keyof Spectrum]! * 100).toFixed(1))}%
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Myoglobin stacked bar */}
            <div className="p-3 border-b border-msi-border flex flex-col gap-2">
              <span className="text-[8px] font-mono text-msi-muted/60 uppercase tracking-wider">
                Myoglobin Redox Forms
              </span>
              <span className="text-[7px] font-mono text-msi-muted/40 leading-relaxed">
                Krzywicki approx. · Green≈525 nm · Blue≈473 nm · IR≈700 nm
              </span>
              <MyoglobinBar pctOxy={oxy} pctMet={metmb} pctDeoxy={deoxy} />
              <div className="flex flex-col gap-1 mt-1">
                <PropBar label="OxyMb (bright red)"  value={oxy}   lo={0} hi={100} unit="%" colorLo="#450a0a" colorHi={C_OXY} precision={1} note="OxyMb" />
                <PropBar label="MetMb (brown)"        value={metmb} lo={0} hi={100} unit="%" colorLo="#1c1917" colorHi={C_MET} precision={1} note="MetMb" />
                <PropBar label="DeoxyMb (purple)"     value={deoxy} lo={0} hi={100} unit="%" colorLo="#1e1b4b" colorHi={C_DEOXY} precision={1} note="DeoxyMb" />
              </div>
              <div className="text-[7px] font-mono text-msi-muted/40 mt-1 leading-relaxed">
                Ideal fresh: OxyMb &gt;70% · MetMb &lt;20% · DeoxyMb varies
              </div>
            </div>

            {/* TVB-N freshness ratio */}
            <div className="p-3 border-b border-msi-border flex flex-col gap-2">
              <span className="text-[8px] font-mono text-msi-muted/60 uppercase tracking-wider">
                TVB-N Freshness Ratio
              </span>
              <PropBar
                label="A530/A660 ratio"
                value={tvbn} lo={0} hi={3}
                colorLo={C_DEGRADED} colorHi={C_FRESH}
                precision={3}
              />
              <div className="flex gap-2 text-[7px] font-mono text-msi-muted/50">
                <span className="text-red-400/70">0.8 = sub-fresh</span>
                <span>·</span>
                <span className="text-green-400/70">2.7 = fresh</span>
              </div>
              <div className="text-[7px] font-mono text-msi-muted/40 leading-relaxed">
                Based on A576/A540 from literature (Rp=−0.915 with TVB-N)
              </div>
            </div>
          </>
        )}
      </div>

      {/* ── Centre panel: radial gauges + colour indices ──────────────────── */}
      <div className="flex-1 flex flex-col overflow-y-auto">

        {/* Freshness banner */}
        {hasData && (
          <div className="p-4 border-b border-msi-border flex items-center gap-4">
            <FreshnessBadge cls={freshCls} pct={freshPct} />
            <div className="flex flex-col gap-0.5">
              <span className="text-[8px] font-mono text-msi-muted/60">
                {isMeatMode ? 'Mode: MEAT (active)' : `Mode: ${sampleMode} (meat inactive)`}
              </span>
              <span className="text-[8px] font-mono text-msi-muted/60">
                {ready ? '● Python backend active' : '○ Local computation only'}
              </span>
              {error && <span className="text-[8px] font-mono text-red-400">{error}</span>}
            </div>
            <div className="ml-auto relative">
              <button
                onClick={() => setExportMenu(v => !v)}
                disabled={!meat || exporting}
                className="text-[8px] font-mono px-3 py-1.5 rounded border border-msi-border
                           text-msi-muted hover:text-msi-text hover:border-msi-accent/40 transition-colors
                           disabled:opacity-30 disabled:cursor-not-allowed flex items-center gap-1.5"
              >
                {exporting ? 'Exporting…' : 'Export'}
                <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <polyline points="6 9 12 15 18 9"/>
                </svg>
              </button>
              {exportMenu && (
                <div className="absolute right-0 top-full mt-1 z-50 bg-msi-surface border border-msi-border rounded shadow-lg overflow-hidden">
                  <button
                    onClick={handleExportCSV}
                    className="w-full text-left text-[8px] font-mono px-4 py-2 text-msi-muted
                               hover:text-msi-text hover:bg-msi-card transition-colors whitespace-nowrap"
                  >
                    Export CSV
                  </button>
                  <button
                    onClick={handleExportPNG}
                    className="w-full text-left text-[8px] font-mono px-4 py-2 text-msi-muted
                               hover:text-msi-text hover:bg-msi-card transition-colors whitespace-nowrap"
                  >
                    Export PNG
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Radial gauges row */}
        {hasData && (
          <div className="p-4 border-b border-msi-border">
            <span className="text-[8px] font-mono text-msi-muted/60 uppercase tracking-wider">
              Key Quality Indicators
            </span>
            <div className="mt-3 flex flex-wrap gap-4 justify-start">
              <RadialGauge label="OxyMb"   value={oxy}    lo={0}  hi={100} color={C_OXY}    unit="%" precision={1} />
              <RadialGauge label="MetMb"   value={metmb}  lo={0}  hi={100} color={C_MET}    unit="%" precision={1} />
              <RadialGauge label="TVB-N r" value={tvbn}   lo={0}  hi={3}   color={C_FRESH}  precision={2} />
              <RadialGauge label="CIE a*"  value={cieA}   lo={-10} hi={50} color={C_OXY}    precision={1} />
              <RadialGauge label="Water"   value={waterPct} lo={55} hi={80} color={C_WATER} unit="%" precision={1} />
              <RadialGauge label="Fat"     value={fatPct} lo={0}  hi={30}  color={C_FAT}    unit="%" precision={1} />
              <RadialGauge label="pH est." value={phEst ?? 0} lo={5.4} hi={6.8} color={C_FRESH} precision={2} />
              <RadialGauge label="Freshness" value={freshPct} lo={0} hi={100} color={lerpColor(C_DEGRADED, C_FRESH, freshPct / 100)} unit="%" precision={0} />
            </div>
          </div>
        )}

        {/* Colour & oxidation indices */}
        {hasData && (
          <div className="p-4 border-b border-msi-border flex flex-col gap-3">
            <span className="text-[8px] font-mono text-msi-muted/60 uppercase tracking-wider">
              Colour &amp; Oxidation Indices
            </span>
            <div className="grid grid-cols-2 gap-x-6 gap-y-1.5">
              <PropBar label="Oxidation (A660/530)"   value={oxIdx}  lo={0}  hi={2}  colorLo={C_FRESH}    colorHi={C_DEGRADED} precision={3} note="↑=MetMb" />
              <PropBar label="Colour Stability (R660/530)" value={colStb} lo={0} hi={4} colorLo={C_FRESH} colorHi={C_MET}     precision={3} note="↑=brown" />
              <PropBar label="CIE a* proxy"            value={cieA}   lo={-10} hi={50} colorLo="#64748b"  colorHi={C_OXY}     precision={1} note="a*" />
              <PropBar label="Browning Index"          value={brown}  lo={-1} hi={1}   colorLo={C_FRESH}  colorHi={C_MET}     precision={3} />
              <PropBar label="Redness (a* proxy)"      value={redness} lo={-20} hi={60} colorLo="#64748b" colorHi={C_OXY}     precision={1} />
              <PropBar label="UV Fluorescence"         value={uvf}    lo={0}  hi={3}   colorHi={C_UV}                         precision={3} note="oxid." />
            </div>
          </div>
        )}

        {/* Compositional proxies */}
        {hasData && (
          <div className="p-4 border-b border-msi-border flex flex-col gap-3">
            <span className="text-[8px] font-mono text-msi-muted/60 uppercase tracking-wider">
              Compositional Proxies
            </span>
            <div className="grid grid-cols-2 gap-x-6 gap-y-1.5">
              <PropBar label="Water proxy (1-IR)"      value={waterP} lo={0} hi={1} colorHi={C_WATER}   precision={3} note="O-H" />
              <PropBar label="Fat proxy (IR/R+G)"      value={fatP}   lo={0} hi={3} colorHi={C_FAT}     precision={3} note="C-H" />
              <PropBar label="Protein denat. (G-IR/…)" value={protDen} lo={-1} hi={1} colorLo={C_FRESH} colorHi={C_UV} precision={3} />
            </div>
            <div className="text-[7px] font-mono text-msi-muted/40 leading-relaxed">
              NIR 850 nm covers N–H overtones (853–858 nm) for protein and C–H overtone edge
              (~930 nm) for fat. These proxies are semi-quantitative — calibration required for absolute values.
            </div>
          </div>
        )}

        {/* No data placeholder */}
        {!hasData && (
          <div className="flex-1 flex flex-col items-center justify-center gap-4 text-center p-8">
            <svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="#334155" strokeWidth="1">
              <path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2z"/>
              <path d="M8 12h8M12 8v8"/>
            </svg>
            <div className="flex flex-col gap-1">
              <span className="text-[10px] font-mono text-msi-muted/60 uppercase tracking-widest">No Data</span>
              <span className="text-[8px] font-mono text-msi-muted/40">
                Capture spectral frames on the Capture page,<br/>then return here for full meat quality analysis.
              </span>
            </div>
            {loading && (
              <div className="text-[8px] font-mono text-msi-accent animate-pulse">Analysing frames…</div>
            )}
          </div>
        )}
      </div>

      {/* ── Right panel: reference + notes ───────────────────────────────── */}
      <div className="w-56 shrink-0 border-l border-msi-border flex flex-col overflow-y-auto">

        <div className="p-3 border-b border-msi-border">
          <span className="text-[8px] font-mono text-msi-muted/60 uppercase tracking-wider">Reference Ranges</span>
        </div>

        {/* Myoglobin reference */}
        <div className="p-3 border-b border-msi-border flex flex-col gap-1.5">
          <span className="text-[8px] font-mono text-msi-muted/80">Myoglobin (fresh beef)</span>
          <div className="flex flex-col gap-0.5">
            {[
              { label: 'OxyMb', range: '60–80%', color: C_OXY },
              { label: 'MetMb', range: '<20%',   color: C_MET },
              { label: 'DeoxyMb', range: '5–30%', color: C_DEOXY },
            ].map(({ label, range, color }) => (
              <div key={label} className="flex items-center gap-2">
                <div className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: color }} />
                <span className="text-[7px] font-mono text-msi-muted w-16">{label}</span>
                <span className="text-[7px] font-mono text-msi-text">{range}</span>
              </div>
            ))}
          </div>
        </div>

        {/* TVB-N reference */}
        <div className="p-3 border-b border-msi-border flex flex-col gap-1.5">
          <span className="text-[8px] font-mono text-msi-muted/80">TVB-N Freshness Ratio</span>
          {[
            { range: '> 1.8',      cls: 'Fresh',    color: C_FRESH },
            { range: '1.0 – 1.8',  cls: 'Moderate', color: C_MODERATE },
            { range: '< 1.0',      cls: 'Degraded', color: C_DEGRADED },
          ].map(({ range, cls, color }) => (
            <div key={cls} className="flex items-center justify-between">
              <span className="text-[7px] font-mono" style={{ color }}>{cls}</span>
              <span className="text-[7px] font-mono text-msi-muted/60">{range}</span>
            </div>
          ))}
          <div className="text-[7px] font-mono text-msi-muted/40 mt-1 leading-relaxed">
            Literature threshold: A576/A540 &lt; 0.8 → sub-fresh (Rp=−0.915 with TVB-N)
          </div>
        </div>

        {/* Colour stability */}
        <div className="p-3 border-b border-msi-border flex flex-col gap-1.5">
          <span className="text-[8px] font-mono text-msi-muted/80">Colour Stability (R660/530)</span>
          {[
            { range: '< 1.5', label: 'OxyMb dominant', color: C_OXY },
            { range: '1.5–2.5', label: 'Mixed',         color: C_MODERATE },
            { range: '> 2.5', label: 'MetMb dominant',  color: C_MET },
          ].map(({ range, label, color }) => (
            <div key={range} className="flex items-center justify-between">
              <span className="text-[7px] font-mono text-msi-muted/60 w-16">{range}</span>
              <span className="text-[7px] font-mono" style={{ color }}>{label}</span>
            </div>
          ))}
        </div>

        {/* pH reference */}
        <div className="p-3 border-b border-msi-border flex flex-col gap-1.5">
          <span className="text-[8px] font-mono text-msi-muted/80">pH (beef)</span>
          {[
            { range: '5.4–5.8', label: 'Normal', color: C_FRESH },
            { range: '5.8–6.2', label: 'Moderate', color: C_MODERATE },
            { range: '> 6.2',   label: 'DFD / spoilage risk', color: C_DEGRADED },
          ].map(({ range, label, color }) => (
            <div key={range} className="flex items-center justify-between gap-1">
              <span className="text-[7px] font-mono text-msi-muted/60 shrink-0">{range}</span>
              <span className="text-[7px] font-mono shrink-0" style={{ color }}>{label}</span>
            </div>
          ))}
        </div>

        {/* Bands legend */}
        <div className="p-3 border-b border-msi-border flex flex-col gap-1.5">
          <span className="text-[8px] font-mono text-msi-muted/80">Band Assignment</span>
          {[
            { band: 'UV 365',   role: 'Oxidation fluoresc.' },
            { band: 'Blue 450', role: '≈ DeoxyMb (473 nm)' },
            { band: 'Green 530',role: '≈ OxyMb α (543 nm)' },
            { band: 'Red 660',  role: '≈ MetMb (632 nm)' },
            { band: 'IR 850',   role: 'N–H protein, baseline' },
          ].map(({ band, role }) => (
            <div key={band}>
              <span className="text-[7px] font-mono text-msi-accent">{band}</span>
              <span className="text-[7px] font-mono text-msi-muted/50"> — {role}</span>
            </div>
          ))}
        </div>

        {/* Method note */}
        <div className="p-3 flex flex-col gap-1">
          <span className="text-[8px] font-mono text-msi-muted/80">Method</span>
          <p className="text-[7px] font-mono text-msi-muted/50 leading-relaxed">
            Krzywicki (1979) approximation using Green(530)≈525 nm,
            Blue(450)≈473 nm, IR(850)≈700 nm baseline.
            Exact method requires 473/525/572/700 nm bands.
          </p>
          <p className="text-[7px] font-mono text-msi-muted/50 leading-relaxed mt-1">
            TVB-N proxy: A530/A660 ≈ A576/A540 from literature.
            Composition estimates are uncalibrated proxies.
          </p>
        </div>
      </div>
    </div>
  );
};

export default MeatAnalysisPage;
