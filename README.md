# BuildGuard AI — Context-Aware BIM × LiDAR Inspection Workstation

A full-stack **BIM-to-Scan Quality Assurance & 3D Digital Twin Workstation** pairing a **React 19 + TypeScript + Three.js** WebGL2 workstation (`frontend/`) with a **Python FastAPI + Open3D + IfcOpenShell + ReportLab** geometry, alignment, and context-aware decision engine (`backend/`).

- **Live Frontend (Vercel):** https://buildguard7.vercel.app
- **Full-Stack Container & API (Render):** https://buildguard-ai-vuub.onrender.com
- **License:** [MIT](./LICENSE)

---

## 1. Chosen Vertical

**Vertical:** Construction Quality Assurance, Structural Engineering & Interior Fitout Inspection (AEC Digital Twins).

### Primary Personas
1. **Structural Engineer (`structural_engineer`):** Prioritizes primary load-bearing frames (`Columns`, `Beams`, `Slabs`, `Rebar`, `Shear Walls`) during framing and slab pours under millimeter tolerance rules.
2. **Interior QA Engineer (`interior_qa`):** Focuses on multi-floor `Furniture` presets, glazing (`Windows`), partitions (`Walls`), and stair fitment (`Stairs`) prior to handover.
3. **Project Manager (`project_manager`):** Balances schedule blockers, `Pending` inspection bottlenecks, MEP sleeves, and parametric Bill-of-Quantities (BOQ) cost exposure.
4. **Safety Auditor (`safety_auditor`):** Enforces conservative structural safety checks across critical/minor scan deviations and DefectVision surface anomalies.

### Problem Solved
Field construction inspections fail silently when BIM schedules, raw LiDAR deviations, site photos, and floor-by-floor interior/structural checklists live in fragmented tools. BuildGuard AI unifies parametric 3D construction design (`Build AI`), LiDAR point-cloud registration (`Scan & Compare`), crack bounding-box inspection (`DefectVision`), floor-by-floor AI audit (`L1, L2, L3...`), and executive PDF reporting (`ReportLab`) inside one accessible workstation that runs **100% offline with zero API key**.

---

## 2. Approach & Logic

### Expectation Alignment Map
| Challenge Expectation | Concrete Code Implementation |
| :--- | :--- |
| **(a) Smart, dynamic assistant** | `backend/app/api/v1/ai.py` + `frontend/src/components/AiInspectorDrawer.tsx` inspect every building floor (`L1..Ln`), structural element, and interior furniture item on demand, streaming contextual explanations and persisting review verdicts. |
| **(b) Logical decisions based on user context** | `backend/app/schemas/ai.py` (`InspectionUserContext`) + `backend/app/services/decision_engine.py` (`evaluate_construction_context`) dynamically compute tolerance limits, rank issues via named persona/stage/risk weights, emit conflict guardrails, and output `"Why"` factor breakdowns + concrete next actions. |
| **(c) Practical real-world usability** | `Build AI` 8-shape parametric builder, real `.ifc` promotion (`build_designs.py`), live INR/USD BOQ estimator (`materialCostEstimator.ts`), site photo crack detector (`DefectVisionView.tsx`), multi-page audit PDF export (`pdf_report.py`), seeded demo projects, and zero-key fallback. |
| **(d) Clean, maintainable architecture** | Modular React tabs under `frontend/src/components/workstation/`, lazy-loaded views, strict TypeScript (`tsc --noEmit`), FastAPI routers + pure service layer, Ruff + Mypy compliance, centralized exception handling, and CI workflow (`.github/workflows/ci.yml`). |

### System Architecture

```mermaid
flowchart LR
  UI["React 19 + Three.js Workstation<br/>(Simple UI & CAD Pro Sync)"] -->|REST / WS + AbortController| API["FastAPI API v1<br/>SecurityHeaders + RateLimit"]
  API --> AUTH["Argon2id + HS256 JWT"]
  API --> GEO["Open3D FPFH/ICP + cKDTree<br/>IfcOpenShell + Floor Inspector"]
  API --> ENGINE["Pure Decision Engine<br/>(decision_engine.py)"]
  ENGINE -->|"Facts JSON (Ground Truth)"| LLM{"GEMINI_API_KEY<br/>Configured?"}
  LLM -->|Yes: Strict Schema + 10s Timeout| GEM["Gemini Structured Output<br/>(LlmStructuredResponse)"]
  LLM -->|No / Error / Timeout| FB["Deterministic Rule Engine Fallback<br/>(Clearly Labeled Badge)"]
  API --> DB[("SQLite / PostgreSQL<br/>SQLAlchemy + Alembic")]
  API --> PDF["ReportLab Audit PDF<br/>Floor-by-Floor L1..Ln + Furniture"]
```

