"""
Core spectral analysis engine.
All computations that were previously done in JS (spectral.ts / domain_models.ts)
are implemented here with numpy for accuracy and speed.
"""

from __future__ import annotations

import base64
import io
import json
import math
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

import numpy as np
from PIL import Image

from .spectral_constants import BAND_ORDER, MATERIAL_SIGNATURES, MODE_DETECTION_MIN_SCORE

# ── PLS model registry ────────────────────────────────────────────────────────
# Loaded once at import time; stays None if models/soil_manifest.json is absent.

_MODELS_DIR   = Path(__file__).parent.parent / "models"
_soil_models:  dict[str, object] = {}   # property_name → fitted sklearn Pipeline
_soil_metrics: dict[str, dict]   = {}   # property_name → {r2_cv, rmse_cv, y_mean, y_std}
_MSI_BAND_ORDER = ["UV", "Blue", "Green", "Red", "IR"]  # order expected by PLS input


def _load_soil_models() -> None:
    """Load all soil PLS pipelines from models/soil_*.joblib if available."""
    manifest_path = _MODELS_DIR / "soil_manifest.json"
    if not manifest_path.exists():
        return
    try:
        import joblib
        manifest = json.loads(manifest_path.read_text())
        for m in manifest.get("models", []):
            target = m["target"]
            model_path = _MODELS_DIR / f"soil_{target}.joblib"
            if model_path.exists():
                data = joblib.load(model_path)
                _soil_models[target]  = data["pipeline"]
                _soil_metrics[target] = data["metrics"]
    except Exception:
        pass  # models are optional — heuristics remain as fallback


_load_soil_models()


def _spectrum_to_pls_input(s: "Spectrum") -> np.ndarray | None:
    """Convert a Spectrum dict → (1×5) SNV-normalised float32 array for PLS."""
    vals = np.array([s.get(b, 0.0) for b in _MSI_BAND_ORDER], dtype=np.float32)
    if vals.sum() == 0:
        return None
    # SNV: zero-mean, unit-std per sample
    mu  = vals.mean()
    sig = vals.std() + 1e-10
    return ((vals - mu) / sig).reshape(1, -1)


def _pls_predict(target: str, X: np.ndarray) -> tuple[float, float] | None:
    """
    Run a loaded PLS pipeline.
    Returns (predicted_value, r2_cv) or None if model not available.
    """
    pipe = _soil_models.get(target)
    if pipe is None:
        return None
    val = float(pipe.predict(X)[0])
    r2  = _soil_metrics[target]["r2_cv"]
    return val, r2

# ── Types ─────────────────────────────────────────────────────────────────────

Spectrum = dict[str, float]  # band → reflectance 0-1


# ── Image decoding ─────────────────────────────────────────────────────────────

def decode_dataurl(data_url: str) -> np.ndarray:
    """Decode a base64 PNG/JPEG dataUrl → float32 luminance array (H×W), 0–255."""
    header, b64 = data_url.split(",", 1)
    raw = base64.b64decode(b64)
    img = Image.open(io.BytesIO(raw)).convert("RGB")
    arr = np.asarray(img, dtype=np.float32)
    # BT.601 luminance
    lum = 0.299 * arr[:, :, 0] + 0.587 * arr[:, :, 1] + 0.114 * arr[:, :, 2]
    return lum


def extract_channel(data_url: str, channel: Literal["r", "g", "b", "lum"]) -> np.ndarray:
    """Return a single float32 channel (H×W) from a dataUrl."""
    header, b64 = data_url.split(",", 1)
    raw = base64.b64decode(b64)
    img = Image.open(io.BytesIO(raw)).convert("RGB")
    arr = np.asarray(img, dtype=np.float32)
    if channel == "r":   return arr[:, :, 0]
    if channel == "g":   return arr[:, :, 1]
    if channel == "b":   return arr[:, :, 2]
    return 0.299 * arr[:, :, 0] + 0.587 * arr[:, :, 1] + 0.114 * arr[:, :, 2]


# ── Calibration ───────────────────────────────────────────────────────────────

