import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { useCameraStore } from '../../stores/camera.store';
import type { CapturedFrameDTO } from '../../../shared/types/camera.types';
import {
  BAND_NM, BAND_COLORS, BAND_ORDER,
  BandData, IndexDef, INDICES,
  getLum,
  computeStats, SceneStats,
  classifyMaterial, inferFunctionalGroups,
  cosineSim,
  type Rect,
} from '../../utils/spectral';
import { useROI } from '../../hooks/use_roi';

// ── Types ─────────────────────────────────────────────────────────────────────

interface BandStats extends SceneStats {
  median:    number;
  p25:       number;
  p75:       number;
  histogram: number[]; // 32 buckets 0-255
}

// ── Extract ROI pixel slices from BandData ────────────────────────────────────

function sliceBandDataToROI(bandData: BandData, roi: Rect, imgW: number): BandData {
  const roiN = roi.w * roi.h;
  if (roiN <= 0) return bandData;
  const result: BandData = new Map();
  for (const [band, lum] of bandData) {
    const slice = new Float32Array(roiN);
    let si = 0;
    for (let ry = roi.y; ry < roi.y + roi.h; ry++) {
      for (let rx = roi.x; rx < roi.x + roi.w; rx++) {
        slice[si++] = lum[ry * imgW + rx] ?? 0;
      }
    }
    result.set(band, slice);
  }
  return result;
}

// ── Compute full stats with percentiles + histogram ───────────────────────────

function computeFullStats(lum: Float32Array, band: string): BandStats {
  const sorted = Float32Array.from(lum).sort();
  const n = sorted.length;
  const p25 = sorted[Math.floor(n * 0.25)];
  const median = sorted[Math.floor(n * 0.5)];
  const p75 = sorted[Math.floor(n * 0.75)];

  const BINS = 32;
  const histogram = new Array(BINS).fill(0);
  for (let i = 0; i < n; i++) {
    const bin = Math.min(BINS - 1, Math.floor((sorted[i] / 255) * BINS));
    histogram[bin]++;
  }
  // normalize to 0-1
  const hmax = Math.max(...histogram);
  const normHist = histogram.map((v) => (hmax > 0 ? v / hmax : 0));

  const base = computeStats(lum);
  return { band, ...base, median, p25, p75, histogram: normHist };
}

// ── Color helpers ─────────────────────────────────────────────────────────────

function hexToRgb(hex: string): [number, number, number] {
  const v = parseInt(hex.replace('#', ''), 16);
  return [(v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];
}

// ── Histogram Chart ───────────────────────────────────────────────────────────

const HistogramChart: React.FC<{ stats: BandStats[] }> = ({ stats }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const BINS = 32;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || stats.length === 0) return;
    const W = canvas.width  = canvas.offsetWidth  || 400;
    const H = canvas.height = canvas.offsetHeight || 160;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, W, H);

    // background grid
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.lineWidth = 0.5;
    for (let i = 0; i <= 4; i++) {
      const y = H - (i / 4) * H;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }
    for (let i = 0; i <= BINS; i++) {
      const x = (i / BINS) * W;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }

    // bars per band (overlaid)
    const binW = W / BINS;
    for (const s of stats) {
      const [r, g, b] = hexToRgb(BAND_COLORS[s.band] ?? '#888');
      ctx.fillStyle = `rgba(${r},${g},${b},0.35)`;
      for (let i = 0; i < BINS; i++) {
        const barH = s.histogram[i] * H;
        ctx.fillRect(i * binW, H - barH, binW - 1, barH);
      }
    }

    // legend lines (mean per band)
    for (const s of stats) {
      const [r, g, b] = hexToRgb(BAND_COLORS[s.band] ?? '#888');
      ctx.strokeStyle = `rgba(${r},${g},${b},0.9)`;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 3]);
      const mx = (s.mean / 255) * W;
      ctx.beginPath(); ctx.moveTo(mx, 0); ctx.lineTo(mx, H); ctx.stroke();
      ctx.setLineDash([]);
    }

    // x-axis labels
    ctx.fillStyle = 'rgba(255,255,255,0.3)';
    ctx.font = '8px monospace';
    ctx.textBaseline = 'bottom';
    for (const v of [0, 64, 128, 192, 255]) {
      ctx.fillText(String(v), (v / 255) * W + 2, H - 1);
    }
  }, [stats]);

  return (
    <canvas
      ref={ref}
      className="w-full rounded"
      style={{ height: 160 }}
    />
  );
};

// ── Spider / Radar Chart ──────────────────────────────────────────────────────

const RadarChart: React.FC<{
  meanSpec: Record<string, number>;
  indices:  Record<string, number>;
}> = ({ meanSpec, indices }) => {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const S = 200;
    canvas.width = S; canvas.height = S;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, S, S);

    const cx = S / 2, cy = S / 2, R = S * 0.38;

    // Axes: bands + top 3 index values normalized
    const axes: { label: string; value: number; color: string }[] = [
      ...BAND_ORDER.filter((b) => b in meanSpec).map((b) => ({
        label: b, value: meanSpec[b], color: BAND_COLORS[b] ?? '#888',
      })),
    ];
    if (axes.length === 0) return;

    const N = axes.length;
    const angle = (i: number) => (i / N) * Math.PI * 2 - Math.PI / 2;

    // Grid rings
    for (let ring = 1; ring <= 4; ring++) {
      const r = (ring / 4) * R;
      ctx.beginPath();
      for (let i = 0; i <= N; i++) {
        const a = angle(i % N);
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 0.5;
      ctx.stroke();
    }

    // Spokes
    for (let i = 0; i < N; i++) {
      const a = angle(i);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 0.5;
      ctx.stroke();
    }

    // Data polygon
    ctx.beginPath();
    for (let i = 0; i < N; i++) {
      const a = angle(i);
      const v = axes[i].value;
      const x = cx + Math.cos(a) * R * v;
      const y = cy + Math.sin(a) * R * v;
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(14, 165, 233, 0.18)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(14, 165, 233, 0.8)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Dots per axis with band color
    for (let i = 0; i < N; i++) {
      const a = angle(i);
      const v = axes[i].value;
      const x = cx + Math.cos(a) * R * v;
      const y = cy + Math.sin(a) * R * v;
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fillStyle = axes[i].color;
      ctx.fill();
    }

    // Labels
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.font = 'bold 9px monospace';
    for (let i = 0; i < N; i++) {
      const a = angle(i);
      const lx = cx + Math.cos(a) * (R + 14);
      const ly = cy + Math.sin(a) * (R + 14);
      ctx.fillStyle = axes[i].color;
      ctx.fillText(axes[i].label.toUpperCase(), lx, ly);
    }
  }, [meanSpec, indices]);

  return <canvas ref={ref} className="rounded" style={{ width: 200, height: 200 }} />;
};

