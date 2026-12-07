# BuildGuard AI — Security Policy & Architecture Controls

## Supported Versions
Active development and security fixes are maintained on the `main` branch.

## Authentication & Role Isolation
- Password hashing uses **Argon2id** via `pwdlib[argon2]`.
- Bearer tokens use **HS256 JWT** (`sub`, `role`, `iat`, `exp`) stored in browser `sessionStorage` rather than long-lived cookies or query strings.
- Production mode (`APP_ENV=production`) fails fast on startup if `JWT_SECRET_KEY` is shorter than 32 characters or matches known defaults/placeholders.
- Default hardcoded dev accounts (`admin@buildguard.local`, `engineer@buildguard.local`, `viewer@buildguard.local`) are **never** seeded when `APP_ENV=production`. Initial admin accounts in production must be provisioned via `INITIAL_ADMIN_EMAIL` and `INITIAL_ADMIN_PASSWORD` (>= 12 chars).
- Hackathon demo access (`POST /api/v1/auth/demo-session`) mints a scoped non-admin `engineer` session and prevents demo users from modifying global system tolerances or deleting shared showcase demo projects.

## API & Input Defenses
- **Schema Strictness:** Pydantic v2 request models reject unexpected fields (`extra="forbid"`), bound text sizes, and enforce numeric ranges.
- **Upload Validation:** IFC models require a valid `ISO-10303-21;` STEP header; point clouds validate `.ply`, `.pcd`, `.las`, and `.laz` signatures; inspection images are verified with `Pillow` before disk persistence and streamed only through authenticated endpoints with strict path containment.
- **CORS & Security Headers:** Responses attach `X-Request-ID`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, and strict `Content-Security-Policy`.
- **Rate Limiting:** Tiered sliding-window limits protect auth, AI, upload, alignment, PDF generation, and Build AI endpoints, using optional `REDIS_URL` or bounded LRU memory (`4096` buckets) with trusted-proxy `X-Forwarded-For` resolution via `TRUSTED_PROXIES`.

## AI Prompt Injection & Privacy Boundaries
- System instructions and verified structural tolerances are serialized inside `<ground_truth_json>` blocks isolated from `<engineer_query>` user questions.
- Queries are normalized, stripped of control characters, and capped at 500 characters (`DiagnoseRequest`), with output size caps (`10s` timeout + deterministic zero-key fallback).

## Reporting a Vulnerability
Never commit credentials or `.env` files. Rotate any exposed token immediately and report security findings privately to the repository maintainers.
