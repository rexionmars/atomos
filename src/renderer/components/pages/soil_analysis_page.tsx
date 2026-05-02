import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { useCameraStore } from '../../stores/camera.store';
import { usePythonAnalysis, type PySoil } from '../../hooks/use_python_analysis';
import {
  BAND_NM, BAND_COLORS, BAND_ORDER,
  BandData, INDICES,
  getLum, roiMeanSpectrum,
  type Rect,
} from '../../utils/spectral';
import { useROI } from '../../hooks/use_roi';

// ── Export helpers ────────────────────────────────────────────────────────────

function buildCSVContent(soil: PySoil, spectrum: Record<string, number> | null, modelR2: Record<string, number>): string {
  const rows: string[][] = [
    ['Property', 'Value', 'Unit', 'R2_CV', 'Source'],
    ['organic_carbon_pct', String(soil.organic_carbon_pct ?? ''), '%', String(modelR2['organic_carbon_pct'] ?? ''), soil.pls_available ? 'PLS/OSSL' : 'heuristic'],
    ['total_carbon_pct',   String(soil.total_carbon_pct   ?? ''), '%', String(modelR2['total_carbon_pct']   ?? ''), soil.pls_available ? 'PLS/OSSL' : 'heuristic'],
    ['clay_pct',           String(soil.clay_pct           ?? ''), '%', String(modelR2['clay_pct']           ?? ''), soil.pls_available ? 'PLS/OSSL' : 'heuristic'],
    ['sand_pct',           String(soil.sand_pct           ?? ''), '%', String(modelR2['sand_pct']           ?? ''), soil.pls_available ? 'PLS/OSSL' : 'heuristic'],
    ['ph_estimate',        String(soil.ph_estimate        ?? ''), '',  String(modelR2['ph']                 ?? ''), soil.pls_available ? 'PLS/OSSL' : 'heuristic'],
    ['moisture_index',     String(soil.moisture_index),           '',  '', 'spectral'],
    ['iron_oxide_rel',     String(soil.iron_oxide_rel),           '',  '', 'spectral'],
    ['redness_index',      String(soil.redness_index),            '',  '', 'spectral'],
    ['organic_matter_proxy', String(soil.organic_matter_proxy),   '',  '', 'spectral'],
    ['brightness_index',   String(soil.brightness_index),         '',  '', 'spectral'],
    ['coloration_index',   String(soil.coloration_index),         '',  '', 'spectral'],
    ['humic_index',        String(soil.humic_index),              '',  '', 'spectral'],
    ['tsavi',              String(soil.tsavi),                    '',  '', 'spectral'],
    ['texture_class',      soil.texture_class,                    '',  '', 'spectral'],
    ['pls_available',      String(soil.pls_available),            '',  '', ''],
    ['', '', '', '', ''],
    ['Band', 'Reflectance_pct', '', '', ''],
    ...Object.entries(spectrum ?? {}).map(([b, v]) => [b, String((v * 100).toFixed(3)), '%', '', '']),
  ];
  return rows.map((r) => r.join(',')).join('\n');
}

function buildCompositeCanvas(
  radarRef: React.RefObject<HTMLCanvasElement>,
  indexCanvasRefs: React.RefObject<HTMLCanvasElement>[],
  indexLabels: string[],
  soil: PySoil | null,
): HTMLCanvasElement {
  const PAD = 16, COL = 3, TITLE_H = 28, CELL_W = 200, CELL_H = 160, LABEL_H = 18;
  const radarSize = radarRef.current ? radarRef.current.width : 0;

  const maps = indexCanvasRefs
    .map((r, i) => ({ canvas: r.current, label: indexLabels[i] }))
    .filter((m) => m.canvas !== null);

  const mapRows = Math.ceil(maps.length / COL);
  const totalW  = PAD + (radarSize > 0 ? radarSize + PAD : 0) + COL * (CELL_W + PAD);
  const mapsH   = mapRows * (CELL_H + LABEL_H + PAD);
  const totalH  = TITLE_H + PAD + Math.max(radarSize + PAD * 2 + 8 * 11, mapsH) + PAD;

  const out = document.createElement('canvas');
  out.width = totalW; out.height = totalH;
  const ctx = out.getContext('2d')!;

  ctx.fillStyle = '#0d1117';
  ctx.fillRect(0, 0, totalW, totalH);

  ctx.fillStyle = '#f59e0b';
  ctx.font = 'bold 13px monospace';
  ctx.textBaseline = 'middle';
  ctx.fillText('SOIL ANALYSIS — Atomos MSI', PAD, TITLE_H / 2);

  ctx.fillStyle = '#64748b';
  ctx.font = '10px monospace';
  ctx.textAlign = 'right';
  ctx.fillText(new Date().toLocaleString(), totalW - PAD, TITLE_H / 2);
  ctx.textAlign = 'left';

  const curY = TITLE_H + PAD;

  if (radarRef.current && radarSize > 0) {
    ctx.drawImage(radarRef.current, PAD, curY, radarSize, radarSize);
    if (soil) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '9px monospace';
      ctx.textBaseline = 'top';
      [
        `OC: ${soil.organic_carbon_pct?.toFixed(1) ?? '—'}%`,
        `TC: ${soil.total_carbon_pct?.toFixed(1) ?? '—'}%`,
        `pH: ${soil.ph_estimate?.toFixed(1) ?? '—'}`,
        `Clay: ${soil.clay_pct?.toFixed(1) ?? '—'}%`,
        `Sand: ${soil.sand_pct?.toFixed(1) ?? '—'}%`,
        `Fe: ${(soil.iron_oxide_rel * 100).toFixed(0)}%`,
        `Texture: ${soil.texture_class}`,
        soil.pls_available ? '● PLS/OSSL active' : '○ heuristic mode',
      ].forEach((l, i) => ctx.fillText(l, PAD, curY + radarSize + 6 + i * 11));
    }
  }

  const mapsOffX = PAD + (radarSize > 0 ? radarSize + PAD : 0);
  maps.forEach(({ canvas, label }, i) => {
    const col = i % COL, row = Math.floor(i / COL);
    const x = mapsOffX + col * (CELL_W + PAD);
    const y = curY + row * (CELL_H + LABEL_H + PAD);
    ctx.drawImage(canvas!, x, y, CELL_W, CELL_H);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '8px monospace';
    ctx.textBaseline = 'top';
    ctx.fillText(label, x, y + CELL_H + 4);
  });

  return out;
}