def calibrate(
    raw: np.ndarray,
    dark: np.ndarray | None = None,
    white: np.ndarray | None = None,
) -> np.ndarray:
    """
    Full calibration pipeline:
      1. Dark-current subtraction
      2. White-reference normalisation  (Beer-Lambert: R = I_c / I_white × 255)
      3. Flat-field gain correction     (gain clamped [0.5, 2.0])
    """
    data = raw.copy()

    if dark is not None:
        data = np.maximum(0.0, data - dark)

    if white is not None:
        # White-reference normalisation
        mean_white = white.mean()
        min_white = max(10.0, mean_white * 0.1)
        safe_white = np.maximum(white, min_white)
        data = np.minimum(255.0, (data / safe_white) * 255.0)

        # Flat-field gain
        gain = np.clip(mean_white / safe_white, 0.5, 2.0)
        data = np.minimum(255.0, data * gain)

    return data


def snv_normalize(spectrum: Spectrum) -> Spectrum:
    """Standard Normal Variate — removes multiplicative scatter."""
    vals = np.array(list(spectrum.values()), dtype=np.float64)
    mean = vals.mean()
    std = vals.std() or 1.0
    return {k: float((v - mean) / std) for k, v in spectrum.items()}


def to_absorbance(spectrum: Spectrum) -> Spectrum:
    """Beer–Lambert: A(λ) = -log(R(λ)). Input: reflectance 0-1."""
    return {k: float(-math.log(max(v, 1e-6))) for k, v in spectrum.items()}


# ── Band statistics ────────────────────────────────────────────────────────────

@dataclass
class BandStats:
    band: str
    mean: float
    median: float
    stddev: float
    p25: float
    p75: float
    min: float
    max: float
    histogram: list[float]   # 32 bins, normalised 0-1


def compute_band_stats(lum: np.ndarray, band: str, bins: int = 32) -> BandStats:
    flat = lum.ravel()
    hist, _ = np.histogram(flat, bins=bins, range=(0, 255))
    norm_hist = hist / (hist.max() or 1)
    return BandStats(
        band=band,
        mean=float(flat.mean()),
        median=float(np.median(flat)),
        stddev=float(flat.std()),
        p25=float(np.percentile(flat, 25)),
        p75=float(np.percentile(flat, 75)),
        min=float(flat.min()),
        max=float(flat.max()),
        histogram=norm_hist.tolist(),
    )


# ── Spectral indices ───────────────────────────────────────────────────────────

def _ndiff(a: float, b: float) -> float:
    return (a - b) / (a + b) if (a + b) > 0 else 0.0

def _ratio(a: float, b: float) -> float:
    return a / b if b > 0 else 0.0


@dataclass
class SpectralIndices:
    ndvi:        float   # (IR-Red)/(IR+Red)
    ndre:        float   # (IR-Green)/(IR+Green)  — nitrogen proxy
    ci_green:    float   # IR/Green - 1           — chlorophyll index
    ndwi:        float   # (Green-IR)/(Green+IR)  — water content
    uv_vis:      float   # UV/Green               — UV fluorescence
    blue_green:  float   # Blue/Green
    red_blue:    float   # Red/Blue               — oxidation/ripeness
    savi:        float   # Soil-adjusted vegetation
    ri:          float   # Redness index (iron oxide)
    uv_ir:       float   # (UV-IR)/(UV+IR)
    mcari:       float   # Modified chlorophyll absorption ratio
    nir_protein: float   # N-H overtone proxy (~850-910nm)
    nir_fat:     float   # C-H overtone proxy (~928-940nm)
    uv_ink:      float   # (UV-Blue)/(UV+Blue)    — forensic ink discriminator
    wci:         float   # (Red-IR)/(Red+IR)      — O-H water index


