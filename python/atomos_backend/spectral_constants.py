"""
Spectral band definitions and material signature library.
Matches the JS spectral.ts constants so both sides stay in sync.
"""

BAND_NM: dict[str, int] = {
    "UV":    365,
    "Blue":  450,
    "Green": 530,
    "Red":   660,
    "IR":    850,
}

BAND_ORDER = ["UV", "Blue", "Green", "Red", "IR"]

# ── Material spectral signatures ──────────────────────────────────────────────
# Each sig is [UV, Blue, Green, Red, IR] normalised 0-1 reflectance.

MATERIAL_SIGNATURES = [
    # Vegetation
    {"name": "Healthy Leaf",         "sig": [0.05, 0.10, 0.35, 0.12, 0.85]},
    {"name": "Stressed Vegetation",  "sig": [0.06, 0.12, 0.30, 0.25, 0.55]},
    {"name": "Dry/Senescent Leaf",   "sig": [0.08, 0.15, 0.32, 0.40, 0.45]},
    # Soils
    {"name": "Bare Soil (Moist)",    "sig": [0.10, 0.15, 0.22, 0.28, 0.38]},
    {"name": "Bare Soil (Dry)",      "sig": [0.20, 0.28, 0.35, 0.42, 0.55]},
    {"name": "Iron-Rich Soil",       "sig": [0.08, 0.14, 0.30, 0.55, 0.60]},
    {"name": "Humic/Organic Soil",   "sig": [0.35, 0.12, 0.18, 0.20, 0.30]},
    # Water
    {"name": "Water / Wet Surface",  "sig": [0.08, 0.10, 0.14, 0.06, 0.02]},
    # Synthetic
    {"name": "Plastic (White)",      "sig": [0.75, 0.80, 0.82, 0.83, 0.85]},
    {"name": "Plastic (Black)",      "sig": [0.03, 0.04, 0.04, 0.04, 0.05]},
    # Documents / forensic
    {"name": "White Paper (OB)",     "sig": [0.92, 0.85, 0.83, 0.82, 0.70]},
    {"name": "Paper (No Brightener)","sig": [0.55, 0.58, 0.60, 0.60, 0.58]},
    {"name": "Iron-Gall Ink",        "sig": [0.02, 0.05, 0.06, 0.06, 0.08]},
    {"name": "Carbon/India Ink",     "sig": [0.04, 0.04, 0.04, 0.04, 0.04]},
    {"name": "Security Ink (UV-F)",  "sig": [0.85, 0.08, 0.06, 0.05, 0.05]},
    {"name": "Blue Ballpoint Ink",   "sig": [0.10, 0.55, 0.40, 0.15, 0.65]},
    # Biological
    {"name": "Human Skin (Light)",   "sig": [0.10, 0.28, 0.48, 0.70, 0.78]},
    {"name": "Human Skin (Dark)",    "sig": [0.05, 0.15, 0.28, 0.45, 0.60]},
    # Food
    {"name": "Fresh Red Meat",       "sig": [0.05, 0.12, 0.20, 0.55, 0.45]},
    {"name": "Oxidised Meat",        "sig": [0.06, 0.22, 0.30, 0.42, 0.40]},
    {"name": "Organic Dye/UV-F",     "sig": [0.80, 0.30, 0.25, 0.20, 0.15]},
]