// ── Palette ───────────────────────────────────────────────────────────────────

const SOIL_AMBER  = '#f59e0b';
const SOIL_BROWN  = '#92400e';
const SOIL_GREEN  = '#4ade80';
const SOIL_BLUE   = '#38bdf8';
const SOIL_RED    = '#f87171';
const SOIL_PURPLE = '#c084fc';

// ── Sub-components ────────────────────────────────────────────────────────────

// R² confidence badge
const R2Badge: React.FC<{ r2: number | undefined }> = ({ r2 }) => {
  if (r2 === undefined) return (
    <span className="text-[7px] font-mono px-1.5 py-0.5 rounded border border-msi-border text-msi-muted/50">
      heuristic
    </span>
  );
  const color =
    r2 >= 0.6 ? 'border-green-500/50 text-green-400 bg-green-500/10' :
    r2 >= 0.35 ? 'border-amber-500/50 text-amber-400 bg-amber-500/10' :
                 'border-red-500/40 text-red-400/70 bg-red-500/10';
  return (
    <span className={`text-[7px] font-mono px-1.5 py-0.5 rounded border ${color}`}>
      R²={r2.toFixed(2)}
    </span>
  );
};

// Horizontal property bar
interface PropBarProps {
  label: string;
  value: number | null | undefined;
  lo: number;
  hi: number;
  unit?: string;
  colorLo?: string;
  colorHi?: string;
  precision?: number;
  r2?: number;
  invert?: boolean;
}
const PropBar: React.FC<PropBarProps> = ({
  label, value, lo, hi, unit = '', colorLo = '#334155', colorHi = SOIL_AMBER,
  precision = 2, r2, invert = false,
}) => {
  const v   = value ?? 0;
  const pct = Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100));
  const fill = invert ? 100 - pct : pct;
  return (
    <div className="flex items-center gap-2">
      <span className="text-[8px] font-mono text-msi-muted w-28 shrink-0 leading-none truncate">{label}</span>
      <div className="flex-1 h-3 bg-msi-border rounded-sm overflow-hidden">
        <div
          className="h-full rounded-sm transition-all duration-300"
          style={{ width: `${fill}%`, background: `linear-gradient(90deg, ${colorLo}, ${colorHi})` }}
        />
      </div>
      <span className="text-[8px] font-mono text-msi-text w-16 text-right shrink-0 leading-none">
        {value !== null && value !== undefined ? `${v.toFixed(precision)}${unit}` : '—'}
      </span>
      {r2 !== undefined && (
        <span className={`text-[7px] font-mono w-10 text-right shrink-0 ${
          r2 >= 0.6 ? 'text-green-400' : r2 >= 0.35 ? 'text-amber-400' : 'text-red-400/70'
        }`}>R²{r2.toFixed(2)}</span>
      )}
    </div>
  );
};

// Radial gauge
const RadialGauge: React.FC<{
  label: string; value: number; lo: number; hi: number;
  color: string; unit?: string; precision?: number;
}> = ({ label, value, lo, hi, color, unit = '', precision = 2 }) => {
  const ref  = useRef<HTMLCanvasElement>(null);
  const pct  = Math.max(0, Math.min(1, (value - lo) / (hi - lo)));
  const SIZE = 72;

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    c.width = SIZE; c.height = SIZE;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, SIZE, SIZE);
    const cx = SIZE / 2, cy = SIZE / 2, R = SIZE * 0.38;
    const startA = Math.PI * 0.75;
    const sweepA = Math.PI * 1.5;

    // Track
    ctx.beginPath();
    ctx.arc(cx, cy, R, startA, startA + sweepA);
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.stroke();

    // Fill
    if (pct > 0) {
      ctx.beginPath();
      ctx.arc(cx, cy, R, startA, startA + sweepA * pct);
      ctx.strokeStyle = color;
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    // Center text
    ctx.fillStyle = color;
    ctx.font = `bold ${SIZE * 0.18}px monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${value.toFixed(precision)}${unit}`, cx, cy);
  }, [value, pct, color, unit, precision]);

  return (
    <div className="flex flex-col items-center gap-0.5">
      <canvas ref={ref} style={{ width: SIZE, height: SIZE }} />
      <span className="text-[7px] font-mono text-msi-muted text-center leading-tight">{label}</span>
    </div>
  );
};

// Texture chip
const TextureChip: React.FC<{ texture: string }> = ({ texture }) => {
  const color =
    texture === 'Clay'   ? 'border-amber-600/50 text-amber-400 bg-amber-600/10' :
    texture === 'Sandy'  ? 'border-yellow-500/50 text-yellow-300 bg-yellow-500/10' :
    texture === 'Silty'  ? 'border-orange-500/50 text-orange-300 bg-orange-500/10' :
    texture === 'Loam'   ? 'border-green-500/50 text-green-400 bg-green-500/10' :
                           'border-msi-border text-msi-muted bg-msi-surface';
  return (
    <span className={`text-[9px] font-mono font-semibold px-2 py-0.5 rounded border ${color}`}>
      {texture}
    </span>
  );
};