def compute_indices(s: Spectrum) -> SpectralIndices:
    uv = s.get("UV", 0); b = s.get("Blue", 0)
    g  = s.get("Green", 0); r = s.get("Red", 0)
    ir = s.get("IR", 0)

    savi_denom = ir + r + 0.5
    mcari_r = r / g if g > 0 else 0
    nir_vis = (g + r) / 2
    nir_vis_denom = ir + nir_vis
    fat_denom = r + g + 1e-4

    return SpectralIndices(
        ndvi        = _ndiff(ir, r),
        ndre        = _ndiff(ir, g),
        ci_green    = max(0.0, _ratio(ir, g) - 1),
        ndwi        = _ndiff(g, ir),
        uv_vis      = _ratio(uv, g),
        blue_green  = _ratio(b, g),
        red_blue    = _ratio(r, b),
        savi        = 1.5 * (ir - r) / savi_denom if savi_denom else 0,
        ri          = min(20.0, (r * r) / (b * g * g * g)) if (b * g * g * g) > 1e-6 else 0,
        uv_ir       = _ndiff(uv, ir),
        mcari       = ((g - r) - 0.2 * (g - b)) * mcari_r / 255,
        nir_protein = (ir - nir_vis) / nir_vis_denom if nir_vis_denom > 0 else 0,
        nir_fat     = min(3.0, ir / fat_denom) * 255 / 255,
        uv_ink      = _ndiff(uv, b),
        wci         = _ndiff(r, ir),
    )


# ── Functional group inference ────────────────────────────────────────────────

@dataclass
class FunctionalGroup:
    name: str
    formula: str
    confidence: Literal["high", "medium", "low"]


def infer_functional_groups(idx: SpectralIndices) -> list[FunctionalGroup]:
    groups: list[FunctionalGroup] = []

    # Chlorophyll / vegetation pigments
    if idx.ndvi > 0.5 or idx.mcari > 0.3:
        groups.append(FunctionalGroup("Chlorophyll-a", "C₅₅H₇₂MgN₄O₅", "high"))
    elif idx.ndvi > 0.2:
        groups.append(FunctionalGroup("Carotenoids / Chlorophyll-b", "C₄₀H₅₆ / C₅₅H₇₀MgN₄O₆", "medium"))

    if idx.ci_green > 3:
        groups.append(FunctionalGroup("Porphyrin ring (dense Chl)", "C₂₀H₁₄N₄", "medium"))

    if idx.red_blue > 2:
        groups.append(FunctionalGroup("Carotenoids / Xanthophylls", "C₄₀H₅₆O₂", "medium"))

    # Water / O-H bonds
    if idx.wci > 0.15 or idx.ndwi > 0.2:
        groups.append(FunctionalGroup("Free water (O-H stretch)", "H₂O", "high"))
    elif idx.wci > 0.05 or idx.ndwi > 0.05:
        groups.append(FunctionalGroup("Bound water / hydroxyl groups", "-OH", "medium"))

    # N-H bonds — proteins
    if idx.nir_protein > 0.25:
        groups.append(FunctionalGroup("Protein / N-H bonds (amide)", "-NH₂ / -CO-NH-", "high"))
    elif idx.nir_protein > 0.12:
        groups.append(FunctionalGroup("Peptide bonds (N-H overtone)", "-CO-NH-", "medium"))

    # C-H bonds — lipids/fats
    if idx.nir_fat > 2.0:
        groups.append(FunctionalGroup("Lipids / Fatty acids (C-H)", "-CH₂-CH₂- (alkyl)", "high"))
    elif idx.nir_fat > 1.2:
        groups.append(FunctionalGroup("Aliphatic C-H bonds", "-CH₃ / -CH₂-", "medium"))

    # UV fluorescence
    if idx.uv_vis > 1.5:
        groups.append(FunctionalGroup("Fluorescent aromatics", "Polycyclic aromatic", "high"))
    elif idx.uv_vis > 0.8:
        groups.append(FunctionalGroup("Optical brighteners", "Stilbene derivatives", "medium"))

    # Forensic / document ink discrimination
    if idx.uv_ink > 0.30:
        groups.append(FunctionalGroup("Optical brightener / UV-ink", "Fluorescent dye (OB)", "high"))
    elif idx.uv_ink < -0.30:
        groups.append(FunctionalGroup("UV-absorbing ink", "Iron-gall / Carbon ink", "high"))

    # Iron oxides
    if idx.ri > 2:
        groups.append(FunctionalGroup("Iron oxides", "Fe₂O₃ / Fe₃O₄", "high"))

    # Humic / organic matter
    if idx.blue_green < 0.8:
        groups.append(FunctionalGroup("Humic acids", "Degraded organics (HA)", "medium"))

    return groups


