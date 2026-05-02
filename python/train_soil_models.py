"""
Train PLS regression models for soil property estimation using the
Open Soil Spectral Library (OSSL) VisNIR dataset.

Downloads ~200 MB of data on first run; subsequent runs use the cached file.
Saves trained models to python/models/soil_*.joblib for use by the backend.

Usage:
    cd python
    uv run python train_soil_models.py

    # or with verbose output
    uv run python train_soil_models.py --verbose
"""

from __future__ import annotations

import argparse
import os
import sys
import time
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from scipy.interpolate import interp1d
from sklearn.cross_decomposition import PLSRegression
from sklearn.metrics import r2_score, mean_squared_error
from sklearn.model_selection import cross_val_predict, KFold
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

# ── Constants ─────────────────────────────────────────────────────────────────

# Our 5 MSI bands (nm)
MSI_BANDS = {
    "UV":    365,
    "Blue":  450,
    "Green": 530,
    "Red":   660,
    "IR":    850,
}
MSI_NM   = list(MSI_BANDS.values())
MSI_KEYS = list(MSI_BANDS.keys())

# OSSL VisNIR reflectance columns are named scan_visnir.{nm}_ref (350–2500, step 2)
OSSL_NM_START = 350
OSSL_NM_END   = 2500
OSSL_NM_STEP  = 2

# Properties to model — OSSL column name → friendly label
SOIL_TARGETS = {
    "oc_usda.c729_w.pct":       "organic_carbon_pct",  # organic carbon %
    "ph.h2o_usda.a268_index":   "ph",                  # pH in water
    "clay.tot_usda.a334_w.pct": "clay_pct",            # clay %
    "sand.tot_usda.c60_w.pct":  "sand_pct",            # sand %
    "c.tot_usda.a622_w.pct":    "total_carbon_pct",    # total carbon % (proxy for moisture/OM)
}

# OSSL Google Cloud Storage URLs (public, no auth needed)
OSSL_VISNIR_URL = (
    "https://storage.googleapis.com/soilspec4gg-public/ossl_all_L1_v1.2.csv.gz"
)
OSSL_SITEID_URL = (
    "https://storage.googleapis.com/soilspec4gg-public/ossl_soilsite_L1_v1.2.csv.gz"
)

CACHE_DIR  = Path(__file__).parent / ".ossl_cache"
MODELS_DIR = Path(__file__).parent / "models"

# ── Helpers ───────────────────────────────────────────────────────────────────

def log(msg: str, verbose: bool = True) -> None:
    if verbose:
        print(f"[train] {msg}", flush=True)


