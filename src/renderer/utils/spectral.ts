// ── Shared spectral analysis utilities ──────────────────────────────────────
// Used by analysis_page, chemical_analysis_page, and roi_floating_panel.

// ── Band metadata ────────────────────────────────────────────────────────────

export const BAND_NM: Record<string, number> = {
  UV:    365,
  Blue:  450,
  Green: 530,
  Red:   660,
  IR:    850,
};

export const BAND_COLORS: Record<string, string> = {
  UV:    '#8b5cf6',
  Blue:  '#3b82f6',
  Green: '#22c55e',
  Red:   '#ef4444',
  IR:    '#f97316',
};

export const BAND_ORDER: string[] = ['UV', 'Blue', 'Green', 'Red', 'IR'];

export type BandData = Map<string, Float32Array>;

// ── Image decode helpers ─────────────────────────────────────────────────────

export function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((res) => {
    const img = new Image();
    img.onload = () => res(img);
    img.src = dataUrl;
  });
}

export function extractLuminance(img: HTMLImageElement): Float32Array {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  const n = c.width * c.height;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  }
  return out;
}

/** Async variant — yields to the event loop before the blocking getImageData call */
export async function extractLuminanceAsync(img: HTMLImageElement): Promise<Float32Array> {
  await new Promise<void>((res) => setTimeout(res, 0));
  return extractLuminance(img);
}

/** Module-level cache keyed by dataUrl */
export const lumCache = new Map<string, Float32Array>();

export async function getLum(dataUrl: string): Promise<Float32Array> {
  if (lumCache.has(dataUrl)) return lumCache.get(dataUrl)!;
  const img = await loadImage(dataUrl);
  const lum = await extractLuminanceAsync(img);
  lumCache.set(dataUrl, lum);
  return lum;
}

// ── Spectral index definitions ───────────────────────────────────────────────

/** safe per-pixel normalised difference: (a - b) / (a + b) */
export function ndiff(a: Float32Array, b: Float32Array, n: number): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const sum = a[i] + b[i];
    out[i] = sum > 0 ? (a[i] - b[i]) / sum : 0;
  }
  return out;
}

/** safe ratio a / b */
export function ratio(a: Float32Array, b: Float32Array, n: number): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = b[i] > 0 ? a[i] / b[i] : 0;
  return out;
}

export interface IndexDef {
  key:       string;
  name:      string;
  abbr:      string;
  desc:      string;
  requires:  string[];
  range:     [number, number];
  colorLow:  string;
  colorHigh: string;
  compute:   (b: BandData, n: number) => Float32Array;
}