### Decision Engine Flow

```mermaid
flowchart TD
  CTX["InspectionUserContext<br/>persona, site_stage, priority_risk,<br/>strictness, location, constraints"] --> TOL["resolve_tolerances()<br/>strict: 3/15mm | standard: 5/25mm | lenient: 10/35mm"]
  TOL --> GUARD{"Conflicting Context?<br/>e.g. safety + lenient"}
  GUARD -->|Yes| NOTE["Attach Conflict Guardrail Note<br/>Retain Critical Escalation"]
  GUARD -->|No| FLOOR["Evaluate L1..Ln Items & Deflections"]
  NOTE --> FLOOR
  FLOOR --> EMPTY{"0 BIM Elements?"}
  EMPTY -->|Yes| GUIDANCE["Return EMPTY_MODEL Guidance<br/>Open Build AI or Upload .ifc"]
  EMPTY -->|No| SCORE["Weighted Ranking:<br/>BASE_SEVERITY × PERSONA_WEIGHT<br/>× STAGE_BOOST × RISK_MULTIPLIER"]
  SCORE --> OUT["Top Ranked Decisions:<br/>Verdict, Score, Why Factors, Next Action"]
```

### Context Model & Deterministic Fallback
- **Typed Context (`InspectionUserContext`):** Accepts `persona`, `site_stage`, `priority_risk`, `strictness`, `site_location`, `weather_note`, and `constraints` (`custom_match_mm`, `custom_minor_mm`, `min_coverage_pct`, `escalate_pending`).
- **Engine as Ground Truth:** Every score, deviation status (`match` / `minor` / `critical` / `missing` / `uncertain`), and floor verdict (`Verified` / `Flagged` / `Pending`) is computed deterministically in Python (`app/services/decision_engine.py`) using named constant tables (`STRICTNESS_THRESHOLDS`, `PERSONA_CATEGORY_WEIGHTS`, `STAGE_CATEGORY_BOOST`, `RISK_MULTIPLIERS`). Different personas/stages/tolerances visibly change scores, re-rank priorities, and flip boundary verdicts.
- **Optional LLM Role (`GEMINI_API_KEY`):** When configured, `<ground_truth_json>` is passed alongside strictly delimited `<engineer_query>` text with a `10s` thread-pool timeout and Pydantic `LlmStructuredResponse` validation (`extra="forbid"`). Missing keys, timeouts, or upstream failures immediately return the clearly badged deterministic engine result without interrupting the workflow.

---

## 3. How the Solution Works

1. **Launch Screen (`SplashScreen` + `LoginGate`):** Opens with *"Built once in a lifetime."* canvas intro (`Skip` supported) into the one-click **`Start your construction`** workspace entry (`Enter` supported) backed by a pre-seeded engineering demo account.
2. **Dashboard & Multi-Project Twins:** Displays 4 KPI cards (Active Building, Deviations Flagged, Alignment RMSE, Budget Utilization), live interactive 3D twin with camera presets (`3D`, `Top`, `Side`, `Front`) + heatmap toggle + pillar span overlay, site photo manager, component drill-down, and Planned-vs-Actual progress chart.
3. **Build AI Studio:** Configure 8 building shapes (`rectangle`, `l-shape`, `u-shape`, `t-shape`, `h-shape`, `hexagon`, `y-wing`, `cylinder`), foundation (`raft` / `piles` / `footings`), concrete mix (`M25` / `M40` / `M60`), steel grade (`Fe500D` / `Fe550` / `ISMB`), parametric plot/height/pillar sliders, floor-by-floor (`L1..Ln`) structural/glass/furniture layers, custom paint colors, and surroundings (`Trees`, `Land`, `Sky`). **Build & Open 3D View** exports a real `.ifc` file and synthetic matched LiDAR scan.
4. **AI Inspector Drawer:** Change `Role focus`, `Construction stage`, `Risk priority`, or `Tolerance mode` to re-rank floor items dynamically with `"Why"` factor pills, guardrail notes, optional natural-language Q&A, floor accordion (`L1..Ln`), and one-click **Inspect Floors & Download Audit PDF**.
5. **DefectVision & PDF Audit Reports:** Draw manual crack bounding boxes or run OpenCV edge detection on uploaded site photos, export annotated evidence PNGs, and generate ReportLab multi-page inspection PDFs listing every floor (`L1`, `L2`, `L3`...) with structural items, furniture presets, and statuses (`Verified`, `Flagged`, `Pending`).

