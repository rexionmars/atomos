// ── Domain-specific spectral models: soil and meat ───────────────────────────
// All functions operate on normalized reflectance spectra (0-1 per band).
// References: empirical MSI/NIR literature for 5-band systems (UV+RGB+IR).


// ── Shared types ──────────────────────────────────────────────────────────────

export type Spectrum = {
  UV:   number;
  Blue: number;
  Green:number;
  Red:  number;
  IR:   number;
};

function get(s: Partial<Spectrum>, b: keyof Spectrum): number {
  return s[b] ?? 0;
}

// ── Soil indices ──────────────────────────────────────────────────────────────

export interface SoilIndices {
  // Organic matter proxy: dark soils absorb more in visible
  // OM ∝ -(R_Blue + R_Green + R_Red) / 3   (inverse brightness)
  organicMatterProxy:  number; // 0-1, higher = more OM estimated

  // Moisture proxy via IR absorption (moist soil absorbs more NIR)
  // WI = (R_Green - R_IR) / (R_Green + R_IR)
  moistureIndex:       number; // -1 to 1, higher = wetter

  // Iron-oxide content (Fe³⁺ raises Red vs Blue reflectance)
  // RI = R_Red² / (R_Blue × R_Green³)   [classical redness index]
  rednessIndex:        number; // 0-20

  // Coloration index: differentiates red clay from pale silica
  // CI = (R_Red - R_Blue) / R_Green
  colorationIndex:     number; // -2 to 2

  // Brightness (overall albedo)
  // BI = sqrt((R² + G² + B²) / 3)
  brightnessIndex:     number; // 0-1

  // UV fluorescence — humic/fulvic acids fluoresce at 365 nm excitation
  // HI = R_UV / R_Blue
  humicIndex:          number; // 0-5

  // Transformed Soil-Adjusted Vegetation Index (if vegetation present)
  // TSAVI variant: (IR - Red) / (IR + Red + 0.5)
  tsavi:               number; // -1 to 1

  // Estimated texture class (qualitative)
  textureClass: 'Clay' | 'Silty' | 'Sandy' | 'Loam' | 'Unknown';
}

export function computeSoilIndices(s: Partial<Spectrum>): SoilIndices {
  const uv = get(s, 'UV'), b = get(s, 'Blue'), g = get(s, 'Green');
  const r  = get(s, 'Red'), ir = get(s, 'IR');

  const organicMatterProxy = Math.max(0, 1 - (b + g + r) / 3);

  const moistureIndex = (g + ir) > 0 ? (g - ir) / (g + ir) : 0;

  const ri_denom = b * g * g * g;
  const rednessIndex = ri_denom > 0.001 ? Math.min(20, (r * r) / ri_denom) : 0;

  const colorationIndex = g > 0 ? (r - b) / g : 0;

  const brightnessIndex = Math.sqrt((r * r + g * g + b * b) / 3);

  const humicIndex = b > 0.01 ? Math.min(5, uv / b) : 0;

  const tsavi_denom = ir + r + 0.5;
  const tsavi = tsavi_denom !== 0 ? 1.5 * (ir - r) / tsavi_denom : 0;

  // Texture heuristic from spectral slope & brightness
  let textureClass: SoilIndices['textureClass'] = 'Unknown';
  if (brightnessIndex < 0.15 && moistureIndex > 0.1)   textureClass = 'Clay';
  else if (rednessIndex > 1.5)                          textureClass = 'Silty';
  else if (brightnessIndex > 0.45 && colorationIndex < 0.2) textureClass = 'Sandy';
  else if (brightnessIndex > 0.2 && brightnessIndex < 0.45) textureClass = 'Loam';

  return {
    organicMatterProxy, moistureIndex, rednessIndex, colorationIndex,
    brightnessIndex, humicIndex, tsavi, textureClass,
  };
}

// Soil property estimates (empirical linear approximations)
// These are order-of-magnitude proxies only — real calibration required.
export interface SoilEstimates {
  organicCarbon_pct:  number | null; // % (OC)
  moisture_pct:       number | null; // % volumetric
  ironOxide_rel:      number;        // relative 0-1
  ph_estimate:        number | null; // 4-8 rough
}

