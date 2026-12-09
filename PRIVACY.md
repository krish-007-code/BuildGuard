# BuildGuard AI — Privacy Notice & Third-Party Data Handling

## 1. Uploaded Construction Photos & Sensor Data
- **Metadata Stripping:** All uploaded construction site photos (`.png`, `.jpg`, `.jpeg`, `.webp`) automatically have EXIF, GPS location tags, IPTC, and camera serial metadata stripped on the backend via Pillow before storage or external inspection.
- **Persistent Access Control:** Uploaded IFC models, LiDAR point clouds (`.ply`, `.pcd`, `.las`, `.laz`, `.xyz`), inspection photos, and generated audit PDFs are stored strictly inside user-scoped projects (`StorageBackend` / private S3 bucket in production) and served only to authenticated project owners or explicitly invited collaborators.

## 2. Optional Third-Party AI Processing (Google Gemini Vision / AI Inspector)
- **Explicit Consent Gate:** Sending uploaded photos or structured telemetry to Google Gemini requires explicit user opt-in consent (`external_ai_consent`). When disabled, BuildGuard AI runs 100% locally on the server using deterministic OpenCV photogrammetry and rule-based structural tolerance evaluation.
- **No Unconsented Training or Key Exposure:** `GEMINI_API_KEY` stays strictly on the backend API server and is never shipped to client bundles.

## 3. Data Rights (Export & Deletion)
- Users may export their complete account profile, projects, reviews, defect boxes, reports, and audit logs via `GET /api/v1/auth/me/export`.
- Users may delete their account and owned non-sample projects at any time via `DELETE /api/v1/auth/me`.

## 4. Engineering Screening Disclaimer
- Cost outputs are **Conceptual estimate (screening only), approx +/-30%**.
- Defect highlights represent **candidate areas for human review** only.
- **Not a substitute for a licensed structural/civil engineer's survey.**