### Repository Structure
```text
buildguard-workstation/
├── .github/workflows/ci.yml              # Automated backend & frontend CI pipeline
├── env.example                           # Documented environment template (no real secrets)
├── LICENSE                               # MIT License
├── package.json                          # Unified root scripts (dev, lint, typecheck, test, build, check)
├── scripts/
│   ├── dev.mjs                           # Single-command backend + frontend launcher
│   └── check.mjs                         # Cross-platform runner for lint, typecheck, test & build
├── backend/
│   ├── alembic/                          # Schema migrations
│   ├── app/
│   │   ├── api/v1/                       # Versioned routers (ai, auth, build_designs, projects, reports, reviews...)
│   │   ├── core/                         # Config validation, database session, Argon2/JWT security, middleware
│   │   ├── models/                       # SQLAlchemy ORM entities + indexes + passive_deletes
│   │   ├── schemas/                      # Strict Pydantic v2 schemas (extra="forbid")
│   │   └── services/                     # decision_engine.py, floor_inspector.py, alignment_service.py, pdf_report.py, seed.py
│   ├── requirements.txt                  # Pinned Python dependencies
│   └── tests/                            # Pytest unit, security, LLM-mock, fallback & PDF tests
└── frontend/
    ├── src/
    │   ├── api/                          # Typed API client with AbortSignal support
    │   ├── components/
    │   │   ├── workstation/              # Split Dashboard, Projects, Build AI, Scan & Compare tab modules
    │   │   ├── AiInspectorDrawer.tsx     # Context-aware accessible AI drawer
    │   │   ├── DefectVisionView.tsx      # Lazy-loaded photo defect annotation & OpenCV view
    │   │   ├── MaterialCostPanel.tsx     # Lazy-loaded INR/USD BOQ & CSV export modal
    │   │   └── ReportsView.tsx           # Lazy-loaded floor-by-floor & PDF report generator
    │   ├── stores/                       # Zustand workspace + Build AI state
    │   ├── styles/index.css              # Design tokens, focus-visible rings, reduced-motion, skip-link
    │   ├── viewer/                       # Single shared WebGL2 renderer, ThreeViewportPane, BVH/snaps, estimators
    │   └── __tests__/                    # Vitest + Testing Library + axe-core accessibility & domain tests
    └── vite.config.ts                    # Vite 8 build + Rolldown manual vendor chunking
```

---

## 4. Assumptions Made

- **Single-Node SQLite Default:** Local development uses SQLite (`storage/buildguard.db`) managed by Alembic migrations so evaluators can clone and run with zero external database setup; `DATABASE_URL` accepts PostgreSQL in production.
- **Seeded Fictional Benchmark Projects:** Six fictional sample projects (`Meridian Civic Tower`, `Aurelia Y-Wing Spire`, `Solstice Cylindrical Exchange`, `Kairo Sovereign Pavilion`, `Veyra Hexagonal Atrium`, `Nyx Twin-Wing Terminal`) are automatically seeded via `seed_initial_data` on FastAPI lifespan startup so the workstation is immediately usable with no API key.
- **Tolerance Defaults:** Standard profile inherits `5.0 mm` match / `25.0 mm` minor tolerances unless overridden by `strict` (`3.0 / 15.0 mm`), `lenient` (`10.0 / 35.0 mm`), or project Settings.
- **Parametric BOQ Estimation:** Material quantities (`concreteM3`, `steelTonnes`, glazing, interior furnishings) use deterministic unit-rate heuristics in `materialCostEstimator.ts` intended for comparative design feedback rather than certified tender pricing.

---

## 5. Setup & Run

### Prerequisites
- **Python:** `3.12` (or `3.11+`)
- **Node.js:** `20+` (`npm`)

