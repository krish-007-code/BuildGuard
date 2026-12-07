# BuildGuard AI — Comprehensive Codebase Audit (`AUDIT.md`)

**Audit Target:** `BuildGuard AI` (`React 19 + TypeScript 5.9 + Three.js 0.184` + `FastAPI 0.165 + Open3D + IfcOpenShell + SQLAlchemy 2.1 + PostgreSQL/SQLite`)  
**Scope:** Security, Type-Safety, Performance, Code Quality, Reliability/UX, DevOps, and Test Coverage ranked by severity prior to Phases 2–7 remediation.

---

## Ranked Findings

### High Severity
1. **Missing JWT Token Refresh Endpoint (`backend/app/api/v1/auth.py`, `frontend/src/api/client.ts`):**
   - `create_access_token` issues bearer tokens expiring after `JWT_EXPIRE_MINUTES` (`720` min default), with no `POST /api/v1/auth/refresh` endpoint or client-side automatic refresh on `401` expiry, causing abrupt session termination during long site audits.
2. **N+1 Query Pattern in Project Listing (`backend/app/api/v1/projects.py` `_serialize_project`):**
   - `list_projects()` invokes `_serialize_project(db, row)` inside a Python loop, executing 4 separate `SELECT COUNT(*)` queries per project (`Level`, `Element`, `Scan`, `BimModel`), causing `1 + 4N` DB round-trips per portfolio fetch.
3. **Unbounded List Endpoints Without Pagination (`projects.py`, `reviews.py`, `reports.py`, `defects.py`):**
   - Collection endpoints fetch and serialize every row without `skip` / `limit` pagination parameters or `X-Total-Count` response headers, risking memory/latency degradation as project element and review counts grow.
4. **No Retry/Backoff Logic on Gemini API Calls (`backend/app/api/v1/ai.py` `_call_gemini_structured`):**
   - Transient HTTP `429` / `503` / network hiccups from the Gemini SDK immediately fall back on the first attempt instead of performing bounded exponential-backoff retry before deterministic fallback.

### Medium Severity
5. **Missing Split Containerization & Local Production Stack (`docker-compose.yml`, `backend/Dockerfile`, `frontend/Dockerfile`):**
   - Only a single combined `Dockerfile` for Render exists (`render.yaml`). There is no multi-service `docker-compose.yml` wiring PostgreSQL (`pg_isready` healthcheck), FastAPI API (`/health`), and static Nginx frontend with security/proxy headers.
6. **Lighthouse SEO Metadata Missing in `frontend/index.html`:**
   - `frontend/index.html` lacks `<meta name="description">`, `<meta name="theme-color">`, and social/OpenGraph metadata tags needed for a 95+ Lighthouse SEO score.
7. **Missing `React.memo` on Frequently Re-Rendered Cards (`WorkstationDashboardTab.tsx`, `WorkstationScanCompareTab.tsx`):**
   - Component lists and metric panels re-render on sibling UI state changes (e.g., review note typing, camera preset clicks) without memoization or `useCallback` stabilization in `SimpleWorkstation.tsx`.
8. **Synchronous Image Decoding Inside Async Route (`projects.py` `upload_project_photo`):**
   - `Image.open(BytesIO(raw)).verify()` executes directly inside an `async def` route handler rather than via `run_in_threadpool`.

### Low Severity
9. **Prettier Execution Script Quoting (`package.json` & `frontend/package.json`):**
   - `npm run format` passes `"src/**/*.{ts,tsx,css}"` via `npm --prefix`, which requires a dedicated `"format:check"` script inside `frontend/package.json` so glob expansion behaves identically on Windows PowerShell and POSIX CI shells.
10. **Unit Test Gaps on Client API Wrapper, `AuthorizedImage`, & Auth Refresh:**
    - `backend/tests/` covers security hardening (`test_security_hardening.py`) and 3D shape/IFC/LiDAR logic (`test_phase4_5.py`) at `83.46%` coverage, while `frontend/src/api/client.ts` (retry/refresh error handling) and `AuthorizedImage.tsx` lack dedicated Vitest unit tests (`domainLogic.test.ts` / `aiInspector.test.tsx`).

---

## Baseline Metrics Prior to Phase 2
- **TypeScript Strict (`tsc --noEmit`):** 0 errors, 0 `any` occurrences in `frontend/src/`.
- **Backend Static Checks (`ruff check`, `ruff format --check`, `mypy app`, `alembic check`):** All clean (`43` mypy source files).
- **Test Suites:** Backend `17 passed` (`83.46%` coverage), Frontend Vitest `3 files / 9 passed`.
- **Browser Audits:** `@axe-core/playwright` `0` violations across Light/Dark views; `button-audit.spec.ts` `510` controls passed; `e2e-audit.mjs` `0` console/page errors.
