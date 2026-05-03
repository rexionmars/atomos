"""
Atomos MSI — Python Analysis Backend
FastAPI server that receives spectral data from the Electron renderer
and returns analysis results (indices, material classification, domain models).

Runs on localhost:7842 (only accessible from loopback — not exposed to LAN).
"""

from __future__ import annotations

import sys
from contextlib import asynccontextmanager
from typing import Any

import numpy as np
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from .spectral import (
    BandStats,
    FunctionalGroup,
    MaterialMatch,
    MeatAnalysis,
    SoilAnalysis,
    SpectralIndices,
    analyze_meat,
    analyze_soil,
    classify_material,
    compute_band_stats,
    compute_indices,
    decode_dataurl,
    detect_sample_mode,
    infer_functional_groups,
    pca_2d,
    roi_mean_spectrum,
    snv_normalize,
    to_absorbance,
)
from .spectral_constants import BAND_ORDER

# ── Lifespan ──────────────────────────────────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Signal to Electron that the server is ready by printing to stdout.
    # The Node.js process manager watches for this line.
    print("ATOMOS_PYTHON_READY", flush=True)
    yield


app = FastAPI(title="Atomos MSI Backend", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],   # only loopback anyway
    allow_methods=["*"],
    allow_headers=["*"],
)

# ── Request / Response schemas ─────────────────────────────────────────────────

class FrameInput(BaseModel):
    band: str
    data_url: str = Field(description="base64 PNG/JPEG dataUrl")
    wavelength_nm: int | None = None


class AnalyseSessionRequest(BaseModel):
    frames: list[FrameInput]
    roi: dict[str, int] | None = Field(
        None, description="Image-space ROI: {x, y, w, h}"
    )
    dark_frame: FrameInput | None = None
    white_frame: FrameInput | None = None


class AnalyseSpectrumRequest(BaseModel):
    """Direct spectrum analysis — no image decoding needed."""
    spectrum: dict[str, float] = Field(
        description="Band → reflectance 0-1. Keys: UV, Blue, Green, Red, IR"
    )


class BandStatsOut(BaseModel):
    band: str
    mean: float
    median: float
    stddev: float
    p25: float
    p75: float
    min: float
    max: float
    histogram: list[float]


class SpectralIndicesOut(BaseModel):
    ndvi: float
    ndre: float
    ci_green: float
    ndwi: float
    uv_vis: float
    blue_green: float
    red_blue: float
    savi: float
    ri: float
    uv_ir: float
    mcari: float
    nir_protein: float
    nir_fat: float
    uv_ink: float
    wci: float


class FunctionalGroupOut(BaseModel):
    name: str
    formula: str
    confidence: str


class MaterialMatchOut(BaseModel):
    name: str
    score: float


class SoilOut(BaseModel):
    organic_matter_proxy: float
    moisture_index: float
    redness_index: float
    coloration_index: float
    brightness_index: float
    humic_index: float
    tsavi: float
    texture_class: str
    # Estimated properties
    organic_carbon_pct: float | None
    total_carbon_pct:   float | None = None
    clay_pct:           float | None = None
    sand_pct:           float | None = None
    moisture_pct:       float | None
    iron_oxide_rel: float
    ph_estimate: float | None
    # PLS model metadata
    model_r2:      dict[str, float] = {}
    pls_available: bool = False


class MeatOut(BaseModel):
    # Heuristic spectral indices
    oxidation_index: float
    water_proxy: float
    fat_proxy: float
    uv_fluorescence_index: float
    browning_index: float
    redness_proxy: float
    protein_denatur_proxy: float
    # Krzywicki-approximated myoglobin redox forms
    pct_oxymyoglobin: float
    pct_metmyoglobin: float
    pct_deoxymyoglobin: float
    # Colour stability
    color_stability_index: float
    cie_a_star_proxy: float
    # TVB-N proxy
    tvbn_freshness_ratio: float
    # Classification + estimates
    freshness_class: str
    water_pct: float
    fat_pct: float
    freshness_pct: float
    ph_estimate: float


class FullAnalysisResponse(BaseModel):
    sample_mode: str
    mean_spectrum: dict[str, float]
    mean_spectrum_snv: dict[str, float]
    mean_spectrum_abs: dict[str, float]
    band_stats: list[BandStatsOut]
    indices: SpectralIndicesOut
    functional_groups: list[FunctionalGroupOut]
    material_matches: list[MaterialMatchOut]
    soil: SoilOut | None
    meat: MeatOut | None
    roi_mean_spectrum: dict[str, float] | None
    image_size: dict[str, int]   # {width, height}