export const INDICES: IndexDef[] = [
  {
    key:      'ndvi',
    name:     'Normalised Difference Vegetation Index',
    abbr:     'NDVI',
    desc:     '(IR − Red) / (IR + Red). Healthy vegetation → +1, bare soil → 0.',
    requires: ['IR', 'Red'],
    range:    [-1, 1],
    colorLow: '#7c3aed',
    colorHigh:'#22c55e',
    compute:  (b, n) => ndiff(b.get('IR')!, b.get('Red')!, n),
  },
  {
    key:      'ndre',
    name:     'Normalised Difference Red Edge',
    abbr:     'NDRE',
    desc:     '(IR − Red) / (IR + Red). Sensitive to deep canopy chlorophyll.',
    requires: ['IR', 'Red'],
    range:    [-1, 1],
    colorLow: '#1e3a5f',
    colorHigh:'#86efac',
    compute:  (b, n) => ndiff(b.get('IR')!, b.get('Red')!, n),
  },
  {
    key:      'ci_green',
    name:     'Chlorophyll Index Green',
    abbr:     'CI-G',
    desc:     '(IR / Green) − 1. Correlates with leaf chlorophyll content.',
    requires: ['IR', 'Green'],
    range:    [0, 10],
    colorLow: '#1c1917',
    colorHigh:'#a3e635',
    compute:  (b, n) => {
      const r = ratio(b.get('IR')!, b.get('Green')!, n);
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = Math.max(0, r[i] - 1);
      return out;
    },
  },
  {
    key:      'ndwi',
    name:     'Normalised Difference Water Index',
    abbr:     'NDWI',
    desc:     '(Green − IR) / (Green + IR). Sensitive to liquid water.',
    requires: ['Green', 'IR'],
    range:    [-1, 1],
    colorLow: '#b45309',
    colorHigh:'#38bdf8',
    compute:  (b, n) => ndiff(b.get('Green')!, b.get('IR')!, n),
  },
  {
    key:      'uv_vis',
    name:     'UV / Visible Fluorescence Ratio',
    abbr:     'UV-F',
    desc:     'UV / Green. High values signal fluorescent compounds.',
    requires: ['UV', 'Green'],
    range:    [0, 5],
    colorLow: '#1e1b4b',
    colorHigh:'#c4b5fd',
    compute:  (b, n) => ratio(b.get('UV')!, b.get('Green')!, n),
  },
  {
    key:      'blue_green',
    name:     'Blue / Green Ratio',
    abbr:     'BG',
    desc:     'Blue / Green. Distinguishes organic from inorganic materials.',
    requires: ['Blue', 'Green'],
    range:    [0, 4],
    colorLow: '#422006',
    colorHigh:'#7dd3fc',
    compute:  (b, n) => ratio(b.get('Blue')!, b.get('Green')!, n),
  },
  {
    key:      'red_blue',
    name:     'Red / Blue Ratio',
    abbr:     'RB',
    desc:     'Red / Blue. Reveals oxidation state and ripeness in organics.',
    requires: ['Red', 'Blue'],
    range:    [0, 6],
    colorLow: '#172554',
    colorHigh:'#f87171',
    compute:  (b, n) => ratio(b.get('Red')!, b.get('Blue')!, n),
  },
  {
    key:      'savi',
    name:     'Soil-Adjusted Vegetation Index',
    abbr:     'SAVI',
    desc:     '1.5 × (IR − Red) / (IR + Red + 0.5). Reduces soil background noise.',
    requires: ['IR', 'Red'],
    range:    [-1, 1],
    colorLow: '#713f12',
    colorHigh:'#4ade80',
    compute:  (b, n) => {
      const ir  = b.get('IR')!;
      const red = b.get('Red')!;
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const denom = ir[i] + red[i] + 0.5 * 255;
        out[i] = denom > 0 ? 1.5 * (ir[i] - red[i]) / denom : 0;
      }
      return out;
    },
  },
  {
    key:      'ri',
    name:     'Redness Index',
    abbr:     'RI',
    desc:     'Red² / (Blue × Green³). Estimates iron oxide content.',
    requires: ['Red', 'Blue', 'Green'],
    range:    [0, 20],
    colorLow: '#1c1917',
    colorHigh:'#dc2626',
    compute:  (b, n) => {
      const red   = b.get('Red')!;
      const blue  = b.get('Blue')!;
      const green = b.get('Green')!;
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const denom = blue[i] * green[i] * green[i] * green[i];
        out[i] = denom > 0 ? (red[i] * red[i]) / denom * 255 : 0;
      }
      return out;
    },
  },
  {
    key:      'uv_ir',
    name:     'UV / IR Absorption Contrast',
    abbr:     'UV-IR',
    desc:     '(UV − IR) / (UV + IR). Distinguishes UV-absorbing vs IR-absorbing materials.',
    requires: ['UV', 'IR'],
    range:    [-1, 1],
    colorLow: '#f97316',
    colorHigh:'#8b5cf6',
    compute:  (b, n) => ndiff(b.get('UV')!, b.get('IR')!, n),
  },
];

// ── Material spectral signatures ─────────────────────────────────────────────

export interface MaterialSig {
  name: string;
  desc: string;
  sig:  [number, number, number, number, number]; // [UV, Blue, Green, Red, IR] 0-1
}

