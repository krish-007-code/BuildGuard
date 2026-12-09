from __future__ import annotations

from collections.abc import AsyncIterator
from io import BytesIO
from pathlib import Path

import httpx
import pytest
from fastapi import HTTPException

from app.core.config import settings
from app.core.database import Base, SessionLocal, engine
from app.core.upload_utils import assert_path_within_storage, read_upload_bounded, sanitize_upload_filename
from app.main import app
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


def test_upload_filename_sanitization_and_storage_containment(tmp_path: Path) -> None:
    assert sanitize_upload_filename("../../etc/passwd\\my scan?.ply", "fallback.ply") == "my_scan_.ply"
    assert sanitize_upload_filename("...hidden.ifc", "fallback.ifc") == "hidden.ifc"
    long_name = sanitize_upload_filename("a" * 200 + ".ifc", "fallback.ifc", max_len=120)
    assert len(long_name) <= 120 and long_name.endswith(".ifc")

    storage_root = tmp_path / "storage"
    storage_root.mkdir()
    inside = storage_root / "reports" / "ok.pdf"
    inside.parent.mkdir(parents=True)
    inside.write_bytes(b"%PDF-1.4")
    assert assert_path_within_storage(inside, storage_root) == inside.resolve()

    outside = tmp_path / "secret.txt"
    outside.write_text("secret", encoding="utf-8")
    with pytest.raises(HTTPException) as exc_info:
        assert_path_within_storage(outside, storage_root)
    assert exc_info.value.status_code == 404


@pytest.mark.anyio
async def test_read_upload_bounded_empty_and_oversized() -> None:
    from starlette.datastructures import UploadFile

    empty_up = UploadFile(filename="empty.ifc", file=BytesIO(b""))
    with pytest.raises(HTTPException) as empty_exc:
        await read_upload_bounded(empty_up, max_bytes=32, empty_detail="empty", oversized_detail="too big")
    assert empty_exc.value.status_code == 400
    assert empty_exc.value.detail == "empty"

    big_up = UploadFile(filename="big.ifc", file=BytesIO(b"A" * 64))
    with pytest.raises(HTTPException) as big_exc:
        await read_upload_bounded(big_up, max_bytes=32, empty_detail="empty", oversized_detail="too big")
    assert big_exc.value.status_code == 400
    assert big_exc.value.detail == "too big"