### 1. Quick-Start Local Setup (< 5 Commands)
```bash
cp env.example .env
python -m venv backend/.venv && backend/.venv/Scripts/python -m pip install -r backend/requirements.txt   # macOS/Linux: backend/.venv/bin/pip
backend/.venv/Scripts/python -m alembic -c backend/alembic.ini upgrade head
npm --prefix frontend install && npm run dev
```
- **Web App:** http://localhost:5173/
- **API Health & DB Readiness:** http://127.0.0.1:8000/health
- **Interactive OpenAPI Docs:** http://127.0.0.1:8000/docs

### 2. Environment Variables (`.env`)
All cloud credentials are **optional** for local evaluation and offline demos:
| Variable | Default / Required | Purpose |
| :--- | :--- | :--- |
| `APP_ENV` | `development` | Set to `production` in deployed APIs to enforce strict secret checks and disable dev passwords. |
| `JWT_SECRET_KEY` | Required (`>=32` chars in prod) | HS256 signing key; startup fails fast in production if left at dev default or `<32` chars. |
| `DATABASE_URL` | `sqlite:///./storage/buildguard.db` | SQLAlchemy DB URI; production requires a PostgreSQL URI (Render `fromDatabase` supplies this). |
| `STORAGE_BACKEND` | `local` | Use `local` for Render's `/app/storage` disk fallback (ephemeral across free-tier restarts), or `s3` for durable object storage. |
| `S3_ENDPOINT_URL` / `S3_BUCKET` / `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` / `S3_REGION` | Required only when `STORAGE_BACKEND=s3` | Object storage configuration for photos, scans, IFC files, and PDF reports. |
| `REDIS_URL` | Recommended in production | Enables distributed sliding-window rate limiting across workers (`429` + `Retry-After`). Render key-value or Redis connection string. |
| `DAILY_AI_QUOTA` | `50` | Per-user daily quota for Gemini and Photo-to-BIM reconstructions. |
| `REQUIRE_VERIFIED_EMAIL_FOR_AI` | `true` | Requires email OTP verification before Photo-to-BIM / AI endpoints. |
| `COST_UNCERTAINTY_PCT` | `30` | Conceptual screening estimate +/- band printed in UI, API, and PDFs. |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASSWORD` / `SMTP_FROM` | Optional (Console dev default) | Pluggable transactional email backend for OTP verification and password resets. |
| `SENTRY_DSN` | Optional | Enables unhandled-exception telemetry on FastAPI startup (`GET /health/ready` readiness probe). |
| `TRUSTED_PROXIES` | Optional CIDR/IP CSV | Only reads `X-Forwarded-For` when request originates from listed reverse proxies. |
| `GEMINI_API_KEY` | Optional (Opt-in consent required) | Enables live Gemini explanations/vision only with explicit user consent; falls back cleanly to deterministic engine. |
| `INITIAL_ADMIN_EMAIL` / `INITIAL_ADMIN_PASSWORD` | Optional | Provisions initial production admin account (`APP_ENV=production`) without public admin self-registration. |
| `DEMO_SEED_ENABLED` | `true` | Seeds the 6 read-only `is_sample=true` architectural starter templates on startup. |

#### Deployment environment variables
- **Vercel:** set `VITE_API_URL=https://buildguard-ai-vuub.onrender.com` (no trailing slash).
- **Render:** set `APP_ENV=production`, `JWT_SECRET_KEY` (>=32 characters), `DATABASE_URL` (PostgreSQL), `REDIS_URL`, `CORS_ORIGINS=https://buildguard7.vercel.app,http://localhost:5173,http://127.0.0.1:5173`, and choose `STORAGE_BACKEND=local` or configure all `S3_*` variables. Optional: `GEMINI_API_KEY`, `SENTRY_DSN`, `INITIAL_ADMIN_EMAIL`, `INITIAL_ADMIN_PASSWORD`, SMTP variables.
- Render local storage is a documented fallback: it is fast for demos but files may be lost on free-tier restart or redeploy. Use S3 for durable uploaded photos, IFC files, and reports.