def download_with_progress(url: str, dest: Path, verbose: bool) -> None:
    """Stream-download url → dest with chunked progress."""
    import urllib.request

    log(f"Downloading {url}", verbose)
    log(f"  → {dest}", verbose)

    tmp = dest.with_suffix(dest.suffix + ".tmp")
    with urllib.request.urlopen(url) as resp:
        total = int(resp.headers.get("Content-Length", 0))
        downloaded = 0
        chunk = 1 << 17  # 128 KB
        with open(tmp, "wb") as fh:
            while True:
                data = resp.read(chunk)
                if not data:
                    break
                fh.write(data)
                downloaded += len(data)
                if verbose and total > 0:
                    pct = min(100, downloaded * 100 // total)
                    bar = "#" * (pct // 5) + "-" * (20 - pct // 5)
                    print(f"\r  [{bar}] {pct:3d}%  {downloaded/1e6:.0f}/{total/1e6:.0f} MB",
                          end="", flush=True)
                elif verbose:
                    print(f"\r  {downloaded/1e6:.1f} MB downloaded…", end="", flush=True)
    tmp.rename(dest)
    if verbose:
        print(f"\r  Done — {downloaded/1e6:.1f} MB              ")


def ensure_ossl(verbose: bool) -> Path:
    """Return path to cached OSSL CSV, downloading if needed."""
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    dest = CACHE_DIR / "ossl_all_L1_v1.2.csv.gz"
    if dest.exists():
        log(f"Using cached OSSL dataset: {dest}", verbose)
    else:
        download_with_progress(OSSL_VISNIR_URL, dest, verbose)
    return dest


# ── Spectral preprocessing ────────────────────────────────────────────────────

def ossl_visnir_columns() -> list[str]:
    """Return list of OSSL VisNIR column names for 350–2500nm @ 2nm."""
    return [f"scan_visnir.{nm}_ref" for nm in range(OSSL_NM_START, OSSL_NM_END + 1, OSSL_NM_STEP)]


def interpolate_to_msi(spectra: np.ndarray, source_nm: np.ndarray) -> np.ndarray:
    """
    Interpolate full-resolution spectra (N × W_full) to our 5 MSI bands.
    Returns (N × 5) array, values 0–1.
    """
    f = interp1d(source_nm, spectra, axis=1, kind="linear",
                 bounds_error=False, fill_value="extrapolate")
    return f(MSI_NM).astype(np.float32)


def snv(X: np.ndarray) -> np.ndarray:
    """Standard Normal Variate: zero-mean, unit-variance per sample row."""
    mu  = X.mean(axis=1, keepdims=True)
    sig = X.std(axis=1, keepdims=True) + 1e-10
    return (X - mu) / sig


# ── Training ──────────────────────────────────────────────────────────────────

def load_and_prepare(csv_gz: Path, verbose: bool) -> tuple[np.ndarray, pd.DataFrame, np.ndarray]:
    """
    Load OSSL, extract VisNIR columns + targets.
    Returns:
        X_msi   — (N × 5) MSI-band reflectances, SNV-normalised
        targets — DataFrame with available target columns
        source_nm — wavelength array of raw spectra
    """
    visnir_cols = ossl_visnir_columns()
    target_cols = list(SOIL_TARGETS.keys())
    needed_cols = visnir_cols + target_cols

    log("Loading OSSL CSV (this may take ~30 s on first run)…", verbose)
    t0 = time.time()

    # Read only the columns we need — avoids loading the full ~800-column file
    try:
        df = pd.read_csv(csv_gz, compression="gzip", usecols=lambda c: c in needed_cols)
    except Exception as e:
        # Some columns may not exist in all dataset versions — try gracefully
        log(f"  Warning: {e}", verbose)
        df = pd.read_csv(csv_gz, compression="gzip")
        df = df[[c for c in needed_cols if c in df.columns]]

    log(f"  Loaded {len(df):,} rows in {time.time() - t0:.1f}s", verbose)

    # Keep rows where at least one VisNIR band exists
    visnir_present = [c for c in visnir_cols if c in df.columns]
    if not visnir_present:
        sys.exit("[train] ERROR: No VisNIR columns found. Check OSSL column names.")

    log(f"  VisNIR columns found: {len(visnir_present)} / {len(visnir_cols)}", verbose)

    # Drop rows with all-NaN spectra
    df = df.dropna(subset=visnir_present, how="all")
    log(f"  After dropping all-NaN spectra: {len(df):,} rows", verbose)

    # Fill remaining NaN in spectra with column mean (interpolation artefacts)
    spectra = df[visnir_present].fillna(df[visnir_present].mean()).values.astype(np.float32)

    # Wavelengths for existing columns
    # Column format: scan_visnir.{nm}_ref  →  split on "." → [scan_visnir, {nm}_ref]
    source_nm = np.array([int(c.split(".")[1].split("_")[0]) for c in visnir_present])

    # Interpolate to MSI bands
    log(f"  Interpolating to MSI bands {MSI_NM} nm…", verbose)
    X_msi = interpolate_to_msi(spectra, source_nm)

    # Clip to [0, 1] (reflectance) — OSSL stores as 0–1 already
    X_msi = np.clip(X_msi, 0.0, 1.0)

    # SNV normalisation
    X_msi = snv(X_msi)

    targets_present = [c for c in target_cols if c in df.columns]
    targets = df[targets_present].copy()

    return X_msi, targets, source_nm


def train_pls(X: np.ndarray, y: np.ndarray, target_name: str,
              n_components: int, verbose: bool) -> tuple[Pipeline, dict]:
    """
    Train a PLS regression model with 5-fold CV.
    Returns (pipeline, metrics_dict).
    """
    mask = ~np.isnan(y)
    Xm, ym = X[mask], y[mask]

    if len(Xm) < 50:
        log(f"  [{target_name}] Only {len(Xm)} samples — skipping.", verbose)
        return None, {}

    pipe = Pipeline([
        ("scaler", StandardScaler()),
        ("pls",    PLSRegression(n_components=n_components, max_iter=500)),
    ])

    log(f"  [{target_name}] Training on {len(Xm):,} samples, {n_components} components…", verbose)
    t0 = time.time()

    cv = KFold(n_splits=5, shuffle=True, random_state=42)
    y_pred_cv = cross_val_predict(pipe, Xm, ym, cv=cv)

    r2   = r2_score(ym, y_pred_cv)
    rmse = np.sqrt(mean_squared_error(ym, y_pred_cv))

    pipe.fit(Xm, ym)

    log(f"  [{target_name}] R²={r2:.3f}  RMSE={rmse:.4f}  ({time.time()-t0:.1f}s)", verbose)

    metrics = {
        "target":      target_name,
        "n_samples":   int(len(Xm)),
        "n_components": n_components,
        "r2_cv":       float(r2),
        "rmse_cv":     float(rmse),
        "y_mean":      float(ym.mean()),
        "y_std":       float(ym.std()),
        "bands":       MSI_KEYS,
        "band_nm":     MSI_NM,
    }
    return pipe, metrics


# ── PLS component selection ───────────────────────────────────────────────────

# With only 5 features, max useful components = 5.
# We use 3 for most targets (avoids over-fitting on 5 bands).
N_COMPONENTS = {
    "organic_carbon_pct": 4,
    "ph":                 3,
    "clay_pct":           4,
    "sand_pct":           4,
    "total_carbon_pct":   3,
}

# ── Main ─────────────────────────────────────────────────────────────────────

def main() -> None:
    parser = argparse.ArgumentParser(description="Train soil PLS models from OSSL")
    parser.add_argument("--verbose", "-v", action="store_true", default=True)
    parser.add_argument("--quiet",   "-q", action="store_true")
    args = parser.parse_args()
    verbose = args.verbose and not args.quiet

    MODELS_DIR.mkdir(parents=True, exist_ok=True)

    # 1. Download / load OSSL
    csv_gz = ensure_ossl(verbose)

    # 2. Prepare features + targets
    X_msi, targets, _ = load_and_prepare(csv_gz, verbose)

    # 3. Train one PLS per target property
    all_metrics: list[dict] = []

    for ossl_col, friendly_name in SOIL_TARGETS.items():
        if ossl_col not in targets.columns:
            log(f"  Column {ossl_col} not found in dataset — skipping {friendly_name}", verbose)
            continue

        y = targets[ossl_col].values.astype(np.float64)
        n_comp = N_COMPONENTS.get(friendly_name, 3)

        pipe, metrics = train_pls(X_msi, y, friendly_name, n_comp, verbose)
        if pipe is None:
            continue

        out_path = MODELS_DIR / f"soil_{friendly_name}.joblib"
        joblib.dump({"pipeline": pipe, "metrics": metrics}, out_path)
        log(f"  → Saved {out_path}", verbose)
        all_metrics.append(metrics)

    # 4. Save a metadata manifest so the server can load models at startup
    manifest = {
        "type":    "soil_pls",
        "bands":   MSI_KEYS,
        "band_nm": MSI_NM,
        "models":  all_metrics,
    }
    manifest_path = MODELS_DIR / "soil_manifest.json"
    import json
    manifest_path.write_text(json.dumps(manifest, indent=2))
    log(f"\nManifest saved: {manifest_path}", verbose)

    # 5. Summary
    log("\n── Training Summary ─────────────────────────────────", verbose)
    log(f"{'Property':<25} {'N':>7} {'R²':>7} {'RMSE':>10}", verbose)
    log("─" * 55, verbose)
    for m in all_metrics:
        log(f"{m['target']:<25} {m['n_samples']:>7,} {m['r2_cv']:>7.3f} {m['rmse_cv']:>10.4f}", verbose)
    log("─" * 55, verbose)
    log(f"Models saved to: {MODELS_DIR}", verbose)


if __name__ == "__main__":
    main()