export function estimateSoilProperties(idx: SoilIndices): SoilEstimates {
  // OC ≈ 2-15%: inverse brightness + humic fluorescence
  const organicCarbon_pct = Math.max(0, Math.min(15,
    idx.organicMatterProxy * 12 + idx.humicIndex * 0.5
  ));

  // Moisture ≈ 0-50%: NDWI proxy
  const moisture_pct = Math.max(0, Math.min(50,
    (idx.moistureIndex + 1) / 2 * 45
  ));

  const ironOxide_rel = Math.min(1, idx.rednessIndex / 10);

  // pH rough heuristic: high iron → more acidic; high OM → slightly acidic
  const ph_estimate = Math.max(4, Math.min(8,
    7 - ironOxide_rel * 1.5 - idx.organicMatterProxy * 0.8
  ));

  return { organicCarbon_pct, moisture_pct, ironOxide_rel, ph_estimate };
}

// ── Meat / food indices ───────────────────────────────────────────────────────

export interface MeatIndices {
  // ── Absorbance-based oxidation (A660/A530) ──────────────────────────────────
  // MetMb absorbs at 632 nm, OxyMb at 543 nm.
  // Higher ratio → more MetMb → more oxidised.
  oxidationIndex:      number; // 0-4, absorbance ratio A660/A530

  // ── Water / fat / protein proxies ───────────────────────────────────────────
  waterProxy:          number; // 0-1, 1 - IR (O-H overtone ~970 nm)
  fatProxy:            number; // 0-3, IR/(R+G) — C-H overtone proxy
  uvFluorescenceIndex: number; // 0-5, UV/R — oxidation metabolites (365 nm)
  browningIndex:       number; // -1 to 1, (R-G)/(R+G) — surface browning
  rednessProxy:        number; // -50 to 100, a* proxy
  proteinDenaturProxy: number; // -1 to 1, (G-IR)/(G+IR) — denaturation

  // ── Krzywicki-approximated myoglobin redox forms ─────────────────────────────
  // Approximation: Green(530)≈525 nm, Blue(450)≈473 nm, IR(850)≈700 nm baseline.
  pctOxymyoglobin:    number; // % OxyMb — bright red, fresh surface
  pctMetmyoglobin:    number; // % MetMb — brown, oxidised
  pctDeoxymyoglobin:  number; // % DeoxyMb — purple, interior / vacuum pack

  // ── Colour stability ─────────────────────────────────────────────────────────
  // R660/R530: lower = more stable red colour (OxyMb dominant).
  colorStabilityIndex: number; // 0-6
  // CIE a* proxy: 60*(R-B) + 20*(R-G).
  cieAStarProxy:       number; // typically -20 to 60

  // ── TVB-N freshness ratio ───────────────────────────────────────────────────
  // Absorbance ratio A530/A660 ≈ A576/A540 from literature.
  // Fresh ≈ 2.7, sub-fresh ≈ 1.4, degraded < 1.0.
  tvbnFreshnessRatio:  number; // 0-4

  // ── Classification ──────────────────────────────────────────────────────────
  freshnessClass: 'Fresh' | 'Moderate' | 'Degraded' | 'Unknown';
}