# ── Material classification ───────────────────────────────────────────────────

def cosine_similarity(a: list[float], b: list[float]) -> float:
    va, vb = np.array(a), np.array(b)
    denom = np.linalg.norm(va) * np.linalg.norm(vb)
    return float(np.dot(va, vb) / denom) if denom > 0 else 0.0


@dataclass
class MaterialMatch:
    name: str
    score: float


def classify_material(spectrum: Spectrum) -> list[MaterialMatch]:
    order = [b for b in BAND_ORDER if b in spectrum]
    vals  = [spectrum[b] for b in order]
    results = []
    for mat in MATERIAL_SIGNATURES:
        mat_vec = [mat["sig"][BAND_ORDER.index(b)] for b in order]
        results.append(MaterialMatch(name=mat["name"], score=cosine_similarity(vals, mat_vec)))
    results.sort(key=lambda m: m.score, reverse=True)
    return results


# ── Domain-specific models ────────────────────────────────────────────────────

SampleMode = Literal["soil", "meat", "vegetation", "forensic_document", "unknown"]


def detect_sample_mode(spectrum: Spectrum) -> SampleMode:
    """
    Classify the sample mode by voting across material spectral signatures.

    Each signature in MATERIAL_SIGNATURES carries a "mode" label. We compute
    cosine similarity between the input spectrum and every signature, keep only
    matches above MODE_DETECTION_MIN_SCORE, and return the mode with the
    highest accumulated score. Ties are broken by the single best-scoring
    signature inside each mode group.
    """
    order = [b for b in BAND_ORDER if b in spectrum]
    if not order:
        return "unknown"

    vals = np.array([spectrum[b] for b in order], dtype=np.float64)
    norm = np.linalg.norm(vals)
    if norm == 0:
        return "unknown"

    # Accumulate weighted votes per mode.
    mode_score: dict[str, float] = {}
    mode_best:  dict[str, float] = {}

    for mat in MATERIAL_SIGNATURES:
        mode = mat.get("mode", "unknown")
        if mode == "unknown":
            continue
        mat_vec = np.array([mat["sig"][BAND_ORDER.index(b)] for b in order], dtype=np.float64)
        mat_norm = np.linalg.norm(mat_vec)
        if mat_norm == 0:
            continue
        score = float(np.dot(vals, mat_vec) / (norm * mat_norm))
        if score < MODE_DETECTION_MIN_SCORE:
            continue
        mode_score[mode] = mode_score.get(mode, 0.0) + score
        if score > mode_best.get(mode, -1.0):
            mode_best[mode] = score

    if not mode_score:
        return "unknown"

    # Primary sort: best single match per mode; secondary: accumulated score.
    winner = max(mode_score, key=lambda m: (mode_best[m], mode_score[m]))
    return winner  # type: ignore[return-value]


@dataclass
class SoilAnalysis:
    organic_matter_proxy: float
    moisture_index: float
    redness_index: float
    coloration_index: float
    brightness_index: float
    humic_index: float
    tsavi: float
    texture_class: str
    # Estimated properties (PLS model when available, heuristic fallback)
    organic_carbon_pct: float | None
    total_carbon_pct:   float | None
    clay_pct:           float | None
    sand_pct:           float | None
    moisture_pct:       float | None
    iron_oxide_rel: float
    ph_estimate: float | None
    # Model confidence flags (r2_cv of the PLS model, None = heuristic)
    model_r2: dict[str, float] = field(default_factory=dict)
    pls_available: bool = False


