/**
 * React hook that bridges the renderer to the Python FastAPI backend.
 *
 * Usage — full session (images):
 *   const { analyse, result, loading, error, ready } = usePythonAnalysis();
 *   await analyse({ frames: capturedFrames });
 *
 * Usage — lightweight spectrum (no image decode):
 *   const { analyseSpectrum, specResult } = usePythonAnalysis();
 *   await analyseSpectrum({ UV: 0.1, Blue: 0.3, Green: 0.5, Red: 0.6, IR: 0.8 });
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CapturedFrameDTO } from '../../shared/types/camera.types';

// ── Response types (mirror Python Pydantic schemas) ──────────────────────────

export interface PyBandStats {
  band: string;
  mean: number; median: number; stddev: number;
  p25: number; p75: number; min: number; max: number;
  histogram: number[];
}

export interface PyIndices {
  ndvi: number; ndre: number; ci_green: number; ndwi: number;
  uv_vis: number; blue_green: number; red_blue: number;
  savi: number; ri: number; uv_ir: number; mcari: number;
  nir_protein: number; nir_fat: number; uv_ink: number; wci: number;
}

export interface PyFunctionalGroup {
  name: string;
  formula: string;
  confidence: 'high' | 'medium' | 'low';
}

export interface PyMaterialMatch {
  name: string;
  score: number;
}

export interface PySoil {
  organic_matter_proxy: number; moisture_index: number;
  redness_index: number; coloration_index: number;
  brightness_index: number; humic_index: number;
  tsavi: number; texture_class: string;
  // Estimated properties (PLS model or heuristic fallback)
  organic_carbon_pct: number | null;
  total_carbon_pct:   number | null;
  clay_pct:           number | null;
  sand_pct:           number | null;
  moisture_pct:       number | null;
  iron_oxide_rel: number;
  ph_estimate: number | null;
  // PLS model metadata
  model_r2:      Record<string, number>;
  pls_available: boolean;
}

export interface PyMeat {
  // Heuristic spectral indices
  oxidation_index: number;
  water_proxy: number;
  fat_proxy: number;
  uv_fluorescence_index: number;
  browning_index: number;
  redness_proxy: number;
  protein_denatur_proxy: number;
  // Krzywicki-approximated myoglobin redox forms
  pct_oxymyoglobin: number;
  pct_metmyoglobin: number;
  pct_deoxymyoglobin: number;
  // Colour stability
  color_stability_index: number;
  cie_a_star_proxy: number;
  // TVB-N proxy
  tvbn_freshness_ratio: number;
  // Classification + estimates
  freshness_class: string;
  water_pct: number;
  fat_pct: number;
  freshness_pct: number;
  ph_estimate: number;
}

export interface PyFullAnalysis {
  sample_mode: string;
  mean_spectrum: Record<string, number>;
  mean_spectrum_snv: Record<string, number>;
  mean_spectrum_abs: Record<string, number>;
  band_stats: PyBandStats[];
  indices: PyIndices;
  functional_groups: PyFunctionalGroup[];
  material_matches: PyMaterialMatch[];
  soil: PySoil | null;
  meat: PyMeat | null;
  roi_mean_spectrum: Record<string, number> | null;
  image_size: { width: number; height: number };
}

export interface PySpectrumAnalysis {
  sample_mode: string;
  indices: PyIndices;
  functional_groups: PyFunctionalGroup[];
  material_matches: PyMaterialMatch[];
  soil: PySoil | null;
  meat: PyMeat | null;
  snv: Record<string, number>;
  absorbance: Record<string, number>;
}

// ── Hook ─────────────────────────────────────────────────────────────────────

interface UsePythonAnalysis {
  ready: boolean;
  loading: boolean;
  error: string | null;

  // Full session analysis (sends images)
  result: PyFullAnalysis | null;
  analyse: (opts: {
    frames: CapturedFrameDTO[];
    roi?: { x: number; y: number; w: number; h: number };
  }) => Promise<PyFullAnalysis | null>;

  // Lightweight spectrum analysis (no images)
  specResult: PySpectrumAnalysis | null;
  analyseSpectrum: (spectrum: Record<string, number>) => Promise<PySpectrumAnalysis | null>;

  // ROI analysis (sends images + roi)
  roiResult: Record<string, unknown> | null;
  analyseROI: (opts: {
    frames: CapturedFrameDTO[];
    roi: { x: number; y: number; w: number; h: number };
  }) => Promise<Record<string, unknown> | null>;

  clear: () => void;
}

export function usePythonAnalysis(): UsePythonAnalysis {
  const [ready,      setReady]      = useState(false);
  const [loading,    setLoading]    = useState(false);
  const [error,      setError]      = useState<string | null>(null);
  const [result,     setResult]     = useState<PyFullAnalysis | null>(null);
  const [specResult, setSpecResult] = useState<PySpectrumAnalysis | null>(null);
  const [roiResult,  setRoiResult]  = useState<Record<string, unknown> | null>(null);

  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Poll Python status until ready
  useEffect(() => {
    const check = async () => {
      try {
        const s = await window.electronAPI.pyStatus();
        if (s.ready) {
          setReady(true);
          if (pollRef.current) clearInterval(pollRef.current);
        }
      } catch { /* ignore */ }
    };
    check();
    pollRef.current = setInterval(check, 1000);
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, []);

  const analyse = useCallback(async (opts: {
    frames: CapturedFrameDTO[];
    roi?: { x: number; y: number; w: number; h: number };
  }): Promise<PyFullAnalysis | null> => {
    if (!ready) { setError('Python backend not ready'); return null; }
    setLoading(true); setError(null);
    try {
      const payload = {
        frames: opts.frames.map((f) => ({
          band:          f.band,
          data_url:      f.dataUrl,
          wavelength_nm: f.wavelengthNm,
        })),
        roi: opts.roi,
      };
      const res = await window.electronAPI.pyAnalyseSession(payload) as PyFullAnalysis & { error?: string };
      if (res.error) throw new Error(res.error);
      setResult(res);
      return res;
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      setLoading(false);
    }
  }, [ready]);

  const analyseSpectrum = useCallback(async (
    spectrum: Record<string, number>,
  ): Promise<PySpectrumAnalysis | null> => {
    if (!ready) { setError('Python backend not ready'); return null; }
    setLoading(true); setError(null);
    try {
      const res = await window.electronAPI.pyAnalyseSpectrum(spectrum) as PySpectrumAnalysis & { error?: string };
      if (res.error) throw new Error(res.error);
      setSpecResult(res);
      return res;
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      setLoading(false);
    }
  }, [ready]);

  const analyseROI = useCallback(async (opts: {
    frames: CapturedFrameDTO[];
    roi: { x: number; y: number; w: number; h: number };
  }): Promise<Record<string, unknown> | null> => {
    if (!ready) { setError('Python backend not ready'); return null; }
    setLoading(true); setError(null);
    try {
      const payload = {
        frames: opts.frames.map((f) => ({
          band: f.band, data_url: f.dataUrl, wavelength_nm: f.wavelengthNm,
        })),
        roi: opts.roi,
      };
      const res = await window.electronAPI.pyAnalyseROI(payload) as Record<string, unknown> & { error?: string };
      if (res.error) throw new Error(res.error);
      setRoiResult(res);
      return res;
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      setLoading(false);
    }
  }, [ready]);

  const clear = useCallback(() => {
    setResult(null); setSpecResult(null);
    setRoiResult(null); setError(null);
  }, []);

  return {
    ready, loading, error,
    result, analyse,
    specResult, analyseSpectrum,
    roiResult, analyseROI,
    clear,
  };
}