// Soil property scorecard
const SoilScorecard: React.FC<{ soil: PySoil; modelR2: Record<string, number> }> = ({ soil, modelR2 }) => (
  <div className="flex flex-col gap-3">

    {/* Top gauges row */}
    <div className="flex gap-2 justify-around flex-wrap">
      <RadialGauge label="Organic C"     value={soil.organic_carbon_pct ?? 0} lo={0}   hi={15}  color={SOIL_GREEN}  unit="%" precision={1} />
      <RadialGauge label="Total C"       value={soil.total_carbon_pct   ?? 0} lo={0}   hi={20}  color={SOIL_AMBER}  unit="%" precision={1} />
      <RadialGauge label="pH"            value={soil.ph_estimate        ?? 7} lo={4}   hi={9}   color={SOIL_BLUE}          precision={1} />
      <RadialGauge label="Fe Oxide"      value={soil.iron_oxide_rel     * 100} lo={0} hi={100}  color={SOIL_RED}    unit="%" precision={0} />
    </div>

    {/* Divider */}
    <div className="border-t border-msi-border" />

    {/* Full property bars */}
    <div className="flex flex-col gap-1.5">
      <span className="text-[8px] font-mono text-msi-muted/60 uppercase tracking-wider">
        Estimated Properties
        {soil.pls_available && (
          <span className="ml-2 text-green-400/70">● PLS model active</span>
        )}
      </span>

      <PropBar label="Organic Carbon"   value={soil.organic_carbon_pct}  lo={0}   hi={15}  unit="%" colorLo="#1e1409" colorHi={SOIL_GREEN}  precision={1} r2={modelR2['organic_carbon_pct']} />
      <PropBar label="Total Carbon"     value={soil.total_carbon_pct}    lo={0}   hi={20}  unit="%" colorLo="#1e1409" colorHi={SOIL_AMBER}  precision={1} r2={modelR2['total_carbon_pct']} />
      <PropBar label="Clay"             value={soil.clay_pct}            lo={0}   hi={80}  unit="%" colorLo="#78350f" colorHi="#d97706"     precision={1} r2={modelR2['clay_pct']} />
      <PropBar label="Sand"             value={soil.sand_pct}            lo={0}   hi={100} unit="%" colorLo="#1e1409" colorHi="#fef08a"     precision={1} r2={modelR2['sand_pct']} />
      <PropBar label="Moisture Index"   value={soil.moisture_index}      lo={-0.5} hi={0.5} colorLo={SOIL_BROWN} colorHi={SOIL_BLUE}  precision={3} />
      <PropBar label="Iron Oxide (rel)" value={soil.iron_oxide_rel}      lo={0}   hi={1}             colorLo="#888"   colorHi={SOIL_RED}   precision={3} />
      <PropBar label="pH (estimated)"   value={soil.ph_estimate}         lo={4}   hi={9}   colorLo="#e11d48" colorHi="#10b981" precision={1} r2={modelR2['ph']} />
    </div>

    <div className="border-t border-msi-border" />

    {/* Spectral indices */}
    <div className="flex flex-col gap-1.5">
      <span className="text-[8px] font-mono text-msi-muted/60 uppercase tracking-wider">Spectral Indices</span>
      <PropBar label="Org. Matter Proxy" value={soil.organic_matter_proxy} lo={0}  hi={1}   colorLo="#d4b896" colorHi="#1e1409" precision={3} />
      <PropBar label="Redness (FeO)"     value={soil.redness_index}        lo={0}  hi={10}  colorLo="#888"    colorHi={SOIL_RED} precision={2} />
      <PropBar label="Brightness"        value={soil.brightness_index}     lo={0}  hi={1}   colorLo="#111"    colorHi="#fff"     precision={3} />
      <PropBar label="Coloration"        value={soil.coloration_index}     lo={-1} hi={3}   colorLo={SOIL_BLUE} colorHi={SOIL_RED} precision={3} />
      <PropBar label="Humic Fluor."      value={soil.humic_index}          lo={0}  hi={3}   colorLo="#1e1b4b" colorHi={SOIL_PURPLE} precision={3} />
      <PropBar label="TSAVI"             value={soil.tsavi}                lo={-1} hi={1}   colorLo="#713f12" colorHi={SOIL_GREEN} precision={3} />
    </div>

    {/* Texture + model info */}
    <div className="flex items-center justify-between flex-wrap gap-2">
      <div className="flex items-center gap-2">
        <span className="text-[8px] font-mono text-msi-muted/60">Texture class:</span>
        <TextureChip texture={soil.texture_class} />
      </div>
      <div className="flex items-center gap-1.5 flex-wrap">
        {Object.entries(modelR2).map(([k, r2]) => (
          <div key={k} className="flex items-center gap-1">
            <span className="text-[7px] font-mono text-msi-muted/50">
              {k.replace(/_/g, ' ').replace(' pct', '%').replace(' frac', '')}
            </span>
            <R2Badge r2={r2} />
          </div>
        ))}
      </div>
    </div>
  </div>
);

