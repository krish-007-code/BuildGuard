# BuildGuard AI — BIM × LiDAR Structural Twin & Quality Inspection Workstation

Desktop- and mobile-ready BIM-to-scan quality inspection workstation pairing a **React 19 + TypeScript + Three.js** WebGL2 CAD/BIM client (`frontend/`) with a **Python FastAPI + Open3D + IfcOpenShell** geometry & deviation engine (`backend/`).

- **Live Web App (Vercel):** https://buildguard7.vercel.app
- **Full-Stack Container & API (Render):** https://buildguard-ai-9ppr.onrender.com

---

## Repository Structure

```text
buildguard-workstation/
├── backend/                     # Python FastAPI REST/WS API & 3D geometry backend
│   ├── alembic/                 # Database migrations (15-table PostgreSQL/SQLite schema)
│   ├── app/
│   │   ├── api/v1/              # Auth, projects, IFC models, scans, alignment, deviations, reviews, defects, reports, build_designs, AI
│   │   ├── core/                # Environment config, DB engine, Argon2/JWT security, WebSocket manager
│   │   ├── models/              # SQLAlchemy ORM models
│   │   └── services/            # IFC parser, spatial octree builder, Open3D FPFH/ICP aligner, cKDTree deviation engine, ReportLab PDF, OpenCV helper
│   ├── scripts/                 # Standalone demo benchmark generator
│   ├── tests/                   # Automated pytest benchmark & workflow suite
│   ├── alembic.ini
│   ├── pyproject.toml
│   ├── requirements.txt
│   └── schema.sql
├── frontend/                    # React + TypeScript + Tailwind + Three.js workstation
│   ├── e2e/                     # Portable Playwright end-to-end visual & functional audit script
│   ├── public/                  # Intro construction splash video & Web-IFC WASM assets
│   └── src/
│       ├── api/                 # Typed REST + WebSocket client
│       ├── components/          # SplashScreen, LoginGate, SimpleWorkstation, MaterialCostPanel, BuildAiView, DefectVisionView, ReportsView, CAD Pro panels
│       ├── stores/              # Zustand workstation & Build AI draft state
│       └── viewer/              # SharedCanvasHost, ThreeViewportPane, buildDraftUtils, buildingMeasurements, materialCostEstimator, BVH/snap tools
├── scripts/
│   └── dev.mjs                  # Single-command launcher for backend (uvicorn) + frontend (vite)
├── .dockerignore
├── .env.example                 # Template environment configuration
├── .gitignore
├── .vercelignore
├── Dockerfile                   # Multi-stage Node + Python 3.12 container build
├── package.json                 # Root workspace helper scripts
├── render.yaml                  # 1-click Render Docker Blueprint
├── vercel.json                  # Vercel Edge build + /api proxy rewrites
└── README.md
```

---

## Key Capabilities

- **Animated Intro Splash & Start Screen:** Charcoal & drafting-gold intro canvas playing foundation-to-house animation (*"Built once in a lifetime."*) with corner **Skip** support, auto-transitioning to a one-click **`Start your construction`** launch page (`Enter` key supported).
- **Build AI Parametric 3D Studio:** Configure 8 building shapes (`Rectangle`, `L-Shape`, `U-Shape`, `T-Shape`, `H-Shape`, `Hexagonal`, `Y-Wing`, `Cylinder`), foundations, cement mix (`M25`/`M40`/`M60`), steel/iron grade (`Fe-500D`/`Fe-550`/`ISMB`), all-sides glass, interior steps, furniture presets, and custom paint finishes with real-time 3D preview, fullscreen presentation mode (**View Fullscreen**), pillar span measurements, and `.ifc` promotion + matched scan generation.
- **Material Analysis & Construction Cost Prediction:** Parametric Bill of Quantities (cement bags, aggregates, steel tonnage, glazing area, interior steps, coating, furniture, labor/MEP) with **INR (`₹`) / USD (`$`)** and **Standard / Commercial / Premium** finish switchers plus 1-click CSV BOQ export.
- **Scan & Compare / CAD Pro Sync:** Seamless `Overlay`, `Split`, `Heatmap`, `BIM`, `3D Scan`, and `Wireframe` inspection modes synced between **Simple UI** and **CAD Pro** (`{3D} Structural Twin`, Section Box, Plan/Elevation/Section views, Vertex/Edge/Face snapping).
- **DefectVision & PDF Reports:** Manual bounding-box crack annotation + experimental OpenCV edge detection on inspection photos, annotated PNG download, and ReportLab multi-page PDF audit reports with live 3D snapshots.

---

## Quick Start

### Prerequisites
- **Python**: `3.11` or `3.12`
- **Node.js**: `20+`

### 1. Environment Setup
```bash
cp .env.example .env
```

### 2. Install Backend (`backend/`)
```bash
cd backend
python -m venv .venv
# Windows:
.venv\Scripts\python -m pip install --upgrade pip
.venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\alembic upgrade head
# macOS/Linux:
# .venv/bin/pip install -r requirements.txt && .venv/bin/alembic upgrade head
cd ..
```

### 3. Install Frontend (`frontend/`)
```bash
cd frontend
npm install
cd ..
```

### 4. Run Full Stack
```bash
npm run dev
```
- **Frontend Workstation:** http://localhost:5173/
- **Backend API & Docs:** http://127.0.0.1:8000/docs

---

## Default Seeded Demo Accounts (`DEMO DATA`)

| Role | Email | Password |
| :--- | :--- | :--- |
| **Admin** | `admin@buildguard.local` | `AdminPass123!` |
| **Engineer** | `engineer@buildguard.local` | `EngineerPass123!` |
| **Viewer** | `viewer@buildguard.local` | `ViewerPass123!` |

All seeded projects (`Meridian Civic Tower`, `Aurelia Y-Wing Spire`, `Solstice Cylindrical Exchange`, `Kairo Sovereign Pavilion`, `Veyra Hexagonal Atrium`, and `Nyx Twin-Wing Terminal`) use strictly fictional data labelled `DEMO DATA`.

---

## Running Checks & Tests

```bash
# Backend checks
cd backend
.venv\Scripts\ruff check app scripts tests
.venv\Scripts\mypy --no-sqlite-cache --follow-imports=silent app
.venv\Scripts\pytest

# Frontend checks (from root)
npm run typecheck
npm run lint
npm run test
npm run build
```

---

## One-Click Cloud Deployment

### Option A: Deploy Full Stack (Frontend + Python Backend) Free on Render
This repository includes a multi-stage `Dockerfile` and `render.yaml` Blueprint that packages React/Three.js (`frontend/dist`) and FastAPI + Open3D + IfcOpenShell (`backend/`) into one single-origin web service:

1. Open the 1-Click Render Deploy link:
   - **https://render.com/deploy?repo=https://github.com/krish-007-code/BuildGuard**
2. Sign in with GitHub and click **Apply** — Render automatically builds the `Dockerfile`, runs Alembic migrations + seeding, and gives you a live public `https://...onrender.com` URL.

### Option B: Split Deploy (Vercel Frontend + Render Backend)
- `vercel.json` (root) and `frontend/vercel.json` configure Vite (`frontend/dist`) on **Vercel** and automatically proxy `/api/*` and `/health` requests to your Render Python backend (`https://buildguard-ai-9ppr.onrender.com`), with zero CORS configuration required.

