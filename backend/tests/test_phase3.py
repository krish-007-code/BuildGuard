import asyncio

import httpx
import pytest

from app.core.database import Base, SessionLocal, engine
from app.main import app
from app.services.seed import seed_initial_data


@pytest.fixture(scope="module")
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture(scope="module")
async def client() -> httpx.AsyncClient:
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        seed_initial_data(db)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac


@pytest.mark.anyio
async def test_benchmark_fpfh_icp_and_injected_deviations(client: httpx.AsyncClient) -> None:
    login_r = await client.post(
        "/api/v1/auth/login",
        json={"email": "engineer@buildguard.local", "password": "EngineerPass123!"},
    )
    hdrs = {"Authorization": f"Bearer {login_r.json()['access_token']}"}

    proj_r = await client.post(
        "/api/v1/projects",
        headers=hdrs,
        json={"name": "Phase 3 Benchmark Test", "initial_floors": 0},
    )
    assert proj_r.status_code == 201
    pid = proj_r.json()["id"]

    try:
        # Load generated 5-floor IFC + noisy misaligned PLY
        bench_r = await client.post(f"/api/v1/alignment/demo-benchmark/{pid}", headers=hdrs)
        assert bench_r.status_code == 200, bench_r.text
        scan_id = bench_r.json()["scan_id"]
        bim_id = bench_r.json()["bim_model_id"]

        # Verify octree LOD0 points stream + octree manifest + binary octant chunk
        pts_r = await client.get(f"/api/v1/scans/{scan_id}/points?max_points=50000", headers=hdrs)
        assert pts_r.status_code == 200
        assert pts_r.json()["returned_points"] > 10000

        mf_r = await client.get(f"/api/v1/scans/{scan_id}/octree-manifest", headers=hdrs)
        assert mf_r.status_code == 200
        mf = mf_r.json()
        assert len(mf["chunks"]) > 0
        first_oct = mf["chunks"][0]["octant"]
        chunk_r = await client.get(f"/api/v1/scans/{scan_id}/octree-chunk/{first_oct}", headers=hdrs)
        assert chunk_r.status_code == 200
        assert int(chunk_r.headers["X-Point-Count"]) == mf["chunks"][0]["point_count"]
        assert len(chunk_r.content) == mf["chunks"][0]["point_count"] * 6 * 4

        # Run FPFH + RANSAC + Point-to-Plane ICP alignment
        run_r = await client.post(
            "/api/v1/alignment/run",
            headers=hdrs,
            json={"project_id": pid, "scan_id": scan_id, "bim_model_id": bim_id},
        )
        assert run_r.status_code == 202, run_r.text
        run_id = run_r.json()["id"]

        # Wait for background task completion (allow ample time on slower CI runners)
        run_data = run_r.json()
        for _ in range(120):
            poll = await client.get(f"/api/v1/alignment/{run_id}", headers=hdrs)
            assert poll.status_code == 200
            run_data = poll.json()
            if run_data["status"] in {"completed", "failed"}:
                break
            await asyncio.sleep(0.25)

        assert run_data["status"] == "completed", run_data.get("error_message")
        assert (run_data["fitness"] or 0.0) > 0.70
        assert (run_data["inlier_rmse_m"] or 1.0) < 0.08

        # Compute per-element deviations
        dev_r = await client.post(f"/api/v1/deviations/compute/{run_id}", headers=hdrs)
        assert dev_r.status_code == 200, dev_r.text
        devs = {d["element_name"]: d for d in dev_r.json()}

        # 1. Column shifted 55 mm -> detected within +-5 mm (50..60 mm) as critical
        col_ne = devs["L2 Column C-NE"]
        assert col_ne["status"] == "critical", col_ne
        assert col_ne["abs_offset_mm"] is not None
        assert 50.0 <= col_ne["abs_offset_mm"] <= 60.0, col_ne
        assert col_ne["scan_noise_mm"] is not None
        assert col_ne["alignment_run_id"] == run_id
        assert col_ne["scan_id"] == scan_id

        # 2. Beam lowered 24 mm -> detected within +-5 mm (19..29 mm) as minor
        beam_n = devs["L3 Beam B-North"]
        assert beam_n["status"] == "minor", beam_n
        assert beam_n["abs_offset_mm"] is not None
        assert 19.0 <= beam_n["abs_offset_mm"] <= 29.0, beam_n

        # 3. Sleeve omitted -> missing
        sleeve = devs["L1 MEP Sleeve S-1"]
        assert sleeve["status"] == "missing", sleeve

        # 4. Wall occluded -> uncertain
        wall_w = devs["L4 Wall W-West"]
        assert wall_w["status"] == "uncertain", wall_w

        # 5. Also verify manual 3-point Kabsch SVD alignment endpoint
        manual_r = await client.post(
            "/api/v1/alignment/manual",
            headers=hdrs,
            json={
                "project_id": pid,
                "scan_id": scan_id,
                "bim_model_id": bim_id,
                "bim_points": [[-5.0, 1.75, -4.0], [5.0, 1.75, -4.0], [0.0, 3.25, 4.0]],
                "scan_points": [[-4.9, 1.83, -3.9], [5.1, 1.83, -4.5], [0.59, 3.33, 3.77]],
                "refine_icp": True,
            },
        )
        assert manual_r.status_code == 201, manual_r.text
        assert manual_r.json()["status"] == "completed"
        assert (manual_r.json()["fitness"] or 0.0) > 0.70
    finally:
        await client.delete(f"/api/v1/projects/{pid}", headers=hdrs)