export function computeMeatIndices(s: Partial<Spectrum>): MeatIndices {
  // IR (850 nm) excluded — on-board IR LEDs are too weak for reliable reflectance.
  const uv = get(s, 'UV'), b = get(s, 'Blue'), g = get(s, 'Green');
  const r  = get(s, 'Red');

  // Atenuância: A(λ) = -log10(R(λ))  — Beer-Lambert base 10
  const absv = (v: number) => -Math.log10(Math.max(v, 1e-4));
  const Ag = absv(g), Ab = absv(b), Ar = absv(r);

  // Oxidation: A660/A530
  const oxidationIndex = Ag > 1e-4 ? Math.min(4, Ar / Ag) : 1.0;

  // IR-dependent proxies zeroed out
  const waterProxy = 0;
  const fatProxy   = 0;

  const uvFluorescenceIndex = r > 0.01 ? Math.min(5, uv / r) : 0;

  const bg_denom = r + g;
  const browningIndex = bg_denom > 0 ? (r - g) / bg_denom : 0;

  const rgb_sum = r + g + b + 0.001;
  const rednessProxy = 100 * (r - g) / rgb_sum;

  // Protein denaturation proxy: (G - R) / (G + R)
  const gr_denom = g + r;
  const proteinDenaturProxy = gr_denom > 0 ? (g - r) / gr_denom : 0;

  // Myoglobin redox partitioning via absorbance-ratio method (mirrors Python exactly)
  // OxyMb∝A530/A660, MetMb∝A660/A530, DeoxyMb∝A450/A530
  const sOxy   = Math.min(4, Ag / Math.max(Ar, 1e-4));
  const sMet   = Math.min(4, Ar / Math.max(Ag, 1e-4));
  const sDeoxy = Math.min(4, Ab / Math.max(Ag, 1e-4));
  const totalS = sOxy + sMet + sDeoxy;
  const pctOxymyoglobin   = totalS > 1e-6 ? (sOxy   / totalS) * 100 : 33.3;
  const pctMetmyoglobin   = totalS > 1e-6 ? (sMet   / totalS) * 100 : 33.3;
  const pctDeoxymyoglobin = totalS > 1e-6 ? (sDeoxy / totalS) * 100 : 33.3;

  // Colour stability: R660/R530 — lower = more stable red
  const colorStabilityIndex = g > 0.01 ? Math.min(6, r / g) : 0;

  // CIE a* proxy
  const cieAStarProxy = 60 * (r - b) + 20 * (r - g);

  // TVB-N freshness ratio: A530/A660 (Fresh ≈ 2.7, sub-fresh ≈ 1.4, degraded < 1.0)
  const tvbnFreshnessRatio = Ar > 1e-4 ? Math.min(5, Ag / Ar) : 1.0;

  // Freshness classification — VIS bands only (IR excluded)
  let freshnessClass: MeatIndices['freshnessClass'] = 'Unknown';
  if (tvbnFreshnessRatio > 1.8 && oxidationIndex < 0.5 && uvFluorescenceIndex < 1.2)
    freshnessClass = 'Fresh';
  else if (tvbnFreshnessRatio > 1.0 && oxidationIndex < 0.9 && uvFluorescenceIndex < 2.0)
    freshnessClass = 'Moderate';
  else
    freshnessClass = 'Degraded';

  return {
    oxidationIndex, waterProxy, fatProxy, uvFluorescenceIndex,
    browningIndex, rednessProxy, proteinDenaturProxy,
    pctOxymyoglobin, pctMetmyoglobin, pctDeoxymyoglobin,
    colorStabilityIndex, cieAStarProxy, tvbnFreshnessRatio,
    freshnessClass,
  };
}

// Meat property estimates (empirical proxies)
export interface MeatEstimates {
  water_pct:     number; // % (typical beef 65-75%)
  fat_pct:       number; // % (0-30%)
  freshness_pct: number; // 0-100% subjective score
  ph_estimate:   number | null; // 5.4-6.8 for meat
}

export function estimateMeatProperties(idx: MeatIndices): MeatEstimates {
  // Water and fat not estimated — IR LEDs unreliable on this hardware.
  const water_pct = 0;
  const fat_pct   = 0;

  const freshness_pct = Math.max(0, Math.min(100,
    idx.pctOxymyoglobin * 0.6
    + (1 - idx.pctMetmyoglobin / 100) * 25
    - idx.oxidationIndex * 8
    - idx.uvFluorescenceIndex * 3
  ));

  const ph_estimate = Math.max(5.4, Math.min(6.8,
    5.5 + idx.oxidationIndex * 0.15 + (1 - idx.pctOxymyoglobin / 100) * 0.5
  ));

  return { water_pct, fat_pct, freshness_pct, ph_estimate };
}

// ── GLCM texture descriptor (fast approximation) ──────────────────────────────
// Computes contrast and homogeneity from a luminance region.
// Input: flat Float32Array of pixel values, w × h region.

export interface GLCMFeatures {
  contrast:    number;
  homogeneity: number;
  energy:      number;
  entropy:     number;
}

export function computeGLCM(lum: Float32Array, w: number, h: number, levels = 16): GLCMFeatures {
  // Build co-occurrence matrix (horizontal neighbor, distance=1)
  const mat = new Float32Array(levels * levels);
  let total = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w - 1; x++) {
      const i = Math.min(levels - 1, Math.floor(lum[y * w + x] / 256 * levels));
      const j = Math.min(levels - 1, Math.floor(lum[y * w + x + 1] / 256 * levels));
      mat[i * levels + j]++;
      mat[j * levels + i]++;
      total += 2;
    }
  }
  if (total === 0) return { contrast: 0, homogeneity: 1, energy: 1, entropy: 0 };

  let contrast = 0, homogeneity = 0, energy = 0, entropy = 0;
  for (let i = 0; i < levels; i++) {
    for (let j = 0; j < levels; j++) {
      const p = mat[i * levels + j] / total;
      if (p === 0) continue;
      contrast    += p * (i - j) ** 2;
      homogeneity += p / (1 + (i - j) ** 2);
      energy      += p * p;
      entropy     -= p * Math.log2(p);
    }
  }
  return { contrast, homogeneity, energy, entropy };
}