### 3. Production Security, Honest Uncertainty & Backups
- **Zero Privilege Escalation & Sample Isolation:** `POST /api/v1/auth/register` strictly restricts self-registration to `engineer` and `viewer`. Shared starter templates (`is_sample=true`) are read-only (`403`) for non-admins and stamp *"Sample data, not a real measurement"* on PDF/PNG exports; users click **Clone** to customize in their own workspace.
- **Photo-to-BIM & Defect Evaluation (`backend/eval/`):** Photo-to-BIM computes confidence (`0..1`), calibration status (`calibrated` vs `unscaled`), and conceptual screening ranges (**Conceptual estimate (screening only), approx +/-30%**), always paired with **"Not a substitute for a licensed structural/civil engineer's survey."** OpenCV candidate regions are labeled **"candidate areas for human review"** with `Confirm`/`Reject` actions and precision/recall evaluation scripts in [`backend/eval/`](./backend/eval/README.md).
- **Privacy (`PRIVACY.md`):** Uploaded photos automatically strip EXIF/GPS metadata via Pillow (`ImageOps.exif_transpose` + chunk removal), enforce decompression-bomb limits (`MAX_IMAGE_PIXELS`), and gate external Gemini calls on user opt-in consent. Data export (`GET /api/v1/auth/me/export`) and account deletion (`DELETE /api/v1/auth/me`) are built in.
- **Automated PostgreSQL Backups:** Schedule daily logical dumps with `./scripts/backup-db.sh` (`pg_dump | gzip`) and verify Neon/Postgres point-in-time recovery.
- **GitHub Branch Protection Checklist (`main`):** Require pull requests before merging, block force-pushes, and mark CI jobs `backend`, `frontend`, `security`, and `e2e-a11y` from [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) as required status checks.

### 4. Two-Minute Hackathon Demo Script
1. **Launch (0:00–0:20):** Click `Skip intro video` -> click `Start your construction` (zero-typing demo session) -> explore Dashboard 3D camera presets (`3D`, `Top`, `Side`, `Front`) and light/dark themes.
2. **Portfolio Variety (0:20–0:40):** Open `Projects` -> confirm all 6 distinct footprints (`Meridian Civic Tower`, `Aurelia Y-Wing Spire`, `Solstice Cylindrical Exchange`, `Kairo Sovereign Pavilion`, `Veyra Hexagonal Atrium`, `Nyx Twin-Wing Terminal`).
3. **Parametric BIM Export (0:40–1:10):** Open `Build AI`, pick `U-Shape Courtyard` (or `T-Shape Tower`), toggle surroundings (`Sky`/`Trees`/`Land`) and Material Cost BOQ (INR/USD), then click **Build & Open 3D View** to export real `.ifc` + LiDAR scan.
4. **Inspection & AI (1:10–1:40):** Toggle `Overlay` / `Heatmap` / `Split` in `Scan & Compare` -> open **AI Inspector** -> switch Role (`Structural Engineer` <-> `Interior QA`) & Tolerance (`Strict` <-> `Standard`) to observe ranked reasons update live.
5. **Defects & PDF Audit (1:40–2:00):** Open `DefectVision` -> load sample crack photo -> run `OpenCV Crack Suggest` -> export annotated PNG -> finish in `Reports` with **Generate Multi-Page PDF** + **Download PDF**.

### 5. Docker Compose Stack (PostgreSQL + Backend + Nginx Frontend)
```bash
docker compose up --build
```
- **Frontend (`nginx`):** http://localhost:5173/ (proxies `/api/*` and `/health` to backend container)
- **Backend (`uvicorn`):** http://localhost:8000/health
- **PostgreSQL 16:** Healthchecked via `pg_isready` before API migration (`alembic upgrade head`)

### 6. Core API Reference & Authentication
- Interactive OpenAPI Docs: `/docs` · Health & DB Readiness: `/health` (`200 ok` / `503 degraded`)
- **Auth & Token Rotation:** `POST /api/v1/auth/login`, `POST /api/v1/auth/demo-session` (scoped demo engineer), `POST /api/v1/auth/refresh` (rotates access + refresh JWTs with `"type"` isolation), `GET /api/v1/auth/me`, `POST /api/v1/auth/register` (admin-only).
- **Pagination:** Collection routes (`GET /api/v1/projects`, `/projects/{id}/elements`, `/reviews/project/{id}`, `/reports/project/{id}`) support `skip` & `limit` query parameters and emit `X-Total-Count` response headers.
- **3D BIM, LiDAR & AI:** `/build-designs`, `/models/upload/{id}`, `/scans/upload/{id}`, `/alignment/run`, `/deviations/compute/{run_id}`, `/ai/diagnose`, `/photos`, `/defects`, `/reports/generate/{id}`.

