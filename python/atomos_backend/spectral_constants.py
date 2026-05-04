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
    {"name": "Healthy Leaf",         "sig": [0.05, 0.10, 0.35, 0.12, 0.85], "mode": "vegetation"},
    {"name": "Stressed Vegetation",  "sig": [0.06, 0.12, 0.30, 0.25, 0.55], "mode": "vegetation"},
    {"name": "Dry/Senescent Leaf",   "sig": [0.08, 0.15, 0.32, 0.40, 0.45], "mode": "vegetation"},
    # Soils
    {"name": "Bare Soil (Moist)",    "sig": [0.10, 0.15, 0.22, 0.28, 0.38], "mode": "soil"},
    {"name": "Bare Soil (Dry)",      "sig": [0.20, 0.28, 0.35, 0.42, 0.55], "mode": "soil"},
    {"name": "Iron-Rich Soil",       "sig": [0.08, 0.14, 0.30, 0.55, 0.60], "mode": "soil"},
    {"name": "Humic/Organic Soil",   "sig": [0.35, 0.12, 0.18, 0.20, 0.30], "mode": "soil"},
    # Water
    {"name": "Water / Wet Surface",  "sig": [0.08, 0.10, 0.14, 0.06, 0.02], "mode": "unknown"},
    # Synthetic
    {"name": "Plastic (White)",      "sig": [0.75, 0.80, 0.82, 0.83, 0.85], "mode": "unknown"},
    {"name": "Plastic (Black)",      "sig": [0.03, 0.04, 0.04, 0.04, 0.05], "mode": "unknown"},
    # Documents / forensic
    {"name": "White Paper (OB)",     "sig": [0.92, 0.85, 0.83, 0.82, 0.70], "mode": "forensic_document"},
    {"name": "Paper (No Brightener)","sig": [0.55, 0.58, 0.60, 0.60, 0.58], "mode": "forensic_document"},
    {"name": "Iron-Gall Ink",        "sig": [0.02, 0.05, 0.06, 0.06, 0.08], "mode": "forensic_document"},
    {"name": "Carbon/India Ink",     "sig": [0.04, 0.04, 0.04, 0.04, 0.04], "mode": "forensic_document"},
    {"name": "Security Ink (UV-F)",  "sig": [0.85, 0.08, 0.06, 0.05, 0.05], "mode": "forensic_document"},
    {"name": "Blue Ballpoint Ink",   "sig": [0.10, 0.55, 0.40, 0.15, 0.65], "mode": "forensic_document"},
    # Biological
    {"name": "Human Skin (Light)",   "sig": [0.10, 0.28, 0.48, 0.70, 0.78], "mode": "unknown"},
    {"name": "Human Skin (Dark)",    "sig": [0.05, 0.15, 0.28, 0.45, 0.60], "mode": "unknown"},
    # Food — meat
    {"name": "Fresh Red Meat",       "sig": [0.05, 0.12, 0.20, 0.55, 0.45], "mode": "meat"},
    {"name": "Oxidised Meat",        "sig": [0.06, 0.22, 0.30, 0.42, 0.40], "mode": "meat"},
    {"name": "Degraded Meat",        "sig": [0.08, 0.25, 0.35, 0.28, 0.30], "mode": "meat"},
    {"name": "Fresh Poultry",        "sig": [0.10, 0.28, 0.42, 0.48, 0.52], "mode": "meat"},
    {"name": "Oxidised Poultry",     "sig": [0.12, 0.35, 0.52, 0.38, 0.42], "mode": "meat"},
    {"name": "Degraded Poultry",     "sig": [0.18, 0.48, 0.62, 0.32, 0.28], "mode": "meat"},
    {"name": "Organic Dye/UV-F",     "sig": [0.80, 0.30, 0.25, 0.20, 0.15], "mode": "forensic_document"},
]

# Minimum cosine similarity score to trust a mode vote from a signature.
MODE_DETECTION_MIN_SCORE = 0.92