// ── Correlation Heatmap ───────────────────────────────────────────────────────

const CorrelationHeatmap: React.FC<{ bandData: BandData }> = ({ bandData }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const bands = BAND_ORDER.filter((b) => bandData.has(b));

  const corr = useMemo(() => {
    const matrix: number[][] = [];
    for (const ba of bands) {
      const row: number[] = [];
      const a = bandData.get(ba)!;
      for (const bb of bands) {
        const b = bandData.get(bb)!;
        const an = Array.from(a).map((v) => v / 255);
        const bn = Array.from(b).map((v) => v / 255);
        row.push(cosineSim(an, bn));
      }
      matrix.push(row);
    }
    return matrix;
  }, [bandData, bands]);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || bands.length === 0) return;
    const CELL = 40;
    const PAD  = 28;
    const S    = bands.length * CELL + PAD;
    canvas.width = S; canvas.height = S;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, S, S);

    for (let i = 0; i < bands.length; i++) {
      for (let j = 0; j < bands.length; j++) {
        const v = corr[i][j]; // 0-1
        const t = (v - 0.5) / 0.5; // remap 0.5-1 to 0-1 (spectral data is always positive)
        const tc = Math.max(0, Math.min(1, t));
        const r = Math.round(14 + tc * (56 - 14));
        const g = Math.round(165 + tc * (239 - 165));
        const b = Math.round(233 * (1 - tc * 0.5));
        ctx.fillStyle = `rgba(${r},${g},${b},${0.3 + tc * 0.7})`;
        ctx.fillRect(PAD + j * CELL, i * CELL, CELL - 1, CELL - 1);

        ctx.fillStyle = tc > 0.6 ? '#000' : 'rgba(255,255,255,0.8)';
        ctx.font = '8px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(v.toFixed(2), PAD + j * CELL + CELL / 2, i * CELL + CELL / 2);
      }
    }

    // band labels rows
    ctx.font = 'bold 8px monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < bands.length; i++) {
      ctx.fillStyle = BAND_COLORS[bands[i]] ?? '#888';
      ctx.fillText(bands[i].toUpperCase(), PAD - 4, i * CELL + CELL / 2);
    }
    // band labels cols
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    for (let j = 0; j < bands.length; j++) {
      ctx.fillStyle = BAND_COLORS[bands[j]] ?? '#888';
      ctx.fillText(bands[j].toUpperCase(), PAD + j * CELL + CELL / 2, bands.length * CELL - 1);
    }
  }, [corr, bands]);

  if (bands.length < 2) {
    return (
      <div className="flex items-center justify-center h-20 text-[8px] font-mono text-msi-muted/40">
        Need ≥2 bands for correlation
      </div>
    );
  }
  return <canvas ref={ref} className="rounded" style={{ imageRendering: 'pixelated' }} />;
};

// ── Spectral Curve (line chart) ───────────────────────────────────────────────

const SpectralCurveChart: React.FC<{
  stats:   BandStats[];
  history: { label: string; values: Record<string, number> }[];
}> = ({ stats, history }) => {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || stats.length === 0) return;
    const W = canvas.width  = canvas.offsetWidth  || 400;
    const H = canvas.height = canvas.offsetHeight || 140;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, W, H);

    const PAD_L = 28, PAD_R = 8, PAD_T = 8, PAD_B = 20;
    const cW = W - PAD_L - PAD_R;
    const cH = H - PAD_T - PAD_B;

    const nms    = stats.map((s) => BAND_NM[s.band] ?? 0).sort((a, b) => a - b);
    const minNm  = Math.min(...nms);
    const maxNm  = Math.max(...nms);
    const nmRange = maxNm - minNm || 1;
    const xOf = (nm: number) => PAD_L + ((nm - minNm) / nmRange) * cW;
    const yOf = (v: number)  => PAD_T + (1 - v / 255) * cH;

    // Grid
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 0.5;
    for (let i = 0; i <= 4; i++) {
      const y = PAD_T + (i / 4) * cH;
      ctx.beginPath(); ctx.moveTo(PAD_L, y); ctx.lineTo(W - PAD_R, y); ctx.stroke();
    }

    // Y labels
    ctx.fillStyle = 'rgba(255,255,255,0.3)';
    ctx.font = '7px monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const v of [0, 64, 128, 192, 255]) {
      ctx.fillText(String(v), PAD_L - 3, yOf(v));
    }

    // X labels (nm)
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const s of stats) {
      const nm = BAND_NM[s.band] ?? 0;
      ctx.fillStyle = BAND_COLORS[s.band] ?? '#888';
      ctx.fillText(`${nm}`, xOf(nm), H - PAD_B + 3);
    }

    // IQR bands (shaded)
    const sortedStats = [...stats].sort((a, b) => (BAND_NM[a.band] ?? 0) - (BAND_NM[b.band] ?? 0));
    ctx.beginPath();
    for (let i = 0; i < sortedStats.length; i++) {
      const nm = BAND_NM[sortedStats[i].band] ?? 0;
      const x = xOf(nm);
      i === 0 ? ctx.moveTo(x, yOf(sortedStats[i].p75)) : ctx.lineTo(x, yOf(sortedStats[i].p75));
    }
    for (let i = sortedStats.length - 1; i >= 0; i--) {
      const nm = BAND_NM[sortedStats[i].band] ?? 0;
      ctx.lineTo(xOf(nm), yOf(sortedStats[i].p25));
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(14,165,233,0.10)';
    ctx.fill();

    // Mean line
    ctx.beginPath();
    for (let i = 0; i < sortedStats.length; i++) {
      const nm = BAND_NM[sortedStats[i].band] ?? 0;
      const x = xOf(nm);
      i === 0 ? ctx.moveTo(x, yOf(sortedStats[i].mean)) : ctx.lineTo(x, yOf(sortedStats[i].mean));
    }
    ctx.strokeStyle = 'rgba(14,165,233,0.9)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Median dots
    for (const s of sortedStats) {
      const nm = BAND_NM[s.band] ?? 0;
      ctx.beginPath();
      ctx.arc(xOf(nm), yOf(s.median), 3.5, 0, Math.PI * 2);
      ctx.fillStyle = BAND_COLORS[s.band] ?? '#888';
      ctx.fill();
    }

    // History traces (ghost lines)
    for (const h of history.slice(-3)) {
      const hStats = [...stats].sort((a, b) => (BAND_NM[a.band] ?? 0) - (BAND_NM[b.band] ?? 0));
      ctx.beginPath();
      let first = true;
      for (const s of hStats) {
        if (!(s.band in h.values)) continue;
        const nm = BAND_NM[s.band] ?? 0;
        const v  = h.values[s.band];
        first ? ctx.moveTo(xOf(nm), yOf(v)) : ctx.lineTo(xOf(nm), yOf(v));
        first = false;
      }
      ctx.strokeStyle = 'rgba(255,255,255,0.15)';
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }, [stats, history]);

  return (
    <canvas
      ref={ref}
      className="w-full rounded"
      style={{ height: 140 }}
    />
  );
};

