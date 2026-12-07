from io import BytesIO

import httpx
import pytest
from PIL import Image, ImageDraw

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
async def test_phase4_and_5_workflows(client: httpx.AsyncClient) -> None:
    login_r = await client.post(
        "/api/v1/auth/login",
        json={"email": "engineer@buildguard.local", "password": "EngineerPass123!"},
    )
    hdrs = {"Authorization": f"Bearer {login_r.json()['access_token']}"}

    proj_r = await client.post(
        "/api/v1/projects",
        headers=hdrs,
        json={"name": "Phase 4-5 Workflow Test", "initial_floors": 0},
    )
    assert proj_r.status_code == 201
    pid = proj_r.json()["id"]

    try:
        # 1. Build AI: save floor-by-floor design with rough estimates & promote to real IFC
        design_r = await client.post(
            "/api/v1/build-designs",
            headers=hdrs,
            json={
                "project_id": pid,
                "name": "BuildAI Tower 2F",
                "footprint_shape": "rectangle",
                "foundation_type": "raft",
                "structural_system": "rcc",
                "plot_width": 12.0,
                "plot_depth": 10.0,
                "floors_json": [
                    {
                        "floorNumber": 1,
                        "label": "Ground Level 1",
                        "height": 3.5,
                        "scale": 1.0,
                        "elements": [
                            {"name": "L1 Col NW", "type": "Columns", "x": -0.8, "z": -0.8},
                            {"name": "L1 Beam N", "type": "Beams", "x": 0.0, "z": -0.8},
                        ],
                    },
                    {
                        "floorNumber": 2,
                        "label": "Level 2",
                        "height": 3.5,
                        "scale": 1.0,
                        "elements": [{"name": "L2 Col NE", "type": "Columns", "x": 0.8, "z": -0.8}],
                    },
                ],
            },
        )
        assert design_r.status_code == 201, design_r.text
        design = design_r.json()
        assert design["rough_concrete_m3"] > 0
        assert design["estimate_label"] == "Rough estimate"

        prom_r = await client.post(f"/api/v1/build-designs/{design['id']}/promote", headers=hdrs)
        assert prom_r.status_code == 200, prom_r.text
        assert prom_r.json()["level_count"] == 2
        assert prom_r.json()["element_count"] >= 5

        els_r = await client.get(f"/api/v1/projects/{pid}/elements", headers=hdrs)
        assert els_r.status_code == 200
        first_el = els_r.json()[0]

        # 2. Review workflow + Audit log
        rev_r = await client.post(
            "/api/v1/reviews",
            headers=hdrs,
            json={
                "project_id": pid,
                "element_id": first_el["id"],
                "status": "Flagged",
                "comment": "Verify formwork alignment before pour.",
            },
        )
        assert rev_r.status_code == 201, rev_r.text
        assert rev_r.json()["status"] == "Flagged"

        audit_r = await client.get(f"/api/v1/reviews/audit/{pid}", headers=hdrs)
        assert audit_r.status_code == 200
        assert any(a["action"] == "review.submit" for a in audit_r.json())

        # 3. DB-backed Dashboard summary
        dash_r = await client.get(f"/api/v1/projects/{pid}/dashboard", headers=hdrs)
        assert dash_r.status_code == 200
        dash = dash_r.json()
        assert len(dash["level_progress"]) == 2
        assert len(dash["recent_reviews"]) >= 1

        # 4. DefectVision photo upload + manual defect boxes scoped to photo_id + experimental OpenCV
        img = Image.new("RGB", (320, 240), color=(180, 180, 180))
        draw = ImageDraw.Draw(img)
        draw.line([(40, 40), (260, 190)], fill=(20, 20, 20), width=4)
        img_buf = BytesIO()
        img.save(img_buf, format="PNG")

        photo_r = await client.post(
            f"/api/v1/photos/upload/{pid}",
            headers=hdrs,
            data={"title": "Shear Wall Photo", "location_label": "L1 SW-A"},
            files={"file": ("wall.png", img_buf.getvalue(), "image/png")},
        )
        assert photo_r.status_code == 201, photo_r.text
        photo_id = photo_r.json()["id"]

        def_r = await client.post(
            "/api/v1/defects",
            headers=hdrs,
            json={
                "project_id": pid,
                "photo_id": photo_id,
                "title": "Diagonal Crack",
                "defect_type": "Structural Crack",
                "severity": "critical",
                "bbox_x_pct": 12.0,
                "bbox_y_pct": 16.0,
                "bbox_w_pct": 65.0,
                "bbox_h_pct": 60.0,
                "metric_label": "0.4 mm",
                "source": "manual",
            },
        )
        assert def_r.status_code == 201
        assert def_r.json()["photo_id"] == photo_id

        cv_r = await client.post(f"/api/v1/defects/suggest-cracks/{photo_id}", headers=hdrs)
        assert cv_r.status_code == 200
        assert "Experimental" in cv_r.json()["experimental_warning"]

        # 5. AI Inspector (rule-based grounded mode when GEMINI_API_KEY unset)
        ai_r = await client.post(
            "/api/v1/ai/diagnose",
            headers=hdrs,
            json={"project_id": pid, "element_id": first_el["id"]},
        )
        assert ai_r.status_code == 200
        assert ai_r.json()["mode"] in {"rule_based", "gemini"}

        # 6. Multi-page ReportLab PDF report with snapshot
        snap_buf = BytesIO()
        Image.new("RGB", (320, 180), color=(15, 23, 42)).save(snap_buf, format="PNG")
        import base64

        b64_snap = "data:image/png;base64," + base64.b64encode(snap_buf.getvalue()).decode("ascii")
        rep_r = await client.post(
            f"/api/v1/reports/generate/{pid}",
            headers=hdrs,
            json={"title": "Phase 4 Audit PDF", "snapshots_b64": [b64_snap]},
        )
        assert rep_r.status_code == 201, rep_r.text
        rep_id = rep_r.json()["id"]

        dl_r = await client.get(f"/api/v1/reports/{rep_id}/download", headers=hdrs)
        assert dl_r.status_code == 200
        assert dl_r.content.startswith(b"%PDF")

        # 7. Shape-accurate IFC + synthetic LiDAR footprints (U-Shape open courtyard check)
        u_r = await client.post(
            "/api/v1/build-designs",
            headers=hdrs,
            json={
                "project_id": pid,
                "name": "U-Courtyard Check",
                "footprint_shape": "u-shape",
                "foundation_type": "raft",
                "structural_system": "rcc",
                "plot_width": 16.0,
                "plot_depth": 12.0,
                "floors_json": [
                    {
                        "floorNumber": 1,
                        "label": "Level 1",
                        "height": 3.5,
                        "scale": 1.0,
                        "elements": [{"name": "L1 Col NW", "type": "Columns", "x": -0.8, "z": -0.8}],
                    }
                ],
            },
        )
        assert u_r.status_code == 201
        assert u_r.json()["gross_floor_area_m2"] < 16.0 * 12.0  # shape fill factor < rectangle
        u_prom = await client.post(f"/api/v1/build-designs/{u_r.json()['id']}/promote", headers=hdrs)
        assert u_prom.status_code == 200
        assert u_prom.json()["scan_id"] is not None
        u_els_r = await client.get(f"/api/v1/projects/{pid}/elements", headers=hdrs)
        assert u_els_r.status_code == 200
        assert any(el.get("properties_json", {}).get("shape") == "u-shape" for el in u_els_r.json())
    finally:
        await client.delete(f"/api/v1/projects/{pid}", headers=hdrs)