// Soil radar chart
const SoilRadar: React.FC<{ soil: PySoil; canvasRef?: React.RefObject<HTMLCanvasElement> }> = ({ soil, canvasRef }) => {
  const internalRef = useRef<HTMLCanvasElement>(null);
  const ref = canvasRef ?? internalRef;
  const S   = 180;

  const axes = useMemo(() => [
    { label: 'OM',      value: Math.min(1, soil.organic_matter_proxy),     color: SOIL_GREEN  },
    { label: 'Moist',   value: Math.min(1, (soil.moisture_index + 0.5)),   color: SOIL_BLUE   },
    { label: 'Fe',      value: Math.min(1, soil.iron_oxide_rel),           color: SOIL_RED    },
    { label: 'Humic',   value: Math.min(1, soil.humic_index / 3),          color: SOIL_PURPLE },
    { label: 'TSAVI',   value: Math.min(1, (soil.tsavi + 1) / 2),          color: SOIL_GREEN  },
    { label: 'Bright',  value: Math.min(1, soil.brightness_index),         color: SOIL_AMBER  },
  ], [soil]);

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    c.width = S; c.height = S;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, S, S);
    const cx = S / 2, cy = S / 2, R = S * 0.36;
    const N = axes.length;
    const angle = (i: number) => (i / N) * Math.PI * 2 - Math.PI / 2;

    // Rings
    for (let ring = 1; ring <= 4; ring++) {
      const r = (ring / 4) * R;
      ctx.beginPath();
      for (let i = 0; i <= N; i++) {
        const a = angle(i % N);
        const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = 'rgba(255,255,255,0.07)';
      ctx.lineWidth = 0.5;
      ctx.stroke();
    }

    // Spokes
    for (let i = 0; i < N; i++) {
      const a = angle(i);
      ctx.beginPath(); ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
      ctx.strokeStyle = 'rgba(255,255,255,0.1)';
      ctx.lineWidth = 0.5;
      ctx.stroke();
    }

    // Fill polygon
    ctx.beginPath();
    for (let i = 0; i < N; i++) {
      const a = angle(i), v = axes[i].value;
      const x = cx + Math.cos(a) * R * v, y = cy + Math.sin(a) * R * v;
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = `${SOIL_AMBER}22`;
    ctx.fill();
    ctx.strokeStyle = SOIL_AMBER;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Dots
    for (let i = 0; i < N; i++) {
      const a = angle(i), v = axes[i].value;
      const x = cx + Math.cos(a) * R * v, y = cy + Math.sin(a) * R * v;
      ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fillStyle = axes[i].color; ctx.fill();
    }

    // Labels
    ctx.font = 'bold 8px monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (let i = 0; i < N; i++) {
      const a = angle(i);
      const lx = cx + Math.cos(a) * (R + 14), ly = cy + Math.sin(a) * (R + 14);
      ctx.fillStyle = axes[i].color;
      ctx.fillText(axes[i].label, lx, ly);
    }
  }, [axes]);

  return <canvas ref={ref} style={{ width: S, height: S }} className="rounded" />;
};

// Spectral signature bar chart
const SpectrumBars: React.FC<{ spectrum: Record<string, number> | null; label: string }> = ({ spectrum, label }) => {
  if (!spectrum || Object.keys(spectrum).length === 0) return null;
  const present = BAND_ORDER.filter((b) => b in spectrum);
  const maxVal  = Math.max(...present.map((b) => spectrum[b]), 0.001);
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[8px] font-mono text-msi-muted/60 uppercase tracking-wider">{label}</span>
      {present.map((band) => {
        const val = spectrum[band];
        const pct = Math.round((val / maxVal) * 100);
        return (
          <div key={band} className="flex items-center gap-1.5">
            <span className="text-[7px] font-mono text-msi-muted w-8 uppercase">{band}</span>
            <span className="text-[6px] font-mono text-msi-muted/40 w-7">{BAND_NM[band]}nm</span>
            <div className="flex-1 h-2.5 bg-msi-border rounded-sm overflow-hidden">
              <div className="h-full rounded-sm transition-all duration-300"
                style={{ width: `${pct}%`, backgroundColor: BAND_COLORS[band] ?? '#888' }} />
            </div>
            <span className="text-[7px] font-mono text-msi-text w-8 text-right">
              {(val * 100).toFixed(1)}%
            </span>
          </div>
        );
      })}
    </div>
  );
};

// Index map canvas for a single soil index
const SoilIndexMap: React.FC<{
  bandData: BandData | null;
  imgW: number;
  imgH: number;
  indexKey: string;
  label: string;
  colorLo: string;
  colorHi: string;
  canvasRef?: React.RefObject<HTMLCanvasElement>;
}> = ({ bandData, imgW, imgH, indexKey, label, colorLo, colorHi, canvasRef }) => {
  const internalRef = useRef<HTMLCanvasElement>(null);
  const ref = canvasRef ?? internalRef;

  const hexToRgb = (hex: string): [number,number,number] => {
    const v = parseInt(hex.replace('#',''), 16);
    return [(v>>16)&0xff, (v>>8)&0xff, v&0xff];
  };

  useEffect(() => {
    const c = ref.current;
    if (!c || !bandData || imgW === 0) return;
    const idx = INDICES.find((i) => i.key === indexKey);
    if (!idx || !idx.requires.every((b) => bandData.has(b))) return;
    const n    = imgW * imgH;
    const data = idx.compute(bandData, n);
    const [lo, hi] = idx.range;
    const [rLo, gLo, bLo] = hexToRgb(colorLo);
    const [rHi, gHi, bHi] = hexToRgb(colorHi);
    c.width = imgW; c.height = imgH;
    const img = c.getContext('2d')!.createImageData(imgW, imgH);
    for (let i = 0; i < n; i++) {
      const t = Math.max(0, Math.min(1, (data[i] - lo) / (hi - lo)));
      img.data[i*4+0] = Math.round(rLo + (rHi-rLo)*t);
      img.data[i*4+1] = Math.round(gLo + (gHi-gLo)*t);
      img.data[i*4+2] = Math.round(bLo + (bHi-bLo)*t);
      img.data[i*4+3] = 255;
    }
    c.getContext('2d')!.putImageData(img, 0, 0);
  }, [bandData, imgW, imgH, indexKey, colorLo, colorHi]);

  const available = INDICES.find((i) => i.key === indexKey)
    ?.requires.every((b) => bandData?.has(b) ?? false) ?? false;

  return (
    <div className="flex flex-col gap-1">
      <span className="text-[7px] font-mono text-msi-muted uppercase">{label}</span>
      <div className="relative bg-black rounded overflow-hidden" style={{ aspectRatio: imgW > 0 ? `${imgW}/${imgH}` : '4/3', minHeight: 60 }}>
        {available ? (
          <canvas ref={ref} className="absolute inset-0 w-full h-full object-contain" style={{ imageRendering: 'pixelated' }} />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="text-[7px] font-mono text-msi-muted/30">missing bands</span>
          </div>
        )}
        {/* Color scale bar */}
        <div className="absolute bottom-0 inset-x-0 h-1.5"
          style={{ background: `linear-gradient(90deg, ${colorLo}, ${colorHi})` }} />
      </div>
    </div>
  );
};

