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
    desc:     '(IR − Green) / (IR + Green). Sensitive to deep canopy chlorophyll and nitrogen content.',
    requires: ['IR', 'Green'],
    range:    [-1, 1],
    colorLow: '#1e3a5f',
    colorHigh:'#86efac',
    compute:  (b, n) => ndiff(b.get('IR')!, b.get('Green')!, n),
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
  {
    key:      'mcari',
    name:     'Modified Chlorophyll Absorption Ratio Index',
    abbr:     'MCARI',
    desc:     '[(Green − Red) − 0.2 × (Green − Blue)] × (Green / Red). Sensitive to leaf chlorophyll concentration.',
    requires: ['Green', 'Red', 'Blue'],
    range:    [-2, 2],
    colorLow: '#1c1917',
    colorHigh:'#bbf7d0',
    compute:  (b, n) => {
      const g = b.get('Green')!; const r = b.get('Red')!; const bl = b.get('Blue')!;
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const ratio_gr = r[i] > 0 ? g[i] / r[i] : 0;
        out[i] = ((g[i] - r[i]) - 0.2 * (g[i] - bl[i])) * ratio_gr / 255;
      }
      return out;
    },
  },
  {
    key:      'nir_protein',
    name:     'NIR Protein Proxy (N–H overtone)',
    abbr:     'NIR-P',
    desc:     '(IR − Green) / (IR + Red). Elevated IR with suppressed Red/Green indicates N–H bonds (protein, amide groups) absorbing at ~850–910nm.',
    requires: ['IR', 'Green', 'Red'],
    range:    [-1, 1],
    colorLow: '#172554',
    colorHigh:'#fde68a',
    compute:  (b, n) => {
      const ir = b.get('IR')!; const g = b.get('Green')!; const r = b.get('Red')!;
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const num = ir[i] - (g[i] + r[i]) / 2;
        const den = ir[i] + (g[i] + r[i]) / 2;
        out[i] = den > 0 ? num / den : 0;
      }
      return out;
    },
  },
  {
    key:      'nir_fat',
    name:     'NIR Fat / Lipid Proxy (C–H overtone)',
    abbr:     'NIR-F',
    desc:     'IR / (Red + Green). High flat-spectrum NIR relative to visible indicates C–H bonds in fatty acids (~928–940nm).',
    requires: ['IR', 'Red', 'Green'],
    range:    [0, 4],
    colorLow: '#1c1917',
    colorHigh:'#fbbf24',
    compute:  (b, n) => {
      const ir = b.get('IR')!; const r = b.get('Red')!; const g = b.get('Green')!;
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const den = r[i] + g[i];
        out[i] = den > 0 ? Math.min(4, (ir[i] / den) * 255) : 0;
      }
      return out;
    },
  },
  {
    key:      'uv_ink',
    name:     'UV Ink / Fluorescence Discriminator',
    abbr:     'UV-Ink',
    desc:     '(UV − Blue) / (UV + Blue). Iron-gall and carbon inks absorb UV; fluorescent inks and optical brighteners reflect strongly. Used in forensic document analysis.',
    requires: ['UV', 'Blue'],
    range:    [-1, 1],
    colorLow: '#1e1b4b',
    colorHigh:'#fde68a',
    compute:  (b, n) => ndiff(b.get('UV')!, b.get('Blue')!, n),
  },
  {
    key:      'ndwi2',
    name:     'Water Content Index (NIR–Red)',
    abbr:     'WCI',
    desc:     '(Red − IR) / (Red + IR). Sensitive to free water and O–H bonds (~970nm overtone). High values → wet/aqueous samples.',
    requires: ['Red', 'IR'],
    range:    [-1, 1],
    colorLow: '#713f12',
    colorHigh:'#7dd3fc',
    compute:  (b, n) => ndiff(b.get('Red')!, b.get('IR')!, n),
  },
];

// ── Material spectral signatures ─────────────────────────────────────────────

export interface MaterialSig {
  name: string;
  desc: string;
  sig:  [number, number, number, number, number]; // [UV, Blue, Green, Red, IR] 0-1
}