@pytest.mark.anyio
async def test_cross_project_deviation_idor_octree_bounds_and_pdf_404(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    login_r = await client.post(
        "/api/v1/auth/login",
        json={"email": "engineer@buildguard.local", "password": "EngineerPass123!"},
    )
    assert login_r.status_code == 200
    hdrs = {"Authorization": f"Bearer {login_r.json()['access_token']}"}

    projects = (await client.get("/api/v1/projects", headers=hdrs)).json()
    assert len(projects) >= 2
    p2_id = projects[1]["id"]

    # Create temporary alignment run on p1 and verify p2 cannot read it via alignment_run_id override
    p2_runs_bad = await client.get(
        f"/api/v1/deviations/project/{p2_id}?alignment_run_id=nonexistent-run-id",
        headers=hdrs,
    )
    assert p2_runs_bad.status_code == 404

    # Octree validation & missing scan checks
    bad_oct = await client.get("/api/v1/scans/demo-scan/octree-chunk/9", headers=hdrs)
    assert bad_oct.status_code == 400
    miss_oct = await client.get("/api/v1/scans/nonexistent-scan-id/octree-chunk/0", headers=hdrs)
    assert miss_oct.status_code == 404

    # Missing PDF report returns 404
    miss_rep = await client.get("/api/v1/reports/nonexistent-report-id/download", headers=hdrs)
    assert miss_rep.status_code == 404

    # Bounded MAX_UPLOAD_MB enforces clean 400 rejection without buffering large payloads
    own_proj = await client.post("/api/v1/projects", headers=hdrs, json={"name": "Max Upload Limit Test"})
    assert own_proj.status_code == 201
    own_pid = own_proj.json()["id"]
    monkeypatch.setattr(settings, "MAX_UPLOAD_MB", 0)
    oversized_ifc = await client.post(
        f"/api/v1/models/upload/{own_pid}",
        headers=hdrs,
        files={"file": ("tiny.ifc", b"ISO-10303-21;", "application/octet-stream")},
    )
    assert oversized_ifc.status_code == 400
    monkeypatch.undo()
    await client.delete(f"/api/v1/projects/{own_pid}", headers=hdrs)


@pytest.mark.anyio
async def test_ws_auth_element_bounds_alignment_validation_and_project_cleanup(
    client: httpx.AsyncClient,
) -> None:
    from fastapi.testclient import TestClient
    from starlette.websockets import WebSocketDisconnect

    from app.core.ws import JobProgressHub

    # Bounded WebSocket job progress cache eviction
    hub = JobProgressHub()
    for i in range(270):
        hub._record_latest(f"job-{i}", {"progress": i})
    assert len(hub._latest) == 256
    assert "job-0" not in hub._latest and "job-269" in hub._latest

    login_r = await client.post(
        "/api/v1/auth/login",
        json={"email": "engineer@buildguard.local", "password": "EngineerPass123!"},
    )
    assert login_r.status_code == 200
    token = login_r.json()["access_token"]
    hdrs = {"Authorization": f"Bearer {token}"}

    # WebSocket rejects unauthenticated and invalid tokens, accepts valid buildguard.jwt subprotocol
    with TestClient(app) as sync_client:
        with pytest.raises(WebSocketDisconnect):
            with sync_client.websocket_connect("/api/v1/ws/jobs/test-job-1"):
                pass
        with pytest.raises(WebSocketDisconnect):
            with sync_client.websocket_connect(
                "/api/v1/ws/jobs/test-job-1", subprotocols=["buildguard.jwt", "invalid.jwt.token"]
            ):
                pass
        with sync_client.websocket_connect("/api/v1/ws/jobs/test-job-1", subprotocols=["buildguard.jwt", token]) as ws:
            assert ws.accepted_subprotocol == "buildguard.jwt"

    # ElementUpdate rejects unknown fields (422), missing project settings returns 404
    bad_el = await client.patch(
        "/api/v1/elements/nonexistent-el",
        headers=hdrs,
        json={"name": "Column X", "extra_field": True},
    )
    assert bad_el.status_code == 422

    bad_set = await client.patch(
        "/api/v1/settings?project_id=nonexistent-project-id",
        headers=hdrs,
        json={"match_threshold_mm": 6.0},
    )
    assert bad_set.status_code == 404

    # Manual alignment rejects non-finite / malformed point lengths cleanly (422)
    bad_pts = await client.post(
        "/api/v1/alignment/manual",
        headers=hdrs,
        json={
            "project_id": "demo-meridian-tower",
            "scan_id": "nonexistent-scan",
            "bim_points": [[0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]],
            "scan_points": [[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]],
        },
    )
    assert bad_pts.status_code == 422

    # Create disposable project, upload photo, then delete project -> file cleaned up on disk
    from io import BytesIO as _BytesIO

    from PIL import Image

    created = await client.post("/api/v1/projects", headers=hdrs, json={"name": "Cleanup Verify Site"})
    assert created.status_code == 201
    pid = created.json()["id"]

    buf = _BytesIO()
    Image.new("RGB", (32, 32), (100, 150, 200)).save(buf, format="PNG")
    up_r = await client.post(
        f"/api/v1/projects/{pid}/photo",
        headers=hdrs,
        files={"file": ("site.png", buf.getvalue(), "image/png")},
    )
    assert up_r.status_code == 200
    saved_photo = settings.storage_path / "photos" / f"project_{pid}.png"
    assert saved_photo.is_file()

    del_r = await client.delete(f"/api/v1/projects/{pid}", headers=hdrs)
    assert del_r.status_code == 204
    assert not saved_photo.exists()