export const MATERIAL_SIGNATURES: MaterialSig[] = [
  { name: 'Healthy Leaf',        desc: 'Chlorophyll absorption in Red+Blue, high IR',  sig: [0.05, 0.10, 0.35, 0.12, 0.85] },
  { name: 'Stressed Vegetation', desc: 'Reduced IR, elevated Red (chlorophyll loss)',  sig: [0.06, 0.12, 0.30, 0.25, 0.55] },
  { name: 'Dry/Senescent Leaf',  desc: 'Degraded chlorophyll, high Red, reduced IR',  sig: [0.08, 0.15, 0.32, 0.40, 0.45] },
  { name: 'Bare Soil (Moist)',   desc: 'Gradual increase from UV to IR',              sig: [0.10, 0.15, 0.22, 0.28, 0.38] },
  { name: 'Bare Soil (Dry)',     desc: 'High flat reflectance across all bands',       sig: [0.20, 0.28, 0.35, 0.42, 0.55] },
  { name: 'Water / Wet Surface', desc: 'Low IR, moderate visible, absorbs IR strongly',sig: [0.08, 0.10, 0.14, 0.06, 0.02] },
  { name: 'Plastic (White)',     desc: 'Uniformly high across all bands',              sig: [0.75, 0.80, 0.82, 0.83, 0.85] },
  { name: 'Plastic (Black)',     desc: 'Uniformly low across all bands',               sig: [0.03, 0.04, 0.04, 0.04, 0.05] },
  { name: 'Organic Dye/UV-F',   desc: 'High UV response (fluorescence)',              sig: [0.80, 0.30, 0.25, 0.20, 0.15] },
  { name: 'Iron-Rich Soil',      desc: 'High Red, moderate Green, low UV',             sig: [0.08, 0.14, 0.30, 0.55, 0.60] },
  { name: 'White Paper',         desc: 'Optical brightener: very high UV',             sig: [0.90, 0.85, 0.83, 0.82, 0.70] },
  { name: 'Human Skin (Light)',  desc: 'High Red, moderate Green, low UV absorption',  sig: [0.12, 0.30, 0.50, 0.70, 0.75] },
];

export interface MatchResult {
  material: MaterialSig;
  score:    number;
}

export function cosineSim(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : 0;
}

export function classifyMaterial(meanSpectrum: Record<string, number>): MatchResult[] {
  const order = BAND_ORDER.filter((b) => b in meanSpectrum);
  const vals  = order.map((b) => meanSpectrum[b]);
  return MATERIAL_SIGNATURES
    .map((mat) => {
      const matVec = order.map((b) => {
        const idx = BAND_ORDER.indexOf(b);
        return idx >= 0 ? mat.sig[idx] : 0;
      });
      return { material: mat, score: cosineSim(vals, matVec) };
    })
    .sort((a, b) => b.score - a.score);
}

// ── Color ramp helpers ───────────────────────────────────────────────────────