export const MATERIAL_SIGNATURES: MaterialSig[] = [
  // ── Vegetation ──────────────────────────────────────────────────────────────
  { name: 'Healthy Leaf',        desc: 'Chlorophyll absorption in Red+Blue, high IR reflectance (leaf cell structure)', sig: [0.05, 0.10, 0.35, 0.12, 0.85] },
  { name: 'Stressed Vegetation', desc: 'Reduced IR, elevated Red — chlorophyll degradation, early senescence',          sig: [0.06, 0.12, 0.30, 0.25, 0.55] },
  { name: 'Dry/Senescent Leaf',  desc: 'Degraded chlorophyll, high Red reflectance, reduced IR (cell collapse)',        sig: [0.08, 0.15, 0.32, 0.40, 0.45] },
  // ── Soils ───────────────────────────────────────────────────────────────────
  { name: 'Bare Soil (Moist)',   desc: 'Gradual increase UV→IR; O–H overtone suppresses NIR',                           sig: [0.10, 0.15, 0.22, 0.28, 0.38] },
  { name: 'Bare Soil (Dry)',     desc: 'High, flat reflectance across all bands — low moisture',                        sig: [0.20, 0.28, 0.35, 0.42, 0.55] },
  { name: 'Iron-Rich Soil',      desc: 'Fe₂O₃/Fe₃O₄: elevated Red vs Blue (redness index), moderate UV',               sig: [0.08, 0.14, 0.30, 0.55, 0.60] },
  { name: 'Humic/Organic Soil',  desc: 'UV fluorescence from humic acids; dark visible spectrum, moderate IR',          sig: [0.35, 0.12, 0.18, 0.20, 0.30] },
  // ── Water & Surfaces ────────────────────────────────────────────────────────
  { name: 'Water / Wet Surface', desc: 'Strong O–H absorption suppresses IR; low reflectance overall',                  sig: [0.08, 0.10, 0.14, 0.06, 0.02] },
  { name: 'Plastic (White)',     desc: 'Uniformly high reflectance — no chemical absorption features',                  sig: [0.75, 0.80, 0.82, 0.83, 0.85] },
  { name: 'Plastic (Black)',     desc: 'Uniformly low — carbon black absorbs across all bands',                         sig: [0.03, 0.04, 0.04, 0.04, 0.05] },
  // ── Documents & Forensic ────────────────────────────────────────────────────
  { name: 'White Paper (OB)',    desc: 'Optical brightener stilbene derivative: very high UV fluorescence',              sig: [0.92, 0.85, 0.83, 0.82, 0.70] },
  { name: 'Paper (No Brightener)',desc: 'Old/unbleached paper — UV ~= Blue, no fluorescent boost',                     sig: [0.55, 0.58, 0.60, 0.60, 0.58] },
  { name: 'Iron-Gall Ink',       desc: 'Absorbs UV strongly; dark in visible and NIR — classic forensic signature',     sig: [0.02, 0.05, 0.06, 0.06, 0.08] },
  { name: 'Carbon/India Ink',    desc: 'Flat low absorption across all bands including UV; no fluorescence',             sig: [0.04, 0.04, 0.04, 0.04, 0.04] },
  { name: 'Security Ink (UV-F)', desc: 'High UV fluorescence; very low visible — used in currency and documents',       sig: [0.85, 0.08, 0.06, 0.05, 0.05] },
  { name: 'Blue Ballpoint Ink',  desc: 'Absorbs Red; moderate Green/Blue; NIR transparent — dye-based formulation',    sig: [0.10, 0.55, 0.40, 0.15, 0.65] },
  // ── Biological / Skin ───────────────────────────────────────────────────────
  { name: 'Human Skin (Light)',  desc: 'High Red/IR (hemoglobin + scatter); UV absorbs (melanin)',                      sig: [0.10, 0.28, 0.48, 0.70, 0.78] },
  { name: 'Human Skin (Dark)',   desc: 'Higher melanin — UV/Blue suppressed; Red and IR moderately reduced',            sig: [0.05, 0.15, 0.28, 0.45, 0.60] },
  // ── Food / Organic ──────────────────────────────────────────────────────────
  { name: 'Fresh Red Meat',      desc: 'Oxymyoglobin: high Red absorption; IR moderate (water + fat); UV low',         sig: [0.05, 0.12, 0.20, 0.55, 0.45] },
  { name: 'Oxidised Meat',       desc: 'Metmyoglobin: brown shift — elevated Red/Blue ratio; less saturated red',      sig: [0.06, 0.22, 0.30, 0.42, 0.40] },
  { name: 'Organic Dye/UV-F',   desc: 'Aromatic ring fluorophore: high UV response, low visible emission',             sig: [0.80, 0.30, 0.25, 0.20, 0.15] },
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
  const ndvi   = indexValues['ndvi']       ?? 0;
  const ndwi   = indexValues['ndwi']       ?? 0;
  const uvf    = indexValues['uv_vis']     ?? 0;
  const ri     = indexValues['ri']         ?? 0;
  const bg     = indexValues['blue_green'] ?? 1;
  const cig    = indexValues['ci_green']   ?? 0;
  const rb     = indexValues['red_blue']   ?? 0;
  const nirP   = indexValues['nir_protein']?? 0;
  const nirF   = indexValues['nir_fat']    ?? 0;
  const uvInk  = indexValues['uv_ink']     ?? 0;
  const wci    = indexValues['ndwi2']      ?? 0;
  const mcari  = indexValues['mcari']      ?? 0;

  // ── Chlorophyll / vegetation pigments ────────────────────────────────────
  if (ndvi > 0.5 || mcari > 0.3)
    groups.push({ name: 'Chlorophyll-a',              formula: 'C₅₅H₇₂MgN₄O₅',       confidence: 'high'   });
  else if (ndvi > 0.2)
    groups.push({ name: 'Carotenoids / Chlorophyll-b',formula: 'C₄₀H₅₆ / C₅₅H₇₀MgN₄O₆', confidence: 'medium' });

  if (cig > 3)
    groups.push({ name: 'Porphyrin ring (dense Chl)',  formula: 'C₂₀H₁₄N₄',            confidence: 'medium' });

  if (rb > 2)
    groups.push({ name: 'Carotenoids / Xanthophylls',  formula: 'C₄₀H₅₆O₂',            confidence: 'medium' });

  // ── Water / O–H bonds ────────────────────────────────────────────────────
  // wci > 0 → Red > IR → O-H overtone absorbs NIR → free water
  if (wci > 0.15 || ndwi > 0.2)
    groups.push({ name: 'Free water (O–H stretch)',    formula: 'H₂O',                   confidence: 'high'   });
  else if (wci > 0.05 || ndwi > 0.05)
    groups.push({ name: 'Bound water / hydroxyl groups', formula: '–OH',                 confidence: 'medium' });

  // ── N–H bonds — proteins ─────────────────────────────────────────────────
  // NIR-P > 0.2 → IR dominates (g+r)/2 → N–H overtone at 850-910nm
  if (nirP > 0.25)
    groups.push({ name: 'Protein / N–H bonds (amide)', formula: '–NH₂ / –CO–NH–',        confidence: 'high'   });
  else if (nirP > 0.12)
    groups.push({ name: 'Peptide bonds (N–H overtone)', formula: '–CO–NH–',               confidence: 'medium' });

  // ── C–H bonds — lipids/fats ───────────────────────────────────────────────
  // NIR-F high → flat NIR spectrum → C–H at 928-940nm
  if (nirF > 2.0)
    groups.push({ name: 'Lipids / Fatty acids (C–H)',  formula: '–CH₂–CH₂– (alkyl)',      confidence: 'high'   });
  else if (nirF > 1.2)
    groups.push({ name: 'Aliphatic C–H bonds',         formula: '–CH₃ / –CH₂–',           confidence: 'medium' });

  // ── UV fluorescence ───────────────────────────────────────────────────────
  if (uvf > 1.5)
    groups.push({ name: 'Fluorescent aromatics',       formula: 'Polycyclic aromatic',     confidence: 'high'   });
  else if (uvf > 0.8)
    groups.push({ name: 'Optical brighteners',         formula: 'Stilbene derivatives',    confidence: 'medium' });

  // ── Forensic / document ink discrimination ───────────────────────────────
  // uvInk > 0.3 → UV > Blue → paper optical brightener or UV-fluorescent ink
  if (uvInk > 0.30)
    groups.push({ name: 'Optical brightener / UV-ink', formula: 'Fluorescent dye (OB)',    confidence: 'high'   });
  // uvInk < -0.3 → Blue > UV → iron-gall or carbon ink absorbs UV
  else if (uvInk < -0.30)
    groups.push({ name: 'UV-absorbing ink',            formula: 'Iron-gall / Carbon ink',  confidence: 'high'   });

  // ── Iron oxides ───────────────────────────────────────────────────────────
  if (ri > 2)
    groups.push({ name: 'Iron oxides',                 formula: 'Fe₂O₃ / Fe₃O₄',           confidence: 'high'   });

  // ── Humic / organic matter ────────────────────────────────────────────────
  if (bg < 0.8)
    groups.push({ name: 'Humic acids',                 formula: 'Degraded organics (HA)',  confidence: 'medium' });

  return groups;
}