### 7. Workstation Views Overview (Simple UI + CAD Pro)
| View | Capabilities |
| :--- | :--- |
| **Dashboard** | KPI telemetry cards, interactive Three.js 3D twin (`3D` / `Top` / `Side` / `Front` presets), pillar span overlay, site photo, component drill-down |
| **Projects** | 6 distinct structural footprints (`Meridian`, `Aurelia`, `Solstice`, `Kairo`, `Veyra`, `Nyx`) with CRUD, custom photo upload, & 3D preview launch |
| **Build AI** | 8 architectural footprints, foundation/cement/iron presets, floor-by-floor structural/furniture layers, INR/USD BOQ estimator, real `.ifc` export |
| **Scan & Compare** | FPFH/ICP alignment, `Overlay` / `Split` / `Heatmap` / `BIM` / `3D Scan` / `Wireframe` modes, element review workflow |
| **DefectVision** | Site photo crack annotation bounding boxes, experimental OpenCV crack detector, annotated PNG export |
| **Reports** | Multi-page ReportLab PDF inspection report generation with floor-by-floor schedules (`L1..Ln`) & BOQ breakdown |

### 8. Verified Lint, Type-Check, Test & Build Commands
Run from repository root:
```bash
npm run lint          # Backend ruff check + Frontend eslint (--max-warnings=0, no-explicit-any)
npm run typecheck     # Backend mypy + Frontend tsc --noEmit
npm run format:check  # Prettier style verification across frontend TypeScript & CSS
npm run test          # Backend pytest (>=80% cov) + Frontend vitest + axe-core
npm run build         # TypeScript project build + Vite production bundle
npm run check         # Runs all four stages sequentially
```

---

## 6. Security, Efficiency & Accessibility Highlights

- **Security (`backend/app/core/security_middleware.py`, `schemas/`, `config.py`):**
  - Startup validation fails fast in `APP_ENV=production` if `JWT_SECRET_KEY` still uses the default development secret.
  - Strict Pydantic v2 schemas (`ConfigDict(extra="forbid")`), field length caps, and control-character stripping reject unvalidated/unknown keys with HTTP `422`.
  - Prompt-injection boundaries wrap user text in `<engineer_query>` data delimiters and enforce `LlmStructuredResponse` JSON schema parsing while keeping `decision_engine.py` authoritative.
  - Response hardening adds `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, restrictive `Content-Security-Policy`, `10 MB` JSON size guard, per-IP sliding-window rate limiting (`120 req/min`), and generic client HTTP `500` responses without stack traces.
- **Efficiency (`backend/app/api/v1/ai.py`, `frontend/vite.config.ts`, `SimpleWorkstation.tsx`, `App.tsx`):**
  - Bounded `OrderedDict` LRU/TTL cache (`20s` TTL, max `64` entries) prevents redundant repeated context evaluations/LLM calls.
  - `AbortController` cancels superseded in-flight AI diagnosis requests when switching context selectors rapidly.
  - Heavy secondary panels (`DefectVisionView`, `ReportsView`, `MaterialCostPanel`, `AiInspectorDrawer`, `Modals`, CAD Pro panels) are code-split with `React.lazy` + `Suspense` and Rolldown `manualChunks` (`three-vendor`, `query-vendor`, `icons-vendor`).
  - Removed `~4.4 MB` of dead WASM binaries and unused `@thatopen/*` / `web-ifc` packages.
- **Accessibility (`frontend/src/styles/index.css`, `SimpleWorkstation.tsx`, `ThreeViewportPane.tsx`, `AiInspectorDrawer.tsx`):**
  - Semantic landmarks (`<header>`, `<nav aria-label="Primary Navigation">`, `<aside>`, `<main id="main-content">`), skip-to-content link, active `aria-current="page"`, `:focus-visible` outlines, `prefers-reduced-motion` support, `aria-live="polite"` status banners, `aria-busy` indicators, accessible labels on all form inputs, keyboard `1`–`4` camera presets + `sr-only` text descriptions on Three.js 3D viewports, and automated `axe-core` audit coverage in Vitest.