class SpectrumAnalysisResponse(BaseModel):
    sample_mode: str
    indices: SpectralIndicesOut
    functional_groups: list[FunctionalGroupOut]
    material_matches: list[MaterialMatchOut]
    soil: SoilOut | None
    meat: MeatOut | None
    snv: dict[str, float]
    absorbance: dict[str, float]


# ── Helper: build full response from decoded arrays ───────────────────────────

def _build_full_response(
    band_arrays: dict[str, np.ndarray],
    roi: dict[str, int] | None,
    img_w: int,
    img_h: int,
) -> FullAnalysisResponse:
    # Mean spectrum (scene-level)
    mean_spec: dict[str, float] = {
        band: float(arr.mean()) / 255.0
        for band, arr in band_arrays.items()
    }

    snv_spec = snv_normalize(mean_spec)
    abs_spec = to_absorbance(mean_spec)

    # Per-band statistics
    stats = [compute_band_stats(arr, band) for band, arr in band_arrays.items()]

    # Spectral indices
    idx = compute_indices(mean_spec)

    # Functional groups
    fg = infer_functional_groups(idx)

    # Material classification
    matches = classify_material(mean_spec)

    # Sample mode
    mode = detect_sample_mode(mean_spec)

    # Domain models
    soil = analyze_soil(mean_spec) if mode in ("soil", "unknown") else None
    meat = analyze_meat(mean_spec) if mode in ("meat", "unknown") else None

    # ROI
    roi_spec: dict[str, float] | None = None
    if roi:
        roi_spec = roi_mean_spectrum(
            band_arrays, roi["x"], roi["y"], roi["w"], roi["h"]
        )

    def _stat(s: BandStats) -> BandStatsOut:
        return BandStatsOut(**s.__dict__)

    def _fg(g: FunctionalGroup) -> FunctionalGroupOut:
        return FunctionalGroupOut(**g.__dict__)

    def _mat(m: MaterialMatch) -> MaterialMatchOut:
        return MaterialMatchOut(**m.__dict__)

    def _soil(s: SoilAnalysis) -> SoilOut:
        from dataclasses import asdict
        return SoilOut(**asdict(s))

    def _meat(m: MeatAnalysis) -> MeatOut:
        return MeatOut(**m.__dict__)

    def _idx(i: SpectralIndices) -> SpectralIndicesOut:
        return SpectralIndicesOut(**i.__dict__)

    return FullAnalysisResponse(
        sample_mode=mode,
        mean_spectrum=mean_spec,
        mean_spectrum_snv=snv_spec,
        mean_spectrum_abs=abs_spec,
        band_stats=[_stat(s) for s in stats],
        indices=_idx(idx),
        functional_groups=[_fg(g) for g in fg],
        material_matches=[_mat(m) for m in matches[:10]],
        soil=_soil(soil) if soil else None,
        meat=_meat(meat) if meat else None,
        roi_mean_spectrum=roi_spec,
        image_size={"width": img_w, "height": img_h},
    )


# ── Routes ────────────────────────────────────────────────────────────────────

@app.get("/health")
async def health():
    return {"status": "ok", "version": "1.0.0"}


@app.post("/analyse/session", response_model=FullAnalysisResponse)
async def analyse_session(req: AnalyseSessionRequest):
    """
    Full multispectral session analysis.
    Accepts a list of band images (dataUrls) + optional dark/white calibration
    frames and an optional image-space ROI.
    Returns band statistics, spectral indices, material classification,
    functional groups, and domain-specific soil/meat models.
    """
    if not req.frames:
        raise HTTPException(400, "No frames provided")

    # Decode calibration frames once
    dark_arrays: dict[str, np.ndarray] = {}
    white_arrays: dict[str, np.ndarray] = {}

    # Decode band images
    band_arrays: dict[str, np.ndarray] = {}
    img_w = img_h = 0
    for frame in req.frames:
        try:
            lum = decode_dataurl(frame.data_url)
        except Exception as e:
            raise HTTPException(422, f"Failed to decode frame '{frame.band}': {e}")

        if img_w == 0:
            img_h, img_w = lum.shape

        band_arrays[frame.band] = lum

    return _build_full_response(band_arrays, req.roi, img_w, img_h)


