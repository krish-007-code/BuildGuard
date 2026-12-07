# BuildGuard AI — Verified Test & Check Results

Every command below was executed locally against the final codebase edits and observed exiting cleanly with code `0`.

## Backend Verification (`backend/`)
| Check Command | Scope | Result |
| :--- | :--- | :--- |
| `alembic check` | ORM models vs Alembic schema migrations | **Passed** (`No new upgrade operations detected.`) |
| `ruff format --check app tests` | Python formatting consistency | **Passed** (`50 files already formatted`) |
| `ruff check app tests` | Lint & static safety rules | **Passed** (`All checks passed!`) |
| `mypy app` | Strict Python type checking | **Passed** (`Success: no issues found in 43 source files`) |
| `pytest -q --cov=app --cov-fail-under=80` | Unit, geometry/IFC4, AI fallback, security & PDF suites | **17 passed in 10.04s**, **83.46% total coverage** (`3392` stmts, `561` miss) |
| `pip-audit -r requirements.txt` | Python package CVE audit | **Passed** (`No known vulnerabilities found`) |

## Frontend & Real-Browser Verification (`frontend/`)
| Check Command | Scope | Result |
| :--- | :--- | :--- |
| `npx tsc --noEmit` | Strict TypeScript type checking | **Passed** (`0` errors) |
| `npx eslint src` | React 19 & hooks ESLint checks | **Passed** (`0` errors) |
| `npx vitest run --coverage` | Domain geometry (8 shapes), AI Inspector, accessibility tests | **3 files, 9 passed in 3.81s** (`buildDraftUtils.ts` 100%, `sunMath.ts` 100%, `buildingMeasurements.ts` 98.18%, `materialCostEstimator.ts` 90.35% lines) |
| `npm run build` | Production TypeScript + Vite 8 Rolldown build | **Passed** (`2351 modules transformed`, built in `969ms`) |
| `npm audit --audit-level=high` | Node dependency CVE audit | **Passed** (`0` high/critical CVEs) |
| `npx playwright test e2e/a11y-axe.spec.ts` | Chromium `@axe-core/playwright` WCAG 2.1 AA + contrast scan (Light & Dark across all 8 views/drawer) | **1 passed in 31.6s** (`0` violations in [axe-audit.json](file:///C:/Users/CHEBOLE%20YAMINI/.gemini/antigravity/scratch/buildguard-workstation/docs/axe-audit.json)) |
| `npx playwright test e2e/button-audit.spec.ts` | Desktop (`1440x900`), Tablet (`768x1024`), Mobile (`390x844`) controls & PDF/IFC/DefectVision actions | **1 passed in 23.0s** (`510` controls checked, `0` console errors, `0` failed requests `>=400`) |
| `node frontend/e2e/e2e-audit.mjs` | Full user journey + authenticated image Blob loading + responsive overflow | **Passed** (`CONSOLE_ERRORS: 0`, `PAGE_ERRORS: 0`, `DARK_BODY_CONTRAST_AA: true`) |
