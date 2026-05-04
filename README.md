# Atomos — Multispectral Imaging Acquisition & Analysis

**Atomos** is a desktop application for multispectral image (MSI) acquisition and analysis, designed to work alongside a custom 3-axis SCARA robot carrying a 5-band multispectral payload (UV · Blue · Green · Red · IR).

The system captures per-band reflectance images, extracts spectral signatures, and applies domain-specific models for **meat quality**, **soil analysis**, and **general material classification** — all from a single interface.

---

## Hardware Setup

![Robot and MSI device](docs/REPORT/images/robot_and_msi_device_and_sample.png)

The physical platform consists of a 3-axis SCARA robot with an embedded electronic box and a 5-band multispectral payload positioned over the sample. Positioning and capture are controlled directly from the application.

---

## Interface

![Atomos UI — Meat Quality Analysis](docs/REPORT/images/atomic%20open%20software.jpeg)

The interface is organized into specialized pages accessible via the sidebar:

| Page | Description |
|---|---|
| **Capture** | Trigger acquisition and visualize per-band frames |
| **Spectral Analysis** | Reflectance spectrum, band stats, SNV normalization |
| **Chemical Analysis** | Functional group inference, material classification |
| **Applied Analysis** | PCA, absorbance, ROI tools |
| **Soil Analysis** | Soil-specific indices (organic matter, moisture, clay) |
| **Meat Analysis** | Freshness score, myoglobin redox forms, quality indices |
| **Robot** | SCARA motion control and positioning |

---

## Captured Frames

![Captured frames — 5 bands](docs/REPORT/images/capture_frames.jpeg)

Each acquisition produces one image per spectral band (365 nm · 450 nm · 530 nm · 660 nm · 850 nm). Per-band reflectance percentages are shown inline.

---

## Reflectance Spectrum

![Reflectance spectrum](docs/REPORT/images/reflectance_spectrum.jpeg)

The reflectance spectrum is computed from the mean pixel intensity per band and displayed as an interactive curve with per-band readouts.

---

## Architecture

```
atomos/
├── src/                    # Electron + React frontend (TypeScript)
│   └── renderer/
│       ├── components/     # UI pages and layout
│       ├── stores/         # Zustand state management
│       └── utils/          # Domain models and type definitions
├── python/
│   └── atomos_backend/     # FastAPI analysis backend
│       ├── server.py       # REST API (localhost:7842)
│       ├── spectral.py     # Core spectral algorithms
│       └── spectral_constants.py  # Band order, reference spectra
└── docs/
    └── REPORT/             # Research paper and figures
```

The Electron renderer communicates with a local Python/FastAPI server (`localhost:7842`) for all compute-heavy spectral processing. The backend is never exposed beyond loopback.

---

## Stack

- **Frontend:** Electron · React 18 · TypeScript · Tailwind CSS · Zustand
- **Backend:** Python · FastAPI · NumPy · SciPy
- **Hardware:** BLE (Noble) for robot control · custom 5-band MSI payload

---

## Getting Started

### Prerequisites

- Node.js ≥ 18
- Python ≥ 3.12

### Install & run

```bash
# Frontend
npm install
npm start

# Backend (separate terminal)
cd python
pip install -r requirements.txt
uvicorn atomos_backend.server:app --port 7842
```

---

## License

MIT