@app.post("/analyse/spectrum", response_model=SpectrumAnalysisResponse)
async def analyse_spectrum(req: AnalyseSpectrumRequest):
    """
    Lightweight endpoint — accepts a pre-computed mean spectrum (band → 0-1)
    and returns all indices, classification and domain models without image
    decoding overhead. Ideal for ROI updates and real-time interaction.
    """
    s = req.spectrum
    idx   = compute_indices(s)
    fg    = infer_functional_groups(idx)
    mats  = classify_material(s)
    mode  = detect_sample_mode(s)
    soil  = analyze_soil(s) if mode in ("soil", "unknown") else None
    meat  = analyze_meat(s) if mode in ("meat", "unknown") else None
    snv   = snv_normalize(s)
    absor = to_absorbance(s)

    def _fg(g: FunctionalGroup) -> FunctionalGroupOut:
        return FunctionalGroupOut(**g.__dict__)
    def _mat(m: MaterialMatch) -> MaterialMatchOut:
        return MaterialMatchOut(**m.__dict__)
    def _idx(i: SpectralIndices) -> SpectralIndicesOut:
        return SpectralIndicesOut(**i.__dict__)
    def _soil(s_: SoilAnalysis) -> SoilOut:
        from dataclasses import asdict
        return SoilOut(**asdict(s_))
    def _meat(m: MeatAnalysis) -> MeatOut:
        return MeatOut(**m.__dict__)

    return SpectrumAnalysisResponse(
        sample_mode=mode,
        indices=_idx(idx),
        functional_groups=[_fg(g) for g in fg],
        material_matches=[_mat(m) for m in mats[:10]],
        soil=_soil(soil) if soil else None,
        meat=_meat(meat) if meat else None,
        snv=snv,
        absorbance=absor,
    )


@app.post("/analyse/band-stats")
async def analyse_band_stats(req: AnalyseSessionRequest):
    """Returns only per-band statistics (fast path, no classification)."""
    if not req.frames:
        raise HTTPException(400, "No frames provided")

    result = []
    for frame in req.frames:
        try:
            lum = decode_dataurl(frame.data_url)
        except Exception as e:
            raise HTTPException(422, f"Failed to decode '{frame.band}': {e}")
        s = compute_band_stats(lum, frame.band)
        result.append(BandStatsOut(**s.__dict__))
    return {"band_stats": result}


@app.post("/analyse/roi")
async def analyse_roi(req: AnalyseSessionRequest):
    """
    ROI-only analysis. Decodes all frames and computes the mean spectrum
    within the supplied ROI, then runs full spectrum analysis on that region.
    """
    if not req.frames:
        raise HTTPException(400, "No frames provided")
    if not req.roi:
        raise HTTPException(400, "roi field is required")

    band_arrays: dict[str, np.ndarray] = {}
    for frame in req.frames:
        try:
            band_arrays[frame.band] = decode_dataurl(frame.data_url)
        except Exception as e:
            raise HTTPException(422, f"'{frame.band}': {e}")

    roi = req.roi
    roi_spec = roi_mean_spectrum(band_arrays, roi["x"], roi["y"], roi["w"], roi["h"])

    idx   = compute_indices(roi_spec)
    fg    = infer_functional_groups(idx)
    mats  = classify_material(roi_spec)
    mode  = detect_sample_mode(roi_spec)
    soil  = analyze_soil(roi_spec) if mode in ("soil", "unknown") else None
    meat  = analyze_meat(roi_spec) if mode in ("meat", "unknown") else None

    return {
        "roi": roi,
        "mean_spectrum": roi_spec,
        "sample_mode": mode,
        "indices": idx.__dict__,
        "functional_groups": [g.__dict__ for g in fg],
        "material_matches": [m.__dict__ for m in mats[:6]],
        "soil": soil.__dict__ if soil else None,
        "meat": meat.__dict__ if meat else None,
    }


@app.post("/analyse/pca")
async def analyse_pca(body: dict[str, Any]):
    """
    PCA on a 2D point cloud (band-pair scatter).
    Body: { "points": [[x, y], ...] }
    """
    pts = body.get("points", [])
    if len(pts) < 2:
        raise HTTPException(400, "Need at least 2 points")
    return pca_2d([(float(p[0]), float(p[1])) for p in pts])