// ── Main page ──────────────────────────────────────────────────────────────────

const SOIL_INDEX_MAPS = [
  { key: 'ndvi',    label: 'NDVI (Vegetation)',      colorLo: '#713f12', colorHi: '#4ade80' },
  { key: 'savi',    label: 'SAVI (Soil-adj. Veg.)',  colorLo: '#1e1409', colorHi: '#86efac' },
  { key: 'wci',     label: 'WCI (Water Content)',    colorLo: '#92400e', colorHi: '#38bdf8' },
  { key: 'uv_vis',  label: 'UV/Vis (Humic)',         colorLo: '#1e1b4b', colorHi: '#c084fc' },
  { key: 'ri',      label: 'RI (Redness/Iron)',      colorLo: '#888',    colorHi: '#f87171' },
  { key: 'ndwi',    label: 'NDWI (Moisture)',        colorLo: '#b45309', colorHi: '#1d4ed8' },
];

const SoilAnalysisPage: React.FC = () => {
  const { capturedFrames } = useCameraStore();
  const { analyse, result, loading, error, ready } = usePythonAnalysis();

  const [bandData,     setBandData]     = useState<BandData | null>(null);
  const [imgW,         setImgW]         = useState(0);
  const [imgH,         setImgH]         = useState(0);
  const [spectrum,     setSpectrum]     = useState<Record<string, number> | null>(null);
  const [exportMenu,   setExportMenu]   = useState(false);
  const [exporting,    setExporting]    = useState(false);

  const previewRef    = useRef<HTMLDivElement>(null);
  const roiOverlayRef = useRef<HTMLCanvasElement>(null);
  const radarCanvasRef = useRef<HTMLCanvasElement>(null);
  const indexCanvasRefs = useRef<React.RefObject<HTMLCanvasElement>[]>(
    SOIL_INDEX_MAPS.map(() => React.createRef<HTMLCanvasElement>()),
  );

  const { roi, handlers: roiHandlers, clearROI } = useROI(
    previewRef, imgW, imgH, undefined, roiOverlayRef,
  );

  // Load luminance data when frames change
  useEffect(() => {
    if (capturedFrames.length === 0) { setBandData(null); return; }
    let cancelled = false;
    (async () => {
      const map: BandData = new Map();
      let W = 0, H = 0;
      for (const f of capturedFrames) {
        const lum = await getLum(f.dataUrl);
        map.set(f.band, lum);
        if (!W) {
          const img = new Image();
          await new Promise<void>((r) => { img.onload = () => r(); img.src = f.dataUrl; });
          W = img.naturalWidth; H = img.naturalHeight;
        }
      }
      if (cancelled) return;
      setBandData(map);
      setImgW(W); setImgH(H);
      const ms: Record<string, number> = {};
      for (const [band, lum] of map) {
        let sum = 0;
        for (let i = 0; i < lum.length; i++) sum += lum[i];
        ms[band] = (sum / lum.length) / 255;
      }
      setSpectrum(ms);
    })();
    return () => { cancelled = true; };
  }, [capturedFrames]);

  // Recompute spectrum from ROI when it changes
  useEffect(() => {
    if (!bandData || imgW === 0) return;
    if (!roi) {
      // Back to scene mean
      const ms: Record<string, number> = {};
      for (const [band, lum] of bandData) {
        let sum = 0;
        for (let i = 0; i < lum.length; i++) sum += lum[i];
        ms[band] = (sum / lum.length) / 255;
      }
      setSpectrum(ms);
    } else {
      setSpectrum(roiMeanSpectrum(bandData, roi, imgW));
    }
  }, [roi, bandData, imgW]);

  // Determine which soil data to show: PLS result or local heuristic via spectrum
  const soil: PySoil | null = result?.soil ?? null;
  const modelR2 = soil?.model_r2 ?? {};

  const handleAnalyse = useCallback(async () => {
    if (capturedFrames.length === 0) return;
    await analyse({ frames: capturedFrames, roi: roi ?? undefined });
  }, [capturedFrames, roi, analyse]);

  const handleExportPNG = useCallback(async () => {
    setExportMenu(false);
    setExporting(true);
    try {
      const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const filePath = await window.electronAPI.saveFileDialog(
        `soil_analysis_${ts}.png`,
        [{ name: 'PNG Image', extensions: ['png'] }],
      );
      if (!filePath) return;
      const composed = buildCompositeCanvas(
        radarCanvasRef,
        indexCanvasRefs.current,
        SOIL_INDEX_MAPS.map((m) => m.label),
        soil,
      );
      const dataUrl = composed.toDataURL('image/png');
      const base64  = dataUrl.replace(/^data:image\/png;base64,/, '');
      await window.electronAPI.writeFile(filePath, base64, 'base64');
    } finally {
      setExporting(false);
    }
  }, [soil]);

  const handleExportCSV = useCallback(async () => {
    if (!soil) return;
    setExportMenu(false);
    const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const filePath = await window.electronAPI.saveFileDialog(
      `soil_analysis_${ts}.csv`,
      [{ name: 'CSV File', extensions: ['csv'] }],
    );
    if (!filePath) return;
    const content = buildCSVContent(soil, spectrum, modelR2);
    await window.electronAPI.writeFile(filePath, content, 'utf8');
  }, [soil, spectrum, modelR2]);
  const hasSoilResult = soil !== null;

  const orderedFrames = BAND_ORDER
    .map((b) => capturedFrames.find((f) => f.band === b))
    .filter(Boolean);

  const hasFrames = capturedFrames.length > 0;

  return (
    <div className="flex flex-col h-full overflow-hidden bg-msi-bg">

      {/* ── Top strip ──────────────────────────────────────────────────────── */}
      <div className="flex-shrink-0 flex gap-px border-b border-msi-border bg-msi-border">

        {/* Title block */}
        <div className="bg-msi-bg px-4 py-2.5 flex flex-col gap-0.5 min-w-[180px]">
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-mono font-semibold text-amber-400 uppercase tracking-widest">
              Soil Analysis
            </span>
            <span className="text-[7px] font-mono px-1.5 py-0.5 rounded border border-amber-500/40 text-amber-400/70 bg-amber-500/10">
              PLS / OSSL
            </span>
          </div>
          <span className="text-[8px] font-mono text-msi-muted">
            {hasFrames ? `${capturedFrames.length} frames loaded` : 'No frames — run capture pipeline first'}
          </span>
        </div>

        {/* Frames */}
        <div className="bg-msi-bg px-4 py-2.5 flex flex-col gap-1">
          <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Bands</span>
          <div className="flex gap-2">
            {BAND_ORDER.map((b) => {
              const captured = capturedFrames.some((f) => f.band === b);
              return (
                <div key={b} className="flex flex-col items-center gap-0.5">
                  <span className={`w-2 h-2 rounded-full ${captured ? 'opacity-100' : 'opacity-15'}`}
                    style={{ backgroundColor: BAND_COLORS[b] }} />
                  <span className={`text-[6px] font-mono uppercase ${captured ? 'text-msi-text' : 'text-msi-muted/40'}`}>{b}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* ROI badge */}
        <div className="bg-msi-bg px-4 py-2.5 flex flex-col gap-1 justify-center">
          {roi ? (
            <div className="flex items-center gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-orange-500 flex-shrink-0" />
              <span className="text-[8px] font-mono text-orange-400">ROI {roi.w}×{roi.h}px</span>
              <button onClick={clearROI} className="text-[9px] font-mono text-msi-muted hover:text-msi-red transition-colors">×</button>
            </div>
          ) : (
            <span className="text-[8px] font-mono text-msi-muted/40">Full image</span>
          )}
          <span className="text-[7px] font-mono text-msi-muted/40">drag preview to select ROI</span>
        </div>

        {/* Python backend status */}
        <div className="bg-msi-bg px-4 py-2.5 flex flex-col gap-1 justify-center">
          <div className="flex items-center gap-1.5">
            <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${ready ? 'bg-green-500' : 'bg-msi-muted/30 animate-pulse'}`} />
            <span className={`text-[8px] font-mono ${ready ? 'text-green-400' : 'text-msi-muted/50'}`}>
              {ready ? 'Python backend ready' : 'Connecting to backend…'}
            </span>
          </div>
          {hasSoilResult && soil?.pls_available && (
            <span className="text-[7px] font-mono text-green-400/60">● OSSL PLS models active</span>
          )}
        </div>

        {/* Analyse + Export buttons */}
        <div className="ml-auto bg-msi-bg px-4 py-2.5 flex items-center gap-2">
          {error && (
            <span className="text-[8px] font-mono text-red-400 max-w-[180px] truncate">{error}</span>
          )}

          {/* Export dropdown */}
          <div className="relative">
            <button
              onClick={(e) => { e.stopPropagation(); setExportMenu((v) => !v); }}
              disabled={!hasSoilResult || exporting}
              className="px-3 py-1.5 text-[9px] font-mono uppercase tracking-widest border border-msi-border text-msi-muted hover:border-msi-text hover:text-msi-text transition-colors disabled:opacity-30 disabled:cursor-not-allowed flex items-center gap-1.5"
            >
              {exporting ? (
                <span className="w-2 h-2 border border-msi-muted border-t-transparent rounded-full animate-spin" />
              ) : (
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                  <polyline points="7 10 12 15 17 10"/>
                  <line x1="12" y1="15" x2="12" y2="3"/>
                </svg>
              )}
              Export
              <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <polyline points="6 9 12 15 18 9"/>
              </svg>
            </button>
            {exportMenu && (
              <>
                {/* Backdrop — closes menu on outside click */}
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setExportMenu(false)}
                />
                <div className="absolute right-0 top-full mt-1 z-50 bg-msi-surface border border-msi-border rounded shadow-xl w-44 flex flex-col overflow-hidden">
                  <button
                    onClick={handleExportPNG}
                    className="flex items-center gap-2 px-3 py-2.5 text-[9px] font-mono text-msi-text hover:bg-msi-accent/15 hover:text-msi-accent transition-colors text-left"
                  >
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <rect x="3" y="3" width="18" height="18" rx="2"/>
                      <circle cx="8.5" cy="8.5" r="1.5"/>
                      <polyline points="21 15 16 10 5 21"/>
                    </svg>
                    PNG — Charts
                  </button>
                  <button
                    onClick={handleExportCSV}
                    className="flex items-center gap-2 px-3 py-2.5 text-[9px] font-mono text-msi-text hover:bg-msi-accent/15 hover:text-msi-accent transition-colors text-left"
                  >
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                      <polyline points="14 2 14 8 20 8"/>
                      <line x1="16" y1="13" x2="8" y2="13"/>
                      <line x1="16" y1="17" x2="8" y2="17"/>
                      <polyline points="10 9 9 9 8 9"/>
                    </svg>
                    CSV — Data
                  </button>
                </div>
              </>
            )}
          </div>

          <button
            onClick={handleAnalyse}
            disabled={!ready || !hasFrames || loading}
            className="px-4 py-1.5 text-[9px] font-mono uppercase tracking-widest border border-amber-500 text-amber-400 hover:bg-amber-500 hover:text-black transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2"
          >
            {loading ? (
              <>
                <span className="w-2 h-2 border border-amber-400 border-t-transparent rounded-full animate-spin" />
                Analysing…
              </>
            ) : '▶ Run Analysis'}
          </button>
        </div>
      </div>

      {/* ── Body ───────────────────────────────────────────────────────────── */}
      {!hasFrames ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-3 text-msi-muted/30">
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="0.8">
            <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>
            <polyline points="9 22 9 12 15 12 15 22"/>
          </svg>
          <span className="text-[10px] font-mono">No frames captured. Run capture pipeline first.</span>
        </div>
      ) : (
        <div className="flex flex-1 overflow-hidden gap-px bg-msi-border">

          {/* ── Left: band preview + index maps ─────────────────────────── */}
          <div className="w-72 flex-shrink-0 bg-msi-bg overflow-y-auto flex flex-col divide-y divide-msi-border">

            {/* Band preview with ROI selector */}
            <div className="p-3 flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Band Preview / ROI</span>
                {roi && (
                  <button onClick={clearROI} className="text-[8px] font-mono text-orange-400 hover:text-msi-red transition-colors">
                    clear ×
                  </button>
                )}
              </div>
              <div
                ref={previewRef}
                className="relative w-full bg-black rounded overflow-hidden"
                style={{ height: 100, cursor: 'crosshair' }}
                onMouseDown={roiHandlers.onMouseDown}
              >
                {capturedFrames[0] && (
                  <img
                    src={capturedFrames[0].dataUrl}
                    className="absolute inset-0 w-full h-full object-contain"
                    style={{ filter: 'grayscale(1) contrast(1.1)', imageRendering: 'pixelated' }}
                    alt="preview"
                  />
                )}
                <canvas
                  ref={roiOverlayRef}
                  className="absolute inset-0 w-full h-full pointer-events-none"
                  style={{ zIndex: 10 }}
                />
              </div>
              {roi && (
                <span className="text-[7px] font-mono text-orange-400/70">
                  Analysis scoped to ROI — {roi.w}×{roi.h}px
                </span>
              )}
            </div>

            {/* Soil index maps */}
            <div className="p-3 flex flex-col gap-3">
              <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Soil Index Maps</span>
              <div className="grid grid-cols-2 gap-2">
                {SOIL_INDEX_MAPS.map((m, i) => (
                  <SoilIndexMap
                    key={m.key}
                    bandData={bandData}
                    imgW={imgW}
                    imgH={imgH}
                    indexKey={m.key}
                    label={m.label}
                    colorLo={m.colorLo}
                    colorHi={m.colorHi}
                    canvasRef={indexCanvasRefs.current[i]}
                  />
                ))}
              </div>
            </div>

            {/* Spectral signature */}
            <div className="p-3">
              <SpectrumBars
                spectrum={spectrum}
                label={roi ? 'ROI Mean Spectrum' : 'Scene Mean Spectrum'}
              />
            </div>

          </div>

          {/* ── Center: main scorecard ───────────────────────────────────── */}
          <div className="flex-1 bg-msi-bg overflow-y-auto flex flex-col divide-y divide-msi-border">

            {/* Radar + model status */}
            <div className="p-4 flex gap-4 items-start">
              <div className="flex flex-col gap-2 shrink-0 items-center">
                <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Soil Profile</span>
                {hasSoilResult ? (
                  <SoilRadar soil={soil!} canvasRef={radarCanvasRef} />
                ) : (
                  <div className="w-44 h-44 rounded-full border border-msi-border flex items-center justify-center">
                    <span className="text-[8px] font-mono text-msi-muted/30 text-center px-4">
                      Run analysis to generate profile
                    </span>
                  </div>
                )}
              </div>

              <div className="flex-1 flex flex-col gap-3">
                <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Model Summary</span>

                {hasSoilResult ? (
                  <div className="flex flex-col gap-2">
                    {/* PLS availability */}
                    <div className={`flex items-center gap-2 px-3 py-2 rounded border ${
                      soil!.pls_available
                        ? 'border-green-500/30 bg-green-500/5'
                        : 'border-msi-border bg-msi-surface'
                    }`}>
                      <span className={`w-2 h-2 rounded-full flex-shrink-0 ${soil!.pls_available ? 'bg-green-500' : 'bg-msi-muted/30'}`} />
                      <div className="flex flex-col">
                        <span className={`text-[9px] font-mono font-semibold ${soil!.pls_available ? 'text-green-400' : 'text-msi-muted'}`}>
                          {soil!.pls_available ? 'OSSL PLS Models Active' : 'Heuristic Fallback'}
                        </span>
                        <span className="text-[7px] font-mono text-msi-muted/50">
                          {soil!.pls_available
                            ? 'Trained on 64k+ OSSL soil samples · 5-band interpolation'
                            : 'Run: cd python && uv run python train_soil_models.py'}
                        </span>
                      </div>
                    </div>

                    {/* Per-model R² table */}
                    {soil!.pls_available && Object.keys(modelR2).length > 0 && (
                      <div className="flex flex-col gap-1">
                        <span className="text-[8px] font-mono text-msi-muted/60 uppercase tracking-wider">Cross-Validation R² (OSSL 5-fold)</span>
                        <div className="grid grid-cols-2 gap-1">
                          {Object.entries(modelR2).map(([k, r2]) => {
                            const label = k.replace(/_/g, ' ').replace(' pct', ' %');
                            const color = r2 >= 0.6 ? 'text-green-400' : r2 >= 0.35 ? 'text-amber-400' : 'text-red-400';
                            const note  = r2 < 0.35 ? '(needs SWIR)' : r2 < 0.6 ? '(moderate)' : '(good)';
                            return (
                              <div key={k} className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-msi-surface border border-msi-border">
                                <span className="text-[8px] font-mono text-msi-muted capitalize">{label}</span>
                                <div className="flex items-center gap-1">
                                  <span className={`text-[8px] font-mono font-semibold ${color}`}>{r2.toFixed(3)}</span>
                                  <span className="text-[6px] font-mono text-msi-muted/40">{note}</span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                        <span className="text-[7px] font-mono text-msi-muted/30 leading-relaxed mt-1">
                          Low R² for texture/pH is a physical limitation — those properties respond
                          primarily to SWIR bands (1400–2500nm) not present in this 5-band system.
                        </span>
                      </div>
                    )}

                    {/* Texture + sample mode */}
                    <div className="flex items-center gap-3 flex-wrap">
                      <div className="flex items-center gap-2">
                        <span className="text-[8px] font-mono text-msi-muted/60">Texture:</span>
                        <TextureChip texture={soil!.texture_class} />
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-[8px] font-mono text-msi-muted/60">Sample mode:</span>
                        <span className="text-[8px] font-mono text-amber-400 capitalize">
                          {result?.sample_mode ?? '—'}
                        </span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col gap-2 text-msi-muted/40">
                    <span className="text-[9px] font-mono">
                      Click <span className="text-amber-400">▶ Run Analysis</span> to send frames to the Python backend and get PLS-calibrated soil estimates.
                    </span>
                    <span className="text-[8px] font-mono leading-relaxed">
                      The backend uses models trained on 64,000+ OSSL soil samples
                      covering organic carbon, pH, clay, sand, and total carbon.
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Scorecard */}
            {hasSoilResult && (
              <div className="p-4">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Property Estimates</span>
                  {roi && (
                    <span className="text-[7px] font-mono text-orange-400/80 border border-orange-500/30 px-1.5 py-0.5 rounded">
                      ROI scoped
                    </span>
                  )}
                </div>
                <SoilScorecard soil={soil!} modelR2={modelR2} />
              </div>
            )}
          </div>

          {/* ── Right: band stats + history ──────────────────────────────── */}
          <div className="w-60 flex-shrink-0 bg-msi-bg overflow-y-auto flex flex-col divide-y divide-msi-border">

            {/* Per-band mean reflectance */}
            <div className="p-3 flex flex-col gap-2">
              <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Band Reflectance</span>
              {spectrum && BAND_ORDER.filter((b) => b in spectrum).map((band) => {
                const val = spectrum[band];
                return (
                  <div key={band} className="flex items-center gap-2">
                    <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: BAND_COLORS[band] }} />
                    <span className="text-[8px] font-mono text-msi-muted uppercase w-8">{band}</span>
                    <span className="text-[7px] font-mono text-msi-muted/40 w-8">{BAND_NM[band]}nm</span>
                    <div className="flex-1 h-1.5 bg-msi-border rounded-sm overflow-hidden">
                      <div className="h-full rounded-sm" style={{ width: `${val*100}%`, backgroundColor: BAND_COLORS[band] }} />
                    </div>
                    <span className="text-[8px] font-mono text-msi-text w-10 text-right">{(val*100).toFixed(1)}%</span>
                  </div>
                );
              })}
              {!spectrum && (
                <span className="text-[8px] font-mono text-msi-muted/30">No frames loaded</span>
              )}
            </div>

            {/* OSSL dataset info */}
            <div className="p-3 flex flex-col gap-2">
              <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Dataset Info</span>
              <div className="flex flex-col gap-1.5">
                {[
                  { label: 'Source', value: 'OSSL VisNIR' },
                  { label: 'Samples', value: '64,644' },
                  { label: 'Wavelengths', value: '350–2500nm' },
                  { label: 'Step', value: '2nm' },
                  { label: 'Normalisation', value: 'SNV' },
                  { label: 'Method', value: 'PLSRegression' },
                  { label: 'Validation', value: '5-fold CV' },
                  { label: 'MSI bands', value: '5 (interpolated)' },
                ].map(({ label, value }) => (
                  <div key={label} className="flex items-center justify-between">
                    <span className="text-[7px] font-mono text-msi-muted/50">{label}</span>
                    <span className="text-[7px] font-mono text-msi-text">{value}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Quick interpretation guide */}
            <div className="p-3 flex flex-col gap-2">
              <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Interpretation</span>
              <div className="flex flex-col gap-1.5">
                {[
                  { label: 'OC > 3%',     desc: 'Rich organic soil',     color: 'text-green-400' },
                  { label: 'OC < 1%',     desc: 'Depleted soil',         color: 'text-red-400' },
                  { label: 'pH 6–7',      desc: 'Optimal for crops',     color: 'text-green-400' },
                  { label: 'pH < 5.5',    desc: 'Acidic — needs lime',   color: 'text-amber-400' },
                  { label: 'pH > 7.5',    desc: 'Alkaline soil',         color: 'text-amber-400' },
                  { label: 'Clay > 40%',  desc: 'Heavy clay texture',    color: 'text-orange-400' },
                  { label: 'Sand > 70%',  desc: 'Sandy — low retention', color: 'text-yellow-400' },
                  { label: 'Fe > 0.5',    desc: 'High iron oxidation',   color: 'text-red-400' },
                ].map(({ label, desc, color }) => (
                  <div key={label} className="flex items-start gap-2">
                    <span className={`text-[7px] font-mono font-semibold shrink-0 ${color}`}>{label}</span>
                    <span className="text-[7px] font-mono text-msi-muted/50 leading-tight">{desc}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Band capture status */}
            <div className="p-3 flex flex-col gap-2">
              <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Captured Frames</span>
              {capturedFrames.map((f) => (
                <div key={f.band} className="flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-green-500 shrink-0" />
                  <span className="text-[8px] font-mono text-msi-text uppercase w-10">{f.band}</span>
                  <span className="text-[7px] font-mono text-msi-muted/40">{BAND_NM[f.band] ?? f.wavelengthNm}nm</span>
                  <span className="text-[7px] font-mono text-msi-muted/30 ml-auto">{f.width}×{f.height}</span>
                </div>
              ))}
            </div>

          </div>
        </div>
      )}
    </div>
  );
};

export default SoilAnalysisPage;