export function hexToRgb(hex: string): [number, number, number] {
  const v = parseInt(hex.replace('#', ''), 16);
  return [(v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];
}

export function lerp3(
  lo: [number, number, number],
  hi: [number, number, number],
  t: number,
): [number, number, number] {
  return [
    Math.round(lo[0] + (hi[0] - lo[0]) * t),
    Math.round(lo[1] + (hi[1] - lo[1]) * t),
    Math.round(lo[2] + (hi[2] - lo[2]) * t),
  ];
}

export function renderIndexMap(
  data: Float32Array,
  W: number,
  H: number,
  idx: IndexDef,
): ImageData {
  const [lo, hi] = idx.range;
  const cLo = hexToRgb(idx.colorLow);
  const cHi = hexToRgb(idx.colorHigh);
  const imgData = new ImageData(W, H);
  for (let i = 0; i < data.length; i++) {
    const t = Math.max(0, Math.min(1, (data[i] - lo) / (hi - lo)));
    const [r, g, b] = lerp3(cLo, cHi, t);
    imgData.data[i * 4]     = r;
    imgData.data[i * 4 + 1] = g;
    imgData.data[i * 4 + 2] = b;
    imgData.data[i * 4 + 3] = 255;
  }
  return imgData;
}

// ── Scene statistics ─────────────────────────────────────────────────────────

export interface SceneStats {
  band:   string;
  mean:   number;
  stddev: number;
  min:    number;
  max:    number;
}

export function computeStats(lum: Float32Array): Omit<SceneStats, 'band'> {
  let sum = 0, sum2 = 0, min = Infinity, max = -Infinity;
  for (let i = 0; i < lum.length; i++) {
    sum  += lum[i]; sum2 += lum[i] * lum[i];
    if (lum[i] < min) min = lum[i];
    if (lum[i] > max) max = lum[i];
  }
  const mean   = sum / lum.length;
  const stddev = Math.sqrt(Math.max(0, sum2 / lum.length - mean * mean));
  return { mean, stddev, min, max };
}

// ── ROI analysis helpers ─────────────────────────────────────────────────────

export interface Rect { x: number; y: number; w: number; h: number; }

/** Mean normalised luminance (0–1) per band within an image-space ROI */
export function roiMeanSpectrum(
  bandData: BandData,
  roi: Rect,
  imgW: number,
): Record<string, number> {
  const result: Record<string, number> = {};
  for (const [band, lum] of bandData) {
    let sum = 0, count = 0;
    for (let ry = roi.y; ry < roi.y + roi.h; ry++) {
      for (let rx = roi.x; rx < roi.x + roi.w; rx++) {
        const v = lum[ry * imgW + rx];
        if (v !== undefined) { sum += v; count++; }
      }
    }
    result[band] = count > 0 ? (sum / count) / 255 : 0;
  }
  return result;
}

/** Mean value of a spectral index within an image-space ROI.
 *  Computes only the pixels inside the ROI instead of the full image,
 *  avoiding O(W×H) allocation for each index on every ROI update. */
export function roiMeanIndex(
  idx: IndexDef,
  bandData: BandData,
  roi: Rect,
  imgW: number,
  _imgH: number,
): number {
  // Build a tiny BandData covering only the ROI rows/cols
  const roiN = roi.w * roi.h;
  if (roiN <= 0) return 0;

  const roiBands: BandData = new Map();
  for (const [band, lum] of bandData) {
    if (!idx.requires.includes(band)) continue;
    const slice = new Float32Array(roiN);
    let si = 0;
    for (let ry = roi.y; ry < roi.y + roi.h; ry++) {
      for (let rx = roi.x; rx < roi.x + roi.w; rx++) {
        slice[si++] = lum[ry * imgW + rx] ?? 0;
      }
    }
    roiBands.set(band, slice);
  }

  // Fill any required bands not yet in roiBands (shouldn't happen if caller checks)
  for (const req of idx.requires) {
    if (!roiBands.has(req)) roiBands.set(req, new Float32Array(roiN));
  }

  const data = idx.compute(roiBands, roiN);
  let sum = 0;
  for (let i = 0; i < roiN; i++) {
    const v = data[i];
    if (!isNaN(v) && isFinite(v)) sum += v;
  }
  return sum / roiN;
}

// ── Functional group inference ───────────────────────────────────────────────

export interface FunctionalGroup {
  name:       string;
  formula:    string;
  confidence: 'high' | 'medium' | 'low';
}

export function inferFunctionalGroups(
  indexValues: Record<string, number>,
): FunctionalGroup[] {
  const groups: FunctionalGroup[] = [];
  const ndvi  = indexValues['ndvi']       ?? 0;
  const ndwi  = indexValues['ndwi']       ?? 0;
  const uvf   = indexValues['uv_vis']     ?? 0;
  const ri    = indexValues['ri']         ?? 0;
  const bg    = indexValues['blue_green'] ?? 1;
  const cig   = indexValues['ci_green']   ?? 0;
  const rb    = indexValues['red_blue']   ?? 0;

  if (ndvi > 0.5)  groups.push({ name: 'Chlorophyll-a',             formula: 'C₅₅H₇₂MgN₄O₅',      confidence: 'high'   });
  else if (ndvi > 0.3) groups.push({ name: 'Carotenoids',           formula: 'C₄₀H₅₆',              confidence: 'medium' });
  if (ndwi > 0.2)  groups.push({ name: 'Free water',                formula: 'H₂O',                  confidence: 'high'   });
  else if (ndwi > 0.05) groups.push({ name: 'Bound water / OH groups', formula: '-OH',              confidence: 'low'    });
  if (uvf > 1.5)   groups.push({ name: 'Fluorescent organics',      formula: 'Aromatic rings',       confidence: 'high'   });
  else if (uvf > 0.8) groups.push({ name: 'Optical brighteners',    formula: 'Stilbene derivatives', confidence: 'medium' });
  if (ri > 2)      groups.push({ name: 'Iron oxides',               formula: 'Fe₂O₃ / Fe₃O₄',        confidence: 'high'   });
  if (bg < 0.8)    groups.push({ name: 'Humic acids',               formula: 'Degraded organics',    confidence: 'medium' });
  if (cig > 3)     groups.push({ name: 'Porphyrin ring (dense Chl)', formula: 'C₂₀H₁₄N₄',           confidence: 'medium' });
  if (rb > 2)      groups.push({ name: 'Carotenoids / xanthophylls', formula: 'C₄₀H₅₆O₂',          confidence: 'medium' });

  return groups;
}
