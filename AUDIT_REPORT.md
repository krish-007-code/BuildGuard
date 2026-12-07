# BuildGuard AI — Engineering Audit Report

- **Repository:** `https://github.com/krish-007-code/BuildGuard` (`main`)
- **Frontend Deployment Target:** `https://buildguard7.vercel.app`
- **Backend Container Target:** `https://buildguard-ai-9ppr.onrender.com`
- **Audit Scope:** 3D Geometry & Rendering, Backend API & Auth, Concurrency & CPU Offloading, Real-Browser WCAG AA Accessibility, Interactive Control Verification, Dependency Security, and CI/Documentation.

---

## Executive Scorecard

| Dimension | Baseline Findings Resolved | Verified State |
| :--- | :--- | :--- |
| **3D Geometry & Shape Fidelity (Bug #1)** | Concave curtain walls distorted (`u-shape`, `l-shape`, `t-shape`, `h-shape`, `y-wing`), full-scene unit-box instancing flattened slabs/windows/stairs above 150 elements, beams crossed open courtyards, and backend IFC4/scan synthesis ignored non-rectangular footprints. | Rewrote `buildCurtainShell`, exported `buildPolygonPts`, unified wing-safe `computeShapeBeamSpecs` / `computeShapeCoreAnchor`, excluded shaped categories from unit-box instancing (`SharedCanvasHost.tsx`), and aligned `build_designs.py` IFC4 & LiDAR sampling. |
| **Auth, Secrets & Perimeter Security** | Hardcoded frontend demo password in `LoginGate.tsx`, production default admin seeding, unauthenticated photo endpoints, global tolerance mutation by non-admins, unverified `X-Forwarded-For` trust, and blocking Open3D/IFC file work on the event loop. | Added `POST /api/v1/auth/demo-session`, production startup secret guards (`config.py`), `TRUSTED_PROXIES` + optional `REDIS_URL` rate limiter, `Depends(get_current_user)` + containment on photo routes (`AuthorizedImage.tsx` client loader), `ISO-10303-21;` & `.pcd` validation, and `run_in_threadpool` offloading. |
| **Real-Browser Accessibility (WCAG 2.1 AA)** | `axe-core` in Chromium caught missing form labels in `DefectVisionView.tsx` & `ReportsView.tsx`, non-focusable scroll containers (`AiInspectorDrawer.tsx`), and dark-mode contrast failures (`text-rose-800` / unadapted pills). | Fixed all labels, `role="dialog"` / `role="region"` attributes, `tabIndex={0}` scroll regions, and dark-mode contrast classes. Verified **0 violations** across all 8 views/states in both Light & Dark themes (`docs/axe-audit.json`). |
| **Interactive Controls & Responsiveness** | Verified across desktop (`1440x900`), tablet (`768x1024`), and mobile (`390x844`). | `510` control checks in Playwright (`docs/button-audit.json`) + `e2e-audit.mjs` flow checks passed with **0 console errors**, **0 failed requests (`>=400`)**, and **0 horizontal overflow**. |
| **Supply Chain & CI/CD** | `pip-audit` detected `pydantic-settings==2.13.1` (`CVE-2026-58203`) and `python-multipart==0.0.22` (`PYSEC-2026-3036..3040`). | Upgraded to `pydantic-settings==2.16.4` & `python-multipart==0.0.34` (**0 known vulnerabilities**); `npm audit --audit-level=high` exits `0`; added `.github/workflows/security.yml`, `dependabot.yml`, and full CI Playwright/Alembic/coverage gates. |
