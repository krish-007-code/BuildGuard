from __future__ import annotations

import json
import uuid
from collections.abc import AsyncIterator
from io import BytesIO

import httpx
import pytest
from fastapi import Request
from PIL import Image

from app.core.database import Base, SessionLocal, engine
from app.core.security_middleware import _resolve_client_ip
from app.main import app
from app.models.entities import Element, Setting
from app.services.alignment_service import compute_element_deviations
from app.services.seed import seed_initial_data


@pytest.fixture(scope="module")
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture(scope="module")
async def client() -> AsyncIterator[httpx.AsyncClient]:
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        seed_initial_data(db)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac


def test_trusted_proxies_cidr_and_alignment_empty_guards(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("app.core.security_middleware.settings.TRUSTED_PROXIES", "10.0.0.0/8, 192.168.1.10")
    scope = {
        "type": "http",
        "method": "GET",
        "path": "/api/v1/projects",
        "headers": [(b"x-forwarded-for", b"203.0.113.9, 10.0.0.5")],
        "client": ("10.0.0.5", 12345),
    }
    assert _resolve_client_ip(Request(scope)) == "203.0.113.9"

    bad_scope = {
        "type": "http",
        "method": "GET",
        "path": "/api/v1/projects",
        "headers": [(b"x-forwarded-for", b"203.0.113.9")],
        "client": ("198.51.100.1", 12345),
    }
    assert _resolve_client_ip(Request(bad_scope)) == "198.51.100.1"

    import numpy as np

    identity = [[1.0, 0.0, 0.0, 0.0], [0.0, 1.0, 0.0, 0.0], [0.0, 0.0, 1.0, 0.0], [0.0, 0.0, 0.0, 1.0]]
    setting = Setting(match_threshold_mm=5.0, minor_threshold_mm=25.0, min_coverage_ratio=0.25, max_noise_mm=18.0)
    assert compute_element_deviations(np.empty((0, 3)), identity, [], setting) == []

    el = Element(
        id="el-empty-scan",
        project_id="p",
        ifc_type="IfcColumn",
        category="Columns",
        name="C-Empty",
        planned_x=0.0,
        planned_y=1.5,
        planned_z=0.0,
        dim_x=0.4,
        dim_y=3.0,
        dim_z=0.4,
    )
    outcomes = compute_element_deviations(np.empty((0, 3), dtype=np.float32), identity, [el], setting)
    assert len(outcomes) == 1
    assert outcomes[0].status == "uncertain"
    assert outcomes[0].point_count_near == 0


@pytest.mark.anyio
async def test_scans_upload_transform_and_validation(client: httpx.AsyncClient) -> None:
    login_r = await client.post(
        "/api/v1/auth/login",
        json={"email": "engineer@buildguard.local", "password": "EngineerPass123!"},
    )
    assert login_r.status_code == 200
    hdrs = {"Authorization": f"Bearer {login_r.json()['access_token']}"}

    proj_r = await client.post("/api/v1/projects", headers=hdrs, json={"name": "Scan Upload Coverage Site"})
    assert proj_r.status_code == 201
    pid = proj_r.json()["id"]

    try:
        # Missing project returns 404
        miss_proj = await client.post(
            "/api/v1/scans/upload/nonexistent-pid",
            headers=hdrs,
            files={"file": ("scan.ply", b"ply\n", "application/octet-stream")},
        )
        assert miss_proj.status_code == 404

        # Unsupported extension returns 400
        bad_ext = await client.post(
            f"/api/v1/scans/upload/{pid}",
            headers=hdrs,
            files={"file": ("scan.txt", b"hello", "text/plain")},
        )
        assert bad_ext.status_code == 400

        # Invalid magic headers return 400
        bad_ply = await client.post(
            f"/api/v1/scans/upload/{pid}",
            headers=hdrs,
            files={"file": ("bad.ply", b"NOT_PLY_DATA", "application/octet-stream")},
        )
        assert bad_ply.status_code == 400

        bad_las = await client.post(
            f"/api/v1/scans/upload/{pid}",
            headers=hdrs,
            files={"file": ("bad.las", b"NOT_LAS_DATA", "application/octet-stream")},
        )
        assert bad_las.status_code == 400

        # Valid ASCII PLY upload + octree + transform query
        pts_lines = [f"{(i % 5) * 0.25:.3f} {(i // 5) * 0.25:.3f} {(i % 3) * 0.2:.3f}" for i in range(40)]
        ply_body = (
            "ply\n"
            "format ascii 1.0\n"
            f"element vertex {len(pts_lines)}\n"
            "property float x\n"
            "property float y\n"
            "property float z\n"
            "end_header\n" + "\n".join(pts_lines) + "\n"
        ).encode("utf-8")

        up_r = await client.post(
            f"/api/v1/scans/upload/{pid}",
            headers=hdrs,
            files={"file": ("valid_site.ply", ply_body, "application/octet-stream")},
        )
        assert up_r.status_code == 201, up_r.text
        scan = up_r.json()
        scan_id = scan["id"]
        assert scan["point_count"] == 40

        list_r = await client.get(f"/api/v1/scans/project/{pid}", headers=hdrs)
        assert list_r.status_code == 200
        assert any(s["id"] == scan_id for s in list_r.json())

        t_mat = json.dumps([[1, 0, 0, 1.0], [0, 1, 0, 0.0], [0, 0, 1, 0.0], [0, 0, 0, 1]])
        pts_r = await client.get(f"/api/v1/scans/{scan_id}/points?transform={t_mat}", headers=hdrs)
        assert pts_r.status_code == 200
        assert pts_r.json()["returned_points"] == 40

        mf_r = await client.get(f"/api/v1/scans/{scan_id}/octree-manifest", headers=hdrs)
        assert mf_r.status_code == 200
        first_oct = mf_r.json()["chunks"][0]["octant"]
        chunk_r = await client.get(f"/api/v1/scans/{scan_id}/octree-chunk/{first_oct}?transform={t_mat}", headers=hdrs)
        assert chunk_r.status_code == 200
        assert int(chunk_r.headers["X-Point-Count"]) > 0

        assert (await client.get("/api/v1/scans/missing-scan/points", headers=hdrs)).status_code == 404
        assert (await client.get("/api/v1/scans/missing-scan/octree-manifest", headers=hdrs)).status_code == 404
    finally:
        await client.delete(f"/api/v1/projects/{pid}", headers=hdrs)


@pytest.mark.anyio
async def test_settings_reviews_auth_register_and_middleware_bounds(client: httpx.AsyncClient) -> None:
    admin_login = await client.post(
        "/api/v1/auth/login",
        json={"email": "admin@buildguard.local", "password": "AdminPass123!"},
    )
    assert admin_login.status_code == 200
    admin_hdrs = {"Authorization": f"Bearer {admin_login.json()['access_token']}"}

    # Global settings read + update (restore default afterward)
    glob_get = await client.get("/api/v1/settings", headers=admin_hdrs)
    assert glob_get.status_code == 200
    orig_match = glob_get.json()["match_threshold_mm"]
    upd_glob = await client.patch("/api/v1/settings", headers=admin_hdrs, json={"match_threshold_mm": 6.0})
    assert upd_glob.status_code == 200
    assert upd_glob.json()["match_threshold_mm"] == 6.0
    await client.patch("/api/v1/settings", headers=admin_hdrs, json={"match_threshold_mm": orig_match})

    # Project-scoped settings read + missing project 404
    assert (await client.get("/api/v1/settings?project_id=nonexistent-pid", headers=admin_hdrs)).status_code == 404
    proj_set = await client.get("/api/v1/settings?project_id=demo-meridian-tower", headers=admin_hdrs)
    assert proj_set.status_code == 200

    # Admin user registration + duplicate conflict 409
    uniq_email = f"qa_{uuid.uuid4().hex[:8]}@buildguard.local"
    reg_r = await client.post(
        "/api/v1/auth/register",
        headers=admin_hdrs,
        json={"email": uniq_email, "full_name": "QA Inspector", "password": "InspectorPass123!", "role": "viewer"},
    )
    assert reg_r.status_code == 201
    dup_r = await client.post(
        "/api/v1/auth/register",
        headers=admin_hdrs,
        json={"email": uniq_email, "full_name": "QA Inspector", "password": "InspectorPass123!", "role": "viewer"},
    )
    assert dup_r.status_code == 409

    # Reviews list + missing project/element 404 + audit filter
    rev_list = await client.get("/api/v1/reviews/project/demo-meridian-tower", headers=admin_hdrs)
    assert rev_list.status_code == 200
    bad_rev = await client.post(
        "/api/v1/reviews",
        headers=admin_hdrs,
        json={"project_id": "demo-meridian-tower", "element_id": "missing-el", "status": "Pending", "comment": "x"},
    )
    assert bad_rev.status_code == 404

    audit_filtered = await client.get(
        "/api/v1/reviews/audit/demo-meridian-tower?entity_id=demo-meridian-tower", headers=admin_hdrs
    )
    assert audit_filtered.status_code == 200

    # Photo upload rejects element_id belonging to another project / nonexistent element
    buf = BytesIO()
    Image.new("RGB", (32, 32), (80, 90, 100)).save(buf, format="PNG")
    bad_el_photo = await client.post(
        "/api/v1/photos/upload/demo-meridian-tower",
        headers=admin_hdrs,
        data={"title": "Test", "location_label": "L1", "element_id": "nonexistent-el-id"},
        files={"file": ("p.png", buf.getvalue(), "image/png")},
    )
    assert bad_el_photo.status_code == 404

    # Middleware Content-Length guard (invalid -> 400, >10MB -> 413) & /api/missing -> 404
    bad_cl = await client.post("/api/v1/ai/diagnose", headers={**admin_hdrs, "Content-Length": "not-an-int"})
    assert bad_cl.status_code == 400
    big_cl = await client.post("/api/v1/ai/diagnose", headers={**admin_hdrs, "Content-Length": str(11 * 1024 * 1024)})
    assert big_cl.status_code == 413
    assert (await client.get("/api/nonexistent-endpoint", headers=admin_hdrs)).status_code == 404


@pytest.mark.anyio
async def test_alignment_get_polling_not_throttled_by_compute_bucket(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    login_r = await client.post(
        "/api/v1/auth/login",
        json={"email": "engineer@buildguard.local", "password": "EngineerPass123!"},
    )
    assert login_r.status_code == 200
    hdrs = {"Authorization": f"Bearer {login_r.json()['access_token']}"}
    # Even with tight RATE_LIMIT_PER_MIN, GET /alignment/project/... uses higher polling budget
    monkeypatch.setattr("app.core.security_middleware.settings.RATE_LIMIT_PER_MIN", 30)
    for _ in range(50):
        res = await client.get("/api/v1/alignment/project/demo-meridian-tower", headers=hdrs)
        assert res.status_code == 200
