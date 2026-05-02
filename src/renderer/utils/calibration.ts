// ── Radiometric calibration pipeline ─────────────────────────────────────────
// Implements dark-current subtraction, white-reference normalization,
// flat-field correction, and SNV preprocessing.

import type { BandData } from './spectral';

// ── Calibration frame store ───────────────────────────────────────────────────

export interface CalibrationFrames {
  dark:  Map<string, Float32Array> | null; // captured with lens cap / lights off
  white: Map<string, Float32Array> | null; // captured on uniform white reference
}

let _cal: CalibrationFrames = { dark: null, white: null };

export function setDarkFrames(d: Map<string, Float32Array>):  void { _cal.dark  = d; }
export function setWhiteFrames(w: Map<string, Float32Array>): void { _cal.white = w; }
export function getCalibration(): CalibrationFrames { return _cal; }
export function clearCalibration(): void { _cal = { dark: null, white: null }; }

// ── Step 1: dark-current subtraction ─────────────────────────────────────────
// I_c(λ) = I_raw(λ) − I_dark(λ),  clamped ≥ 0

export function subtractDark(raw: Float32Array, dark: Float32Array): Float32Array {
  const out = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = Math.max(0, raw[i] - dark[i]);
  return out;
}

// ── Step 2: white-reference normalization ─────────────────────────────────────
// R(λ) = I_c(λ) / I_white(λ),  scaled to 0-255 output space.
// Guard: only normalize pixels where the white reference exceeds 5% of full
// scale (≥13 DN), avoiding division by near-zero for shadowed white-panel areas.

export function normalizeWhite(corrected: Float32Array, white: Float32Array): Float32Array {
  const out = new Float32Array(corrected.length);
  for (let i = 0; i < corrected.length; i++) {
    const w = white[i];
    out[i] = w >= 13 ? Math.min(255, (corrected[i] / w) * 255) : corrected[i];
  }
  return out;
}

// ── Step 3: flat-field correction ─────────────────────────────────────────────
// Corrects per-pixel sensor non-uniformity using the mean of the white frame.
// gain(i) = mean_white / white(i), clamped to [0.5, 2.0] to prevent outlier
// pixels (dust, dead sensors) from amplifying noise excessively.

export function flatField(data: Float32Array, white: Float32Array): Float32Array {
  const n = data.length;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += white[i];
  const mean = sum / n;
  // Require the white frame to have meaningful signal (> 10 DN) to avoid
  // dividing by near-zero values from dark-corner vignetting.
  const MIN_WHITE = Math.max(10, mean * 0.1);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const w    = Math.max(white[i], MIN_WHITE);
    const gain = Math.min(2.0, Math.max(0.5, mean / w));
    out[i] = Math.min(255, data[i] * gain);
  }
  return out;
}

// ── Full calibration pass ─────────────────────────────────────────────────────

export function calibrateBandData(raw: BandData): BandData {
  const { dark, white } = _cal;
  const out: BandData = new Map();
  for (const [band, lum] of raw) {
    let data = lum;
    if (dark?.has(band))  data = subtractDark(data, dark.get(band)!);
    if (white?.has(band)) {
      const w = white.get(band)!;
      data = normalizeWhite(data, w);
      data = flatField(data, w);
    }
    out.set(band, data);
  }
  return out;
}

// ── Step 4: SNV (Standard Normal Variate) ────────────────────────────────────
// Per-pixel normalization across bands: removes multiplicative scatter.
// x_snv(λ) = (x(λ) - mean_λ) / std_λ

export function snvNormalize(spectrum: Record<string, number>): Record<string, number> {
  const vals = Object.values(spectrum);
  if (vals.length === 0) return spectrum;
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const std  = Math.sqrt(vals.reduce((s, v) => s + (v - mean) ** 2, 0) / vals.length) || 1;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(spectrum)) out[k] = (v - mean) / std;
  return out;
}

// ── Beer–Lambert linearization ────────────────────────────────────────────────
// A(λ) = -log(R(λ))  — linearizes concentration vs. absorbance relationship.
// Input: normalized reflectance (0-1).  Output: absorbance (0-∞).

export function toAbsorbance(r: number): number {
  return r > 0 ? -Math.log(r) : 0;
}

export function spectrumToAbsorbance(spectrum: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(spectrum)) out[k] = toAbsorbance(v);
  return out;
}

// ── PCA whitening (2-band pairs, for scatter plot axes) ──────────────────────
// Returns principal axis angle (radians) for a set of (x,y) points.

export function pca2D(points: [number, number][]): { angle: number; variance: [number, number] } {
  const n = points.length;
  if (n < 2) return { angle: 0, variance: [0, 0] };
  const mx = points.reduce((s, p) => s + p[0], 0) / n;
  const my = points.reduce((s, p) => s + p[1], 0) / n;
  let cxx = 0, cyy = 0, cxy = 0;
  for (const [x, y] of points) {
    const dx = x - mx, dy = y - my;
    cxx += dx * dx; cyy += dy * dy; cxy += dx * dy;
  }
  cxx /= n; cyy /= n; cxy /= n;
  const angle = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
  const lam1  = (cxx + cyy) / 2 + Math.sqrt(((cxx - cyy) / 2) ** 2 + cxy ** 2);
  const lam2  = (cxx + cyy) / 2 - Math.sqrt(((cxx - cyy) / 2) ** 2 + cxy ** 2);
  return { angle, variance: [Math.max(0, lam1), Math.max(0, lam2)] };
}