def analyze_soil(s: Spectrum) -> SoilAnalysis:
    uv = s.get("UV", 0); b = s.get("Blue", 0)
    g  = s.get("Green", 0); r = s.get("Red", 0)
    ir = s.get("IR", 0)

    # ── Spectral indices (always computed) ────────────────────────────────────
    om_proxy   = max(0.0, 1.0 - (b + g + r) / 3)
    moisture   = _ndiff(g, ir)
    ri_denom   = b * g ** 3
    redness    = min(20.0, r ** 2 / ri_denom) if ri_denom > 1e-6 else 0.0
    coloration = (r - b) / g if g > 0 else 0.0
    brightness = math.sqrt((r**2 + g**2 + b**2) / 3)
    humic      = min(5.0, uv / b) if b > 0.01 else 0.0
    tsavi_d    = ir + r + 0.5
    tsavi      = 1.5 * (ir - r) / tsavi_d if tsavi_d else 0.0

    if brightness < 0.15 and moisture > 0.1:
        texture = "Clay"
    elif redness > 1.5:
        texture = "Silty"
    elif brightness > 0.45 and coloration < 0.2:
        texture = "Sandy"
    elif 0.2 < brightness < 0.45:
        texture = "Loam"
    else:
        texture = "Unknown"

    fe_rel = min(1.0, redness / 10)

    # ── PLS model predictions ─────────────────────────────────────────────────
    X = _spectrum_to_pls_input(s)
    model_r2: dict[str, float] = {}
    pls_available = bool(_soil_models) and X is not None

    def pls(target: str, lo: float, hi: float) -> float | None:
        """Predict, clamp to physical range, record r2."""
        if X is None:
            return None
        res = _pls_predict(target, X)
        if res is None:
            return None
        val, r2 = res
        model_r2[target] = r2
        return float(np.clip(val, lo, hi))

    oc_pct_pls    = pls("organic_carbon_pct", 0.0,  60.0)
    tc_pct_pls    = pls("total_carbon_pct",   0.0,  60.0)
    clay_pls      = pls("clay_pct",           0.0, 100.0)
    sand_pls      = pls("sand_pct",           0.0, 100.0)
    ph_pls        = pls("ph",                 3.5,   9.5)

    # ── Heuristic fallbacks (used when PLS not available) ─────────────────────
    oc_pct   = oc_pct_pls  if oc_pct_pls  is not None else max(0.0, min(15.0, om_proxy * 12 + humic * 0.5))
    tc_pct   = tc_pct_pls  if tc_pct_pls  is not None else oc_pct * 1.1
    clay_pct = clay_pls    if clay_pls    is not None else None
    sand_pct = sand_pls    if sand_pls    is not None else None
    moi_pct  = max(0.0, min(50.0, (moisture + 1) / 2 * 45))
    ph       = ph_pls      if ph_pls      is not None else max(4.0, min(8.0, 7.0 - fe_rel * 1.5 - om_proxy * 0.8))

    return SoilAnalysis(
        organic_matter_proxy=om_proxy, moisture_index=moisture,
        redness_index=redness, coloration_index=coloration,
        brightness_index=brightness, humic_index=humic,
        tsavi=tsavi, texture_class=texture,
        organic_carbon_pct=oc_pct, total_carbon_pct=tc_pct,
        clay_pct=clay_pct, sand_pct=sand_pct,
        moisture_pct=moi_pct, iron_oxide_rel=fe_rel, ph_estimate=ph,
        model_r2=model_r2, pls_available=pls_available,
    )


@dataclass
class MeatAnalysis:
    # ── Heuristic spectral indices ────────────────────────────────────────────
    oxidation_index: float        # R/B  — MetMb/Soret ratio; rises with oxidation
    water_proxy: float            # 1-IR — O-H overtone proxy
    fat_proxy: float              # IR/(R+G) — C-H overtone proxy
    uv_fluorescence_index: float  # UV/R — oxidation / microbial metabolites
    browning_index: float         # (R-G)/(R+G) — surface browning
    redness_proxy: float          # 100(R-G)/(R+G+B) — CIE a* proxy
    protein_denatur_proxy: float  # (G-IR)/(G+IR) — structural denaturation

    # ── Krzywicki-approximated myoglobin redox forms ──────────────────────────
    # Approximation using available bands:
    #   A_525 ≈ A_530 (Green),  A_473 ≈ A_450 (Blue),
    #   A_572 ≈ A_530 (best available), A_700 fixed at 0.04 (baseline estimate)
    # These are estimates only — exact Krzywicki requires 473/525/572/700 nm bands.
    pct_oxymyoglobin: float    # % OxyMb  — bright red (fresh)
    pct_metmyoglobin: float    # % MetMb  — brown (oxidized)
    pct_deoxymyoglobin: float  # % DeoxyMb — purple (vacuum/interior)

    # ── Colour stability indices ──────────────────────────────────────────────
    color_stability_index: float  # R660/R530 — lower = more stable red colour
    cie_a_star_proxy: float       # CIE a* estimated from VIS reflectance

    # ── TVB-N freshness proxy ─────────────────────────────────────────────────
    tvbn_freshness_ratio: float   # A530/A660 (absorbance) ≈ A576/A540 literature

    # ── Freshness classification ──────────────────────────────────────────────
    freshness_class: str          # "Fresh" | "Moderate" | "Degraded"

    # ── Estimated physical properties ────────────────────────────────────────
    water_pct: float
    fat_pct: float
    freshness_pct: float
    ph_estimate: float


