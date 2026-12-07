# BuildGuard AI — Security Audit Summary

See also [docs/SECURITY.md](file:///C:/Users/CHEBOLE%20YAMINI/.gemini/antigravity/scratch/buildguard-workstation/docs/SECURITY.md) and automated workflows ([.github/workflows/security.yml](file:///C:/Users/CHEBOLE%20YAMINI/.gemini/antigravity/scratch/buildguard-workstation/.github/workflows/security.yml)).

## Controls Verified by Automated Tests ([test_security_hardening.py](file:///C:/Users/CHEBOLE%20YAMINI/.gemini/antigravity/scratch/buildguard-workstation/backend/tests/test_security_hardening.py))
- **Production Secret Hygiene:** `Settings.validate_runtime()` raises `RuntimeError` in `APP_ENV=production` when `JWT_SECRET_KEY` is shorter than 32 characters or matches the development default.
- **Zero Hardcoded Demo Password in Frontend Bundle:** `LoginGate.tsx` delegates 1-click entry to `POST /api/v1/auth/demo-session`, issuing a scoped `engineer` token (`demo@buildguard.local`) instead of embedding or posting admin credentials.
- **No Auto-Seeded Default Admin in Production:** `seed_initial_data` skips hardcoded local accounts in `APP_ENV=production` and creates an admin only from `INITIAL_ADMIN_EMAIL` / `INITIAL_ADMIN_PASSWORD`.
- **Authorization & Resource Containment:**
  - `PATCH /api/v1/settings` (global settings, `project_id is None`) returns `403` for non-admin tokens.
  - `DELETE /api/v1/projects/{id}` returns `403` when `demo@buildguard.local` attempts to delete shared `is_demo` showcase projects.
  - `GET /api/v1/projects/{id}/photo` and `GET /api/v1/photos/{id}/image` reject unauthenticated requests with `401` and enforce resolved-path directory containment.
- **Proxy Spoofing & Rate Limiting:** `_resolve_client_ip()` ignores `X-Forwarded-For` unless `request.client.host` matches `TRUSTED_PROXIES`. `RateLimitMiddleware` supports optional `REDIS_URL` with a bounded `4096`-bucket LRU fallback and returns HTTP `429` with `Retry-After`.
- **Upload Magic-Header Validation & Threadpool Offloading:** Rejects malformed `.ifc` (missing `ISO-10303-21;` prefix) and invalid `.pcd` uploads with `400`, while parsing IFC4 models and spatial point-cloud octrees inside `run_in_threadpool`.

## Dependency & Vulnerability Scans
- **Backend (`pip-audit -r requirements.txt`):** Upgraded `pydantic-settings` (`2.13.1` -> `2.16.4`, resolving `CVE-2026-58203`) and `python-multipart` (`0.0.22` -> `0.0.34`, resolving `PYSEC-2026-3036..3040`). Re-verified: **`No known vulnerabilities found`** (exit `0`).
- **Frontend (`npm audit --audit-level=high`):** **`0` high/critical vulnerabilities** (exit `0`; 7 moderate findings remain isolated to dev-only ESLint dependency `@typescript-eslint/typescript-estree` -> `minimatch`).