// ── Absorbance-based feature vector ──────────────────────────────────────────
// Converts reflectance to absorbance and returns a 5-element vector.

export function reflectanceToAbsorbanceVector(s: Partial<Spectrum>): Partial<Spectrum> {
  const out: Partial<Spectrum> = {};
  for (const [k, v] of Object.entries(s)) {
    (out as Record<string, number>)[k] = v > 0 ? -Math.log(Math.min(1, v)) : 0;
  }
  return out;
}

// ── PLS-like score (simplified 1-component) ───────────────────────────────────
// Mimics PLS regression: computes inner product of spectrum with a loadings vector.
// Loadings are tuned per application (soil OM, meat water, etc.).

// Soil organic matter: UV fluorescence (humic acids) positive; high visible = low OM
const SOIL_OM_LOADINGS:       Partial<Spectrum> = { UV: 0.45, Blue: -0.45, Green: -0.35, Red: -0.30, IR: -0.10 };
// Soil moisture: O-H overtone suppresses NIR; green moderate
const SOIL_MOISTURE_LOADINGS: Partial<Spectrum> = { UV: 0.05, Blue: 0.15, Green: 0.35, Red: 0.05, IR: -0.70 };
// Meat water: free water absorbs NIR (O-H overtone ~970nm)
const MEAT_WATER_LOADINGS:    Partial<Spectrum> = { UV: 0.00, Blue: 0.05, Green: 0.15, Red: 0.05, IR: -0.85 };
// Meat fat: C-H overtone at 928-940nm → NIR positive; fat spectrum flat → visible moderate
const MEAT_FAT_LOADINGS:      Partial<Spectrum> = { UV: 0.05, Blue: 0.20, Green: 0.25, Red: 0.20, IR:  0.65 };

function plsScore(spectrum: Partial<Spectrum>, loadings: Partial<Spectrum>): number {
  let score = 0;
  for (const [k, w] of Object.entries(loadings)) {
    score += (spectrum[k as keyof Spectrum] ?? 0) * (w as number);
  }
  return score;
}

export interface PLSEstimates {
  soil_om_score:       number;
  soil_moisture_score: number;
  meat_water_score:    number;
  meat_fat_score:      number;
}

export function computePLSScores(spectrum: Partial<Spectrum>): PLSEstimates {
  return {
    soil_om_score:       plsScore(spectrum, SOIL_OM_LOADINGS),
    soil_moisture_score: plsScore(spectrum, SOIL_MOISTURE_LOADINGS),
    meat_water_score:    plsScore(spectrum, MEAT_WATER_LOADINGS),
    meat_fat_score:      plsScore(spectrum, MEAT_FAT_LOADINGS),
  };
}

// ── Mode detection heuristic ──────────────────────────────────────────────────
// Guess whether the sample is soil or meat from spectral shape.

export type SampleMode = 'soil' | 'meat' | 'vegetation' | 'forensic_document' | 'unknown';

export function detectSampleMode(s: Partial<Spectrum>): SampleMode {
  const uv = get(s, 'UV');
  const b  = get(s, 'Blue');
  const g  = get(s, 'Green');
  const r  = get(s, 'Red');
  const ir = get(s, 'IR');

  const ndvi   = (ir + r) > 0 ? (ir - r) / (ir + r) : 0;
  const uvBlue = b > 0.01 ? uv / b : 0;

  // Forensic document: high visible reflectance (white substrate), UV near or above Blue
  // Paper with optical brightener: uvBlue >> 1; old paper/ink: uvBlue < 0.4
  const visAvg = (b + g + r) / 3;
  if (visAvg > 0.55 && ir > 0.55)
    return 'forensic_document';

  // Ink on paper: very dark (low reflectance all bands)
  if (visAvg < 0.12 && ir < 0.15 && uv < 0.15)
    return 'forensic_document';

  // UV fluorescence spike (security ink / brightener)
  if (uvBlue > 1.4 && visAvg > 0.4)
    return 'forensic_document';

  if (ndvi > 0.3)
    return 'vegetation';

  if (r > 0.3 && r > g * 1.3 && ir < 0.65)
    return 'meat';

  if (ir > 0.3 && r < 0.5)
    return 'soil';

  return 'unknown';
}
