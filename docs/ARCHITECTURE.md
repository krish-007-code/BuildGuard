# BuildGuard AI — System Architecture & Decisions

## High-Level Component Architecture
```
[Browser: React 19 + TypeScript + Three.js 0.184 + Tailwind v4]
   |-- Zustand Store + TanStack Query (AbortSignal / blob cleanup)
   |-- SharedCanvasHost (BVH raycasting, hybrid InstancedMesh + shape geometry, LRU cache <=128)
   |-- buildDraftUtils + geometryBuilders (8 distinct architectural shapes)
   v HTTPS (/api/* Vercel proxy or direct) + WebSocket (/api/v1/ws)
[FastAPI 0.165 + Uvicorn + Pydantic v2 + SQLAlchemy 2.1 + Alembic]
   |-- SecurityHeadersMiddleware + RateLimitMiddleware (Trusted Proxies + Optional Redis)
   |-- Threaded CPU Offloading (IfcOpenShell IFC4, Open3D/Laspy Octrees, ReportLab PDF, OpenCV)
   |-- AI Inspector (Deterministic decision engine + optional Gemini with 10s timeout & 64-entry TTL cache)
   v SQL
[PostgreSQL (prod) / SQLite WAL (local)]
```

## Architecture Decision Records (ADRs)

### ADR-001: Hybrid 3D Instancing + Shape-Fidelity Geometry
- **Context:** Full-scene `BoxGeometry(1,1,1)` instancing at >= 150 elements flattened concave slabs and curtain walls into rectangular boxes.
- **Decision:** Keep uniform structural bars (`Columns`, `Beams`, `Rebar`, `MEP Sleeves`, `Walls`, `Doors`) batched in `InstancedMesh` above 150 elements while rendering `Slabs`, `Windows` (perimeter curtain shells), `Stairs`, and `Furniture` through `getElementGeometry()` with an LRU cache (`MAX_GEO_CACHE = 128`) and full GPU disposal on unmount.

### ADR-002: Single Parametric Shape Truth Across Frontend, IFC4, and Synthetic LiDAR
- **Context:** Concave buildings (`u-shape`, `l-shape`, `t-shape`, `h-shape`, `y-wing`) previously suffered from courtyard-crossing beams and rectangular synthetic point clouds.
- **Decision:** Align frontend `buildPolygonPts()` / `computeShapeBeamSpecs()` and backend `shape_polygon_2d()` / `_sample_shape_slab_points()` on identical 3D XZ coordinates, generating true polyline/circle extrusions in IfcOpenShell and polygon-filtered LiDAR surfaces.

### ADR-003: Zero Hardcoded Credentials in Production + Scoped Demo Session
- **Context:** Embedding demo passwords in frontend bundles or seeding default `admin` users in production introduces credential exposure risks.
- **Decision:** Disable default admin seeding when `APP_ENV=production`, support `INITIAL_ADMIN_EMAIL`/`INITIAL_ADMIN_PASSWORD` env provisioning, and use `POST /api/v1/auth/demo-session` for 1-click non-admin hackathon workspace access.