def analyze_meat(s: Spectrum) -> MeatAnalysis:
    uv = s.get("UV", 0.0); b = s.get("Blue", 0.0)
    g  = s.get("Green", 0.0); r = s.get("Red", 0.0)
    ir = s.get("IR", 0.0)

    # ── Heuristic indices ─────────────────────────────────────────────────────
    # oxidation_index: absorbance-based A660/A530 — MetMb absorbs strongly at
    # 632 nm; OxyMb absorbs strongly at 543 nm.  Higher ratio → more MetMb.
    # Using reflectance-derived atenuância so the index is physically grounded.
    def _A(refl: float) -> float:
        return -math.log(max(refl, 1e-4))

    A_Green = _A(g)
    A_Blue  = _A(b)
    A_Red   = _A(r)
    A_IR    = _A(ir)

    oxidation = min(4.0, A_Red / A_Green) if A_Green > 1e-4 else 1.0
    water     = max(0.0, 1.0 - ir)
    fat       = min(3.0, ir / (r + g + 1e-4))
    uvf       = min(5.0, uv / r) if r > 0.01 else 0.0
    browning  = (r - g) / (r + g) if (r + g) > 0 else 0.0
    redness   = 100.0 * (r - g) / (r + g + b + 1e-4)
    gi_denom  = g + ir
    prot_den  = (g - ir) / gi_denom if gi_denom > 0 else 0.0

    # ── Krzywicki-approximated myoglobin redox forms ──────────────────────────
    # Band mapping:  Green(530) ≈ 525 nm isosbestic ref + 572 nm MetMb diag
    #                Blue(450)  ≈ 473 nm DeoxyMb diagnostic
    #                IR(850)    ≈ 700 nm baseline (lowest myoglobin absorption)
    # A_Green, A_Blue, A_Red, A_IR already computed above.
    A_700   = A_IR   # IR(850) used as baseline proxy for the 700 nm reference

    denom = A_Green - A_700
    if abs(denom) > 1e-4:
        pct_met   = max(0.0, min(100.0, (1.395 - (A_Green - A_700) / denom) * 100.0))
        pct_deoxy = max(0.0, min(100.0, 2.375 * (1.0 - (A_Blue - A_700) / denom) * 100.0))
    else:
        pct_met, pct_deoxy = 33.3, 33.3

    pct_oxy = max(0.0, 100.0 - pct_met - pct_deoxy)
    total_pct = pct_oxy + pct_met + pct_deoxy
    if total_pct > 0:
        pct_oxy   = pct_oxy   / total_pct * 100.0
        pct_met   = pct_met   / total_pct * 100.0
        pct_deoxy = pct_deoxy / total_pct * 100.0

    # ── Colour stability ──────────────────────────────────────────────────────
    # R660/R530: high ratio = browning (MetMb); low ratio = bright red (OxyMb).
    color_stability = r / g if g > 0.01 else 0.0

    # CIE a* proxy: 60*(R-B) + 20*(R-G) — empirical from VIS reflectance models.
    cie_a = 60.0 * (r - b) + 20.0 * (r - g)

    # ── TVB-N freshness ratio ─────────────────────────────────────────────────
    # Literature uses A576/A540 (absorbance in supernatant).
    # Approximation: A_Green(530)/A_Red(660).
    # In fresh meat Green absorbs more than Red → ratio > 1.
    # As TVB-N rises, pigment degrades and ratio decreases toward 0.8 and below.
    tvbn_ratio = A_Green / A_Red if A_Red > 1e-4 else 1.0

    # ── Freshness classification ──────────────────────────────────────────────
    # Thresholds calibrated to the 5-band Krzywicki approximation.
    # oxidation_index (A660/A530): Fresh ≈ 0.37, Oxidised ≈ 0.72, Degraded ≈ 0.58.
    # tvbn_ratio (A530/A660):      Fresh ≈ 2.69, Oxidised ≈ 1.39, Degraded ≈ 0.76.
    if tvbn_ratio > 1.8 and oxidation < 0.5 and uvf < 1.2 and prot_den < 0.1:
        freshness_class = "Fresh"
    elif tvbn_ratio > 1.0 and oxidation < 0.9 and uvf < 2.0:
        freshness_class = "Moderate"
    else:
        freshness_class = "Degraded"

    # ── Estimated physical properties ─────────────────────────────────────────
    water_pct  = max(55.0, min(80.0, water * 80.0))
    fat_pct    = max(0.0,  min(30.0, (fat - 0.5) * 15.0 + (1.0 - water) * 10.0))
    # Freshness score: MetMb is the primary degradation marker
    fresh_pct  = max(0.0, min(100.0,
        pct_oxy * 0.7            # OxyMb dominance = fresh
        + (1.0 - pct_met / 100.0) * 20.0
        - oxidation * 5.0
        - uvf * 4.0
        - prot_den * 8.0
    ))
    ph_est     = max(5.4,  min(6.8, 5.5 + oxidation * 0.15 + prot_den * 0.5))

    return MeatAnalysis(
        oxidation_index=oxidation,
        water_proxy=water,
        fat_proxy=fat,
        uv_fluorescence_index=uvf,
        browning_index=browning,
        redness_proxy=redness,
        protein_denatur_proxy=prot_den,
        pct_oxymyoglobin=round(pct_oxy, 1),
        pct_metmyoglobin=round(pct_met, 1),
        pct_deoxymyoglobin=round(pct_deoxy, 1),
        color_stability_index=round(color_stability, 4),
        cie_a_star_proxy=round(cie_a, 2),
        tvbn_freshness_ratio=round(tvbn_ratio, 4),
        freshness_class=freshness_class,
        water_pct=round(water_pct, 1),
        fat_pct=round(fat_pct, 1),
        freshness_pct=round(fresh_pct, 1),
        ph_estimate=round(ph_est, 2),
    )