// ── Index bar chart ───────────────────────────────────────────────────────────

const IndexBarChart: React.FC<{ values: Record<string, number>; available: IndexDef[] }> = ({ values, available }) => {
  if (available.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5">
      {available.map((idx) => {
        const v   = values[idx.key] ?? 0;
        const [lo, hi] = idx.range;
        const pct = Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100));
        return (
          <div key={idx.key} className="flex items-center gap-2">
            <span className="text-[8px] font-mono text-msi-muted w-10 shrink-0 uppercase">{idx.abbr}</span>
            <div className="flex-1 h-2 bg-msi-border rounded-sm overflow-hidden">
              <div
                className="h-full rounded-sm transition-all"
                style={{
                  width: `${pct}%`,
                  background: `linear-gradient(90deg, ${idx.colorLow}, ${idx.colorHigh})`,
                }}
              />
            </div>
            <span className="text-[8px] font-mono text-msi-text w-12 text-right shrink-0">
              {v.toFixed(3)}
            </span>
          </div>
        );
      })}
    </div>
  );
};

// ── Material radar (cosine) ───────────────────────────────────────────────────

const MaterialMatchChart: React.FC<{ meanSpec: Record<string, number> }> = ({ meanSpec }) => {
  const results = useMemo(() => classifyMaterial(meanSpec).slice(0, 8), [meanSpec]);
  if (results.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      {results.map((r, i) => (
        <div key={r.material.name} className="flex items-center gap-2">
          <span className="text-[7px] font-mono text-msi-muted/50 w-3">{i + 1}</span>
          <div className="flex-1 h-2 bg-msi-border rounded-sm overflow-hidden">
            <div
              className="h-full rounded-sm"
              style={{
                width: `${r.score * 100}%`,
                backgroundColor: i === 0 ? '#0ea5e9' : 'rgba(255,255,255,0.25)',
              }}
            />
          </div>
          <span className="text-[8px] font-mono text-msi-muted flex-[2] leading-tight truncate">
            {r.material.name}
          </span>
          <span className="text-[8px] font-mono text-msi-text w-8 text-right shrink-0">
            {(r.score * 100).toFixed(0)}%
          </span>
        </div>
      ))}
    </div>
  );
};

// ── Export engine ─────────────────────────────────────────────────────────────

function buildCSV(
  stats: BandStats[],
  indexValues: Record<string, number>,
  available: IndexDef[],
  meanSpec: Record<string, number>,
): string {
  const lines: string[] = [];
  lines.push('# Atomos Multispectral Analysis Export');
  lines.push(`# Generated: ${new Date().toISOString()}`);
  lines.push('');
  lines.push('## Band Statistics');
  lines.push('Band,Wavelength_nm,Mean,Median,StdDev,P25,P75,Min,Max');
  for (const s of stats) {
    lines.push(`${s.band},${BAND_NM[s.band] ?? ''},${s.mean.toFixed(4)},${s.median.toFixed(4)},${s.stddev.toFixed(4)},${s.p25.toFixed(4)},${s.p75.toFixed(4)},${s.min.toFixed(4)},${s.max.toFixed(4)}`);
  }
  lines.push('');
  lines.push('## Spectral Indices');
  lines.push('Index,Abbreviation,Value,Range_Lo,Range_Hi');
  for (const idx of available) {
    const v = indexValues[idx.key] ?? 0;
    lines.push(`${idx.name},${idx.abbr},${v.toFixed(6)},${idx.range[0]},${idx.range[1]}`);
  }
  lines.push('');
  lines.push('## Mean Spectrum (normalized 0-1)');
  lines.push('Band,Wavelength_nm,Mean_Normalized');
  for (const [band, v] of Object.entries(meanSpec)) {
    lines.push(`${band},${BAND_NM[band] ?? ''},${v.toFixed(6)}`);
  }
  return lines.join('\n');
}

function buildJSON(
  frames: CapturedFrameDTO[],
  stats: BandStats[],
  indexValues: Record<string, number>,
  available: IndexDef[],
  meanSpec: Record<string, number>,
  groups: ReturnType<typeof inferFunctionalGroups>,
  matches: ReturnType<typeof classifyMaterial>,
): object {
  return {
    meta: {
      generated: new Date().toISOString(),
      software: 'Atomos MSI',
      frameCount: frames.length,
      resolution: frames[0] ? `${frames[0].width}x${frames[0].height}` : null,
      bands: frames.map((f) => ({ band: f.band, wavelengthNm: f.wavelengthNm, timestamp: f.timestamp })),
    },
    bandStatistics: stats.map((s) => ({
      band: s.band,
      wavelengthNm: BAND_NM[s.band] ?? null,
      mean: s.mean,
      median: s.median,
      stddev: s.stddev,
      p25: s.p25,
      p75: s.p75,
      min: s.min,
      max: s.max,
      meanNormalized: meanSpec[s.band] ?? 0,
    })),
    spectralIndices: available.map((idx) => ({
      key: idx.key,
      name: idx.name,
      abbr: idx.abbr,
      value: indexValues[idx.key] ?? 0,
      range: idx.range,
      requires: idx.requires,
    })),
    materialClassification: matches.slice(0, 6).map((m) => ({
      material: m.material.name,
      description: m.material.desc,
      similarity: m.score,
    })),
    functionalGroups: groups.map((g) => ({
      name: g.name,
      formula: g.formula,
      confidence: g.confidence,
    })),
  };
}

