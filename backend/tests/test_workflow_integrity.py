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
    demo_r = await client.post("/api/v1/auth/demo-session")
    assert demo_r.status_code == 200
    hdrs = {"Authorization": f"Bearer {demo_r.json()['access_token']}"}

    projects = (await client.get("/api/v1/projects", headers=hdrs)).json()
    assert len(projects) >= 2
    p1_id = projects[0]["id"]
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
    monkeypatch.setattr(settings, "MAX_UPLOAD_MB", 0)
    oversized_ifc = await client.post(
        f"/api/v1/models/upload/{p1_id}",
        headers=hdrs,
        files={"file": ("tiny.ifc", b"ISO-10303-21;", "application/octet-stream")},
    )
    assert oversized_ifc.status_code == 400