# ── PCA (2-band, for scatter axes) ───────────────────────────────────────────

def pca_2d(points: list[tuple[float, float]]) -> dict:
    """Returns principal axis angle (radians) and variance for a point cloud."""
    if len(points) < 2:
        return {"angle": 0.0, "variance": [0.0, 0.0]}
    pts = np.array(points, dtype=np.float64)
    centered = pts - pts.mean(axis=0)
    cov = np.cov(centered.T)
    eigenvalues, eigenvectors = np.linalg.eigh(cov)
    idx = np.argsort(eigenvalues)[::-1]
    eigenvalues = eigenvalues[idx]
    eigenvectors = eigenvectors[:, idx]
    angle = float(np.arctan2(eigenvectors[1, 0], eigenvectors[0, 0]))
    return {
        "angle": angle,
        "variance": [float(max(0, eigenvalues[0])), float(max(0, eigenvalues[1]))],
    }


# ── ROI mean spectrum ─────────────────────────────────────────────────────────

def roi_mean_spectrum(
    band_arrays: dict[str, np.ndarray],
    x: int, y: int, w: int, h: int,
) -> Spectrum:
    """Mean normalised reflectance (0-1) per band inside an image-space ROI."""
    result: Spectrum = {}
    for band, arr in band_arrays.items():
        roi = arr[y: y + h, x: x + w]
        result[band] = float(roi.mean()) / 255.0 if roi.size > 0 else 0.0
    return result