function buildHTMLReport(
  frames: CapturedFrameDTO[],
  stats: BandStats[],
  indexValues: Record<string, number>,
  available: IndexDef[],
  meanSpec: Record<string, number>,
  groups: ReturnType<typeof inferFunctionalGroups>,
  matches: ReturnType<typeof classifyMaterial>,
): string {
  const bandRows = stats.map((s) =>
    `<tr>
      <td>${s.band}</td>
      <td>${BAND_NM[s.band] ?? '—'}nm</td>
      <td>${s.mean.toFixed(2)}</td>
      <td>${s.median.toFixed(2)}</td>
      <td>±${s.stddev.toFixed(2)}</td>
      <td>${s.p25.toFixed(1)} – ${s.p75.toFixed(1)}</td>
      <td>${s.min.toFixed(0)} – ${s.max.toFixed(0)}</td>
    </tr>`
  ).join('\n');

  const idxRows = available.map((idx) => {
    const v = indexValues[idx.key] ?? 0;
    const [lo, hi] = idx.range;
    const pct = Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100));
    return `<tr>
      <td><strong>${idx.abbr}</strong></td>
      <td>${idx.name}</td>
      <td>${v.toFixed(4)}</td>
      <td>${lo} – ${hi}</td>
      <td><div class="bar"><div class="bar-fill" style="width:${pct}%"></div></div></td>
    </tr>`;
  }).join('\n');

  const matRows = matches.slice(0, 6).map((m, i) =>
    `<tr>
      <td>${i + 1}</td>
      <td>${m.material.name}</td>
      <td>${m.material.desc}</td>
      <td>${(m.score * 100).toFixed(1)}%</td>
    </tr>`
  ).join('\n');

  const grpRows = groups.map((g) =>
    `<tr>
      <td>${g.name}</td>
      <td><code>${g.formula}</code></td>
      <td class="conf-${g.confidence}">${g.confidence.toUpperCase()}</td>
    </tr>`
  ).join('\n');

  const spectrumBars = BAND_ORDER.filter((b) => b in meanSpec).map((b) => {
    const v = (meanSpec[b] * 100).toFixed(1);
    return `<div class="spec-row">
      <span class="spec-band" style="color:${BAND_COLORS[b]}">${b.toUpperCase()}</span>
      <span class="spec-nm">${BAND_NM[b]}nm</span>
      <div class="spec-bar-wrap"><div class="spec-bar" style="width:${v}%;background:${BAND_COLORS[b]}"></div></div>
      <span class="spec-val">${v}%</span>
    </div>`;
  }).join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<title>Atomos MSI Report — ${new Date().toLocaleDateString()}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{font-family:'Courier New',monospace;background:#0f0f13;color:#d1d5db;padding:32px;max-width:960px;margin:0 auto}
  h1{font-size:20px;color:#0ea5e9;margin-bottom:4px;letter-spacing:.08em;text-transform:uppercase}
  .meta{font-size:10px;color:#6b7280;margin-bottom:32px}
  h2{font-size:11px;color:#9ca3af;text-transform:uppercase;letter-spacing:.12em;margin:28px 0 10px;border-bottom:1px solid #1f2937;padding-bottom:4px}
  table{width:100%;border-collapse:collapse;font-size:11px;margin-bottom:8px}
  th{text-align:left;padding:4px 8px;color:#6b7280;border-bottom:1px solid #1f2937;font-weight:normal}
  td{padding:4px 8px;border-bottom:1px solid #111827;vertical-align:middle}
  tr:hover td{background:#111827}
  .bar{width:100px;height:6px;background:#1f2937;border-radius:3px;overflow:hidden}
  .bar-fill{height:100%;background:linear-gradient(90deg,#0ea5e9,#38bdf8);border-radius:3px}
  .spec-row{display:flex;align-items:center;gap:8px;margin-bottom:4px}
  .spec-band{font-weight:bold;width:40px;font-size:10px}
  .spec-nm{color:#6b7280;font-size:9px;width:44px}
  .spec-bar-wrap{flex:1;height:8px;background:#1f2937;border-radius:4px;overflow:hidden}
  .spec-bar{height:100%;border-radius:4px}
  .spec-val{color:#9ca3af;font-size:10px;width:36px;text-align:right}
  .conf-high{color:#22c55e} .conf-medium{color:#f59e0b} .conf-low{color:#6b7280}
  footer{margin-top:48px;font-size:9px;color:#374151;text-align:center}
  code{background:#1f2937;padding:1px 4px;border-radius:3px;font-size:10px}
</style>
</head>
<body>
<h1>Atomos MSI — Spectral Analysis Report</h1>
<div class="meta">
  Generated: ${new Date().toISOString()} &nbsp;|&nbsp;
  Frames: ${frames.length} &nbsp;|&nbsp;
  Resolution: ${frames[0]?.width ?? '?'}×${frames[0]?.height ?? '?'}px &nbsp;|&nbsp;
  Bands: ${frames.map((f) => f.band).join(', ')}
</div>

<h2>Spectral Signature (Scene Mean)</h2>
${spectrumBars}

<h2>Band Statistics</h2>
<table>
  <tr><th>Band</th><th>Wavelength</th><th>Mean</th><th>Median</th><th>StdDev</th><th>IQR</th><th>Range</th></tr>
  ${bandRows}
</table>

<h2>Spectral Indices</h2>
<table>
  <tr><th>Abbr</th><th>Name</th><th>Value</th><th>Range</th><th>Level</th></tr>
  ${idxRows}
</table>

<h2>Material Classification</h2>
<table>
  <tr><th>#</th><th>Material</th><th>Description</th><th>Similarity</th></tr>
  ${matRows}
</table>

<h2>Functional Groups Inferred</h2>
${groups.length === 0
  ? '<p style="color:#6b7280;font-size:11px">No functional groups detected above threshold.</p>'
  : `<table>
  <tr><th>Group</th><th>Formula</th><th>Confidence</th></tr>
  ${grpRows}
</table>`}

<footer>Atomos Multispectral Imaging System · report auto-generated</footer>
</body>
</html>`;
}

function downloadBlob(content: string, filename: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

// ── Band preview canvas (used as ROI selector) ────────────────────────────────

const BandPreviewCanvas: React.FC<{
  bandData: BandData | null;
  imgW: number;
  imgH: number;
  containerRef: React.RefObject<HTMLDivElement>;
  overlayRef: React.RefObject<HTMLCanvasElement>;
  onMouseDown: (e: React.MouseEvent) => void;
}> = ({ bandData, imgW, imgH, containerRef, overlayRef, onMouseDown }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !bandData || imgW === 0) return;
    // Draw first available band as grayscale
    const firstBand = BAND_ORDER.find((b) => bandData.has(b));
    if (!firstBand) return;
    const lum = bandData.get(firstBand)!;
    canvas.width  = imgW;
    canvas.height = imgH;
    const ctx = canvas.getContext('2d')!;
    const imageData = ctx.createImageData(imgW, imgH);
    for (let i = 0; i < lum.length; i++) {
      const v = lum[i];
      imageData.data[i * 4 + 0] = v;
      imageData.data[i * 4 + 1] = v;
      imageData.data[i * 4 + 2] = v;
      imageData.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(imageData, 0, 0);
  }, [bandData, imgW, imgH]);

  if (!bandData || imgW === 0) return null;

  return (
    <div
      ref={containerRef}
      className="relative w-full bg-black rounded overflow-hidden"
      style={{ height: 90, cursor: 'crosshair' }}
      onMouseDown={onMouseDown}
    >
      <canvas
        ref={canvasRef}
        className="absolute inset-0 w-full h-full object-contain"
        style={{ imageRendering: 'pixelated' }}
      />
      <canvas
        ref={overlayRef}
        className="absolute inset-0 w-full h-full pointer-events-none"
        style={{ zIndex: 10 }}
      />
    </div>
  );
};

// ── Main SpectralAnalysisPage ─────────────────────────────────────────────────

const SpectralAnalysisPage: React.FC = () => {
  const { capturedFrames } = useCameraStore();

  const orderedFrames = BAND_ORDER
    .map((b) => capturedFrames.find((f) => f.band === b))
    .filter(Boolean) as CapturedFrameDTO[];
  const extraFrames = capturedFrames.filter((f) => !BAND_ORDER.includes(f.band));
  const allFrames   = [...orderedFrames, ...extraFrames];

  const [bandData,      setBandData]      = useState<BandData | null>(null);
  const [imgW,          setImgW]          = useState(0);
  const [imgH,          setImgH]          = useState(0);
  // Full-image derived values (source of truth)
  const [fullStats,     setFullStats]     = useState<BandStats[]>([]);
  const [fullMeanSpec,  setFullMeanSpec]  = useState<Record<string, number>>({});
  const [fullIndexVals, setFullIndexVals] = useState<Record<string, number>>({});
  // Currently displayed (either full or ROI)
  const [stats,      setStats]      = useState<BandStats[]>([]);
  const [meanSpec,   setMeanSpec]   = useState<Record<string, number>>({});
  const [indexVals,  setIndexVals]  = useState<Record<string, number>>({});
  const [loading,    setLoading]    = useState(false);
  const [exporting,  setExporting]  = useState(false);
  const [exportMsg,  setExportMsg]  = useState<string | null>(null);

  // Spectral history for ghost traces
  const [history, setHistory] = useState<{ label: string; values: Record<string, number> }[]>([]);

  // ROI
  const previewContainerRef = useRef<HTMLDivElement>(null);
  const roiOverlayRef       = useRef<HTMLCanvasElement>(null);

  const { roi, handlers: roiHandlers, clearROI } = useROI(
    previewContainerRef,
    imgW,
    imgH,
    undefined,
    roiOverlayRef,
  );

  // Compute on new frames (full image)
  useEffect(() => {
    if (allFrames.length === 0) {
      setBandData(null); setImgW(0); setImgH(0);
      setFullStats([]); setFullMeanSpec({}); setFullIndexVals({});
      setStats([]); setMeanSpec({}); setIndexVals({});
      return;
    }
    let cancelled = false;
    setLoading(true);
    (async () => {
      const map: BandData = new Map();
      let W = 0, H = 0;
      for (const f of allFrames) {
        const lum = await getLum(f.dataUrl);
        map.set(f.band, lum);
        if (!W) {
          const img = new Image();
          await new Promise<void>((res) => { img.onload = () => res(); img.src = f.dataUrl; });
          W = img.naturalWidth; H = img.naturalHeight;
        }
      }
      if (cancelled) return;

      const fs: BandStats[] = [];
      const ms: Record<string, number> = {};
      for (const [band, lum] of map) {
        const s = computeFullStats(lum, band);
        fs.push(s);
        ms[band] = s.mean / 255;
      }

      // Compute all possible indices
      const n = map.values().next().value?.length ?? 0;
      const iv: Record<string, number> = {};
      for (const idx of INDICES) {
        if (!idx.requires.every((b) => map.has(b))) continue;
        const arr = idx.compute(map, n);
        let sum = 0;
        for (let i = 0; i < arr.length; i++) sum += arr[i];
        iv[idx.key] = n > 0 ? sum / n : 0;
      }

      if (cancelled) return;
      setBandData(map);
      setImgW(W); setImgH(H);
      setFullStats(fs);
      setFullMeanSpec(ms);
      setFullIndexVals(iv);
      setStats(fs);
      setMeanSpec(ms);
      setIndexVals(iv);

      // Push to history
      const snapshot: Record<string, number> = {};
      for (const s of fs) snapshot[s.band] = s.mean;
      setHistory((prev) => [...prev.slice(-4), { label: new Date().toLocaleTimeString(), values: snapshot }]);
      setLoading(false);
    })();
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capturedFrames]);

  // Recompute derived values when ROI changes
  useEffect(() => {
    if (!bandData || imgW === 0) return;
    if (!roi) {
      // Restore full-image values
      setStats(fullStats);
      setMeanSpec(fullMeanSpec);
      setIndexVals(fullIndexVals);
      return;
    }
    const roiData = sliceBandDataToROI(bandData, roi, imgW);
    const rs: BandStats[] = [];
    const ms: Record<string, number> = {};
    for (const [band, lum] of roiData) {
      const s = computeFullStats(lum, band);
      rs.push(s);
      ms[band] = s.mean / 255;
    }
    const roiN = roi.w * roi.h;
    const iv: Record<string, number> = {};
    for (const idx of INDICES) {
      if (!idx.requires.every((b) => roiData.has(b))) continue;
      const arr = idx.compute(roiData, roiN);
      let sum = 0;
      for (let i = 0; i < arr.length; i++) sum += arr[i];
      iv[idx.key] = roiN > 0 ? sum / roiN : 0;
    }
    setStats(rs);
    setMeanSpec(ms);
    setIndexVals(iv);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roi, bandData, imgW]);

  const availableIndices = useMemo(
    () => INDICES.filter((idx) => idx.requires.every((b) => bandData?.has(b) ?? false)),
    [bandData],
  );

  const groups  = useMemo(() => inferFunctionalGroups(indexVals), [indexVals]);
  const matches = useMemo(() => classifyMaterial(meanSpec), [meanSpec]);

  // ── Export handlers ──────────────────────────────────────────────────────────

  const handleExportCSV = useCallback(() => {
    const content = buildCSV(stats, indexVals, availableIndices, meanSpec);
    downloadBlob(content, `atomos_analysis_${Date.now()}.csv`, 'text/csv');
  }, [stats, indexVals, availableIndices, meanSpec]);

  const handleExportJSON = useCallback(() => {
    const content = JSON.stringify(
      buildJSON(allFrames, stats, indexVals, availableIndices, meanSpec, groups, matches),
      null, 2,
    );
    downloadBlob(content, `atomos_analysis_${Date.now()}.json`, 'application/json');
  }, [allFrames, stats, indexVals, availableIndices, meanSpec, groups, matches]);

  const handleExportHTML = useCallback(() => {
    const content = buildHTMLReport(allFrames, stats, indexVals, availableIndices, meanSpec, groups, matches);
    downloadBlob(content, `atomos_report_${Date.now()}.html`, 'text/html');
  }, [allFrames, stats, indexVals, availableIndices, meanSpec, groups, matches]);

  const handleExportAll = useCallback(async () => {
    if (allFrames.length === 0) return;
    setExporting(true);
    setExportMsg(null);
    try {
      // Export CSV + JSON + HTML sequentially (browser download queue)
      handleExportCSV();
      await new Promise((r) => setTimeout(r, 200));
      handleExportJSON();
      await new Promise((r) => setTimeout(r, 200));
      handleExportHTML();
      setExportMsg(`Exported 3 files`);
    } finally {
      setExporting(false);
    }
  }, [handleExportCSV, handleExportJSON, handleExportHTML, allFrames.length]);

  const hasData = allFrames.length > 0 && stats.length > 0;

  return (
    <div className="flex flex-col h-full overflow-hidden bg-msi-bg">

      {/* ── Top strip ─────────────────────────────────────────────────────────── */}
      <div className="flex-shrink-0 flex gap-px border-b border-msi-border bg-msi-border">

        {/* Session info */}
        <div className="bg-msi-bg px-4 py-2.5 flex flex-col gap-1 min-w-[110px]">
          <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Session</span>
          <div className="flex gap-3 items-end">
            <div className="flex flex-col">
              <span className="text-xl font-mono text-msi-accent leading-none">{allFrames.length}</span>
              <span className="text-[9px] font-mono text-msi-muted">frames</span>
            </div>
            <div className="flex flex-col">
              <span className="text-sm font-mono text-msi-text leading-none">{stats.length}</span>
              <span className="text-[9px] font-mono text-msi-muted">bands</span>
            </div>
          </div>
        </div>

        {/* Band dots */}
        <div className="flex-1 bg-msi-bg px-4 py-2.5 flex flex-col gap-1.5">
          <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Bands</span>
          <div className="flex gap-3 flex-wrap">
            {BAND_ORDER.map((b) => {
              const s = stats.find((st) => st.band === b);
              return (
                <div key={b} className="flex flex-col items-center gap-0.5">
                  <span
                    className={`w-2.5 h-2.5 rounded-full ${s ? 'opacity-100' : 'opacity-15'}`}
                    style={{ backgroundColor: BAND_COLORS[b] }}
                  />
                  <span className={`text-[7px] font-mono uppercase ${s ? 'text-msi-text' : 'text-msi-muted'}`}>{b}</span>
                  <span className="text-[7px] font-mono text-msi-muted/50">{BAND_NM[b]}nm</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Top material match */}
        <div className="flex-1 bg-msi-bg px-4 py-2.5 flex flex-col gap-1 max-w-[200px]">
          <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Best Match</span>
          {matches[0] ? (
            <>
              <span className="text-[10px] font-mono text-msi-accent leading-tight">{matches[0].material.name}</span>
              <span className="text-[8px] font-mono text-msi-muted">{(matches[0].score * 100).toFixed(1)}% similarity</span>
            </>
          ) : (
            <span className="text-[8px] font-mono text-msi-muted/40">—</span>
          )}
        </div>

        {/* Top functional group */}
        <div className="flex-1 bg-msi-bg px-4 py-2.5 flex flex-col gap-1 max-w-[200px]">
          <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Functional Group</span>
          {groups[0] ? (
            <>
              <span className="text-[10px] font-mono text-msi-text leading-tight">{groups[0].name}</span>
              <span className="text-[8px] font-mono text-msi-muted font-mono">{groups[0].formula}</span>
            </>
          ) : (
            <span className="text-[8px] font-mono text-msi-muted/40">—</span>
          )}
        </div>

        {/* Export actions */}
        <div className="bg-msi-bg px-4 py-2.5 flex flex-col justify-center gap-1.5">
          <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Export</span>
          <div className="flex gap-1.5 flex-wrap">
            <button
              onClick={handleExportAll}
              disabled={!hasData || exporting}
              className="px-2 py-1 text-[9px] font-mono uppercase tracking-wider border border-msi-accent text-msi-accent hover:bg-msi-accent hover:text-white transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {exporting ? '…' : 'All'}
            </button>
            <button
              onClick={handleExportCSV}
              disabled={!hasData}
              className="px-2 py-1 text-[9px] font-mono uppercase tracking-wider border border-msi-border text-msi-muted hover:border-msi-text hover:text-msi-text transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              CSV
            </button>
            <button
              onClick={handleExportJSON}
              disabled={!hasData}
              className="px-2 py-1 text-[9px] font-mono uppercase tracking-wider border border-msi-border text-msi-muted hover:border-msi-text hover:text-msi-text transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              JSON
            </button>
            <button
              onClick={handleExportHTML}
              disabled={!hasData}
              className="px-2 py-1 text-[9px] font-mono uppercase tracking-wider border border-msi-border text-msi-muted hover:border-msi-text hover:text-msi-text transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              HTML
            </button>
          </div>
          {exportMsg && (
            <span className="text-[8px] font-mono text-msi-green">{exportMsg}</span>
          )}
        </div>
      </div>

      {/* ── Body ──────────────────────────────────────────────────────────────── */}
      {!hasData ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-3 text-msi-muted/40">
          {loading ? (
            <span className="text-[10px] font-mono animate-pulse">Computing spectral analysis…</span>
          ) : (
            <>
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1">
                <polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>
              </svg>
              <span className="text-[10px] font-mono">No frames captured. Run capture pipeline first.</span>
            </>
          )}
        </div>
      ) : (
        <div className="flex flex-1 overflow-hidden gap-px bg-msi-border">

          {/* ── Left column ─────────────────────────────────────────────────── */}
          <div className="w-72 flex-shrink-0 bg-msi-bg overflow-y-auto flex flex-col divide-y divide-msi-border">

            {/* ROI selector — band preview */}
            <div className="p-3 flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Region of Interest</span>
                {roi ? (
                  <div className="flex items-center gap-1.5">
                    <span className="text-[8px] font-mono text-msi-accent/70">ROI {roi.w}×{roi.h}px</span>
                    <button onClick={clearROI} className="text-[9px] font-mono text-msi-muted hover:text-msi-red transition-colors" title="Clear ROI">×</button>
                  </div>
                ) : (
                  <span className="text-[7px] font-mono text-msi-muted/40">drag to select</span>
                )}
              </div>
              <BandPreviewCanvas
                bandData={bandData}
                imgW={imgW}
                imgH={imgH}
                containerRef={previewContainerRef}
                overlayRef={roiOverlayRef}
                onMouseDown={roiHandlers.onMouseDown}
              />
              {roi && (
                <span className="text-[7px] font-mono text-msi-accent/60">
                  Analysis scoped to ROI — all charts and indices below reflect selected region
                </span>
              )}
            </div>

            {/* Spectral curve */}
            <div className="p-3 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">
                  Spectral Curve{roi ? ' (ROI)' : ''}
                </span>
                <span className="text-[7px] font-mono text-msi-muted/40">mean ± IQR</span>
              </div>
              <SpectralCurveChart stats={stats} history={history} />
              {/* Band mean values */}
              <div className="flex flex-col gap-1">
                {stats.map((s) => (
                  <div key={s.band} className="flex items-center gap-2">
                    <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: BAND_COLORS[s.band] ?? '#888' }} />
                    <span className="text-[8px] font-mono text-msi-muted uppercase w-8">{s.band}</span>
                    <span className="text-[7px] font-mono text-msi-muted/50 w-8">{BAND_NM[s.band]}nm</span>
                    <div className="flex-1 h-1.5 bg-msi-border rounded-sm overflow-hidden">
                      <div className="h-full rounded-sm" style={{ width: `${(s.mean / 255) * 100}%`, backgroundColor: BAND_COLORS[s.band] ?? '#888' }} />
                    </div>
                    <span className="text-[8px] font-mono text-msi-text w-10 text-right">{s.mean.toFixed(1)}</span>
                    <span className="text-[7px] font-mono text-msi-muted/50 w-10 text-right">±{s.stddev.toFixed(1)}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Histogram */}
            <div className="p-3 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Intensity Histogram</span>
                <span className="text-[7px] font-mono text-msi-muted/40">all bands overlaid</span>
              </div>
              <HistogramChart stats={stats} />
              {/* legend */}
              <div className="flex gap-3 flex-wrap">
                {stats.map((s) => (
                  <div key={s.band} className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-sm opacity-60" style={{ backgroundColor: BAND_COLORS[s.band] ?? '#888' }} />
                    <span className="text-[7px] font-mono text-msi-muted uppercase">{s.band}</span>
                  </div>
                ))}
              </div>
            </div>

          </div>

          {/* ── Center column ────────────────────────────────────────────────── */}
          <div className="flex-1 bg-msi-bg overflow-y-auto flex flex-col divide-y divide-msi-border">

            {/* Radar + stats table side by side */}
            <div className="p-3 flex gap-4 items-start">
              <div className="flex flex-col gap-2 shrink-0">
                <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Spectral Profile</span>
                <RadarChart meanSpec={meanSpec} indices={indexVals} />
              </div>
              <div className="flex-1 flex flex-col gap-2">
                <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Band Statistics</span>
                {/* Stats table */}
                <div className="grid gap-y-1">
                  <div className="grid grid-cols-7 gap-x-1 mb-1">
                    {['Band', 'λ nm', 'Mean', 'Median', 'σ', 'P25', 'P75'].map((h) => (
                      <span key={h} className="text-[7px] font-mono text-msi-muted/50 uppercase text-right first:text-left">{h}</span>
                    ))}
                  </div>
                  {stats.map((s) => (
                    <div key={s.band} className="grid grid-cols-7 gap-x-1 items-center py-0.5 border-b border-msi-border/30">
                      <div className="flex items-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: BAND_COLORS[s.band] ?? '#888' }} />
                        <span className="text-[8px] font-mono text-msi-text uppercase">{s.band}</span>
                      </div>
                      <span className="text-[8px] font-mono text-msi-muted text-right">{BAND_NM[s.band]}</span>
                      <span className="text-[8px] font-mono text-msi-text text-right">{s.mean.toFixed(1)}</span>
                      <span className="text-[8px] font-mono text-msi-muted text-right">{s.median.toFixed(1)}</span>
                      <span className="text-[8px] font-mono text-msi-muted text-right">±{s.stddev.toFixed(1)}</span>
                      <span className="text-[8px] font-mono text-msi-muted text-right">{s.p25.toFixed(0)}</span>
                      <span className="text-[8px] font-mono text-msi-muted text-right">{s.p75.toFixed(0)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Spectral indices bar chart */}
            <div className="p-3 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Spectral Indices</span>
                <span className="text-[7px] font-mono text-msi-muted/40">{availableIndices.length} / {INDICES.length} computed</span>
              </div>
              {availableIndices.length === 0 ? (
                <span className="text-[8px] font-mono text-msi-muted/40">Capture more bands to unlock indices</span>
              ) : (
                <IndexBarChart values={indexVals} available={availableIndices} />
              )}
            </div>

            {/* Correlation heatmap */}
            {bandData && (
              <div className="p-3 flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Band Correlation</span>
                  <span className="text-[7px] font-mono text-msi-muted/40">cosine similarity</span>
                </div>
                <CorrelationHeatmap bandData={bandData} />
              </div>
            )}

          </div>

          {/* ── Right column ─────────────────────────────────────────────────── */}
          <div className="w-64 flex-shrink-0 bg-msi-bg overflow-y-auto flex flex-col divide-y divide-msi-border">

            {/* Material classification */}
            <div className="p-3 flex flex-col gap-2">
              <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Material Match</span>
              {Object.keys(meanSpec).length > 0 ? (
                <>
                  <div className="px-2 py-1.5 bg-msi-accent/10 border border-msi-accent/30 rounded flex flex-col gap-0.5">
                    <span className="text-[9px] font-mono text-msi-accent font-semibold">{matches[0]?.material.name ?? '—'}</span>
                    <span className="text-[8px] font-mono text-msi-muted leading-relaxed">{matches[0]?.material.desc}</span>
                    <span className="text-[8px] font-mono text-msi-muted/60">{((matches[0]?.score ?? 0) * 100).toFixed(1)}% similarity</span>
                  </div>
                  <MaterialMatchChart meanSpec={meanSpec} />
                </>
              ) : (
                <span className="text-[8px] font-mono text-msi-muted/40">—</span>
              )}
            </div>

            {/* Functional groups */}
            <div className="p-3 flex flex-col gap-2">
              <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Functional Groups</span>
              {groups.length === 0 ? (
                <span className="text-[8px] font-mono text-msi-muted/40">No groups detected</span>
              ) : groups.map((g) => (
                <div key={g.name} className="flex flex-col gap-0.5 p-1.5 rounded border border-msi-border bg-msi-surface">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[9px] font-mono text-msi-text leading-tight">{g.name}</span>
                    <span className={`text-[7px] font-mono px-1 py-px rounded ${
                      g.confidence === 'high'   ? 'text-green-400 bg-green-400/10' :
                      g.confidence === 'medium' ? 'text-amber-400 bg-amber-400/10' :
                                                  'text-msi-muted bg-msi-border'
                    }`}>{g.confidence}</span>
                  </div>
                  <span className="text-[8px] font-mono text-msi-muted/60">{g.formula}</span>
                </div>
              ))}
            </div>

            {/* Export detail panel */}
            <div className="p-3 flex flex-col gap-2">
              <span className="text-[9px] font-mono text-msi-muted uppercase tracking-widest">Export Options</span>
              <div className="flex flex-col gap-1.5">
                <button
                  onClick={handleExportAll}
                  disabled={!hasData || exporting}
                  className="w-full px-3 py-1.5 text-[9px] font-mono uppercase tracking-wider border border-msi-accent text-msi-accent hover:bg-msi-accent hover:text-white transition-colors disabled:opacity-40 disabled:cursor-not-allowed text-left"
                >
                  Export All (CSV + JSON + HTML)
                </button>
                <button
                  onClick={handleExportCSV}
                  disabled={!hasData}
                  className="w-full px-3 py-1 text-[9px] font-mono uppercase tracking-wider border border-msi-border text-msi-muted hover:border-msi-text hover:text-msi-text transition-colors disabled:opacity-40 disabled:cursor-not-allowed text-left"
                >
                  CSV — Statistics Table
                </button>
                <button
                  onClick={handleExportJSON}
                  disabled={!hasData}
                  className="w-full px-3 py-1 text-[9px] font-mono uppercase tracking-wider border border-msi-border text-msi-muted hover:border-msi-text hover:text-msi-text transition-colors disabled:opacity-40 disabled:cursor-not-allowed text-left"
                >
                  JSON — Full Analysis
                </button>
                <button
                  onClick={handleExportHTML}
                  disabled={!hasData}
                  className="w-full px-3 py-1 text-[9px] font-mono uppercase tracking-wider border border-msi-border text-msi-muted hover:border-msi-text hover:text-msi-text transition-colors disabled:opacity-40 disabled:cursor-not-allowed text-left"
                >
                  HTML — Visual Report
                </button>
              </div>
              {exportMsg && (
                <span className="text-[8px] font-mono text-msi-green">{exportMsg}</span>
              )}
              <div className="mt-1 pt-2 border-t border-msi-border">
                <span className="text-[8px] font-mono text-msi-muted/40 leading-relaxed">
                  CSV: band stats + indices + spectrum<br/>
                  JSON: full structured analysis<br/>
                  HTML: styled printable report
                </span>
              </div>
            </div>

          </div>
        </div>
      )}
    </div>
  );
};

export default SpectralAnalysisPage;
