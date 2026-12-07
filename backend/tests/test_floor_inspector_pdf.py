import base64
import re
import zlib

import httpx
import pytest

from app.core.database import Base, SessionLocal, engine
from app.main import app
from app.services.seed import seed_initial_data


def _extract_pdf_text(pdf_bytes: bytes) -> str:
    """Decode ReportLab ASCII85/FlateDecode streams and extract literal text strings."""
    chunks: list[str] = []
    for m in re.finditer(rb"stream[\r\n]+(.*?)[\r\n]*endstream", pdf_bytes, flags=re.S):
        raw = m.group(1).strip()
        if raw.endswith(b"~>") and not raw.startswith(b"<~"):
            raw = base64.a85decode(b"<~" + raw, adobe=True)
        elif raw.endswith(b"~>") and raw.startswith(b"<~"):
            raw = base64.a85decode(raw, adobe=True)
        try:
            dec = zlib.decompress(raw)
        except Exception:
            dec = raw
        chunks.append(dec.decode("latin1", errors="ignore"))
    joined = "\n".join(chunks)
    literals = re.findall(r"\(([^()\\]*(?:\\.[^()\\]*)*)\)", joined)
    return "".join(literals)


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
async def test_ai_inspect_floors_furniture_and_pdf_report(client: httpx.AsyncClient) -> None:
    login_r = await client.post(
        "/api/v1/auth/login",
        json={"email": "engineer@buildguard.local", "password": "EngineerPass123!"},
    )
    assert login_r.status_code == 200
    hdrs = {"Authorization": f"Bearer {login_r.json()['access_token']}"}

    proj_r = await client.post(
        "/api/v1/projects",
        headers=hdrs,
        json={"name": "Three Floor Furniture Tower", "initial_floors": 0},
    )
    assert proj_r.status_code == 201
    pid = proj_r.json()["id"]

    try:
        # Construct 3 floors (L1, L2, L3) including Furniture and Glass/Structural items
        design_r = await client.post(
            "/api/v1/build-designs",
            headers=hdrs,
            json={
                "project_id": pid,
                "name": "Apex Three-Floor Pavilion",
                "footprint_shape": "rectangle",
                "foundation_type": "raft",
                "structural_system": "rcc",
                "plot_width": 14.0,
                "plot_depth": 12.0,
                "floors_json": [
                    {
                        "floorNumber": 1,
                        "label": "Floor 1 (Ground)",
                        "height": 3.5,
                        "scale": 1.0,
                        "elements": [
                            {"name": "L1 Pillar NW", "type": "Columns", "x": -0.8, "z": -0.8},
                            {"name": "L1 Workstation #1", "type": "Furniture", "x": 0.0, "z": 0.0},
                            {"name": "L1 All-Sides Glass", "type": "Windows", "x": 0.0, "z": 0.0, "curtain_wall": True},
                        ],
                    },
                    {
                        "floorNumber": 2,
                        "label": "Floor 2",
                        "height": 3.5,
                        "scale": 1.0,
                        "elements": [
                            {"name": "L2 Pillar NE", "type": "Columns", "x": 0.8, "z": -0.8},
                            {"name": "L2 Conference Table", "type": "Furniture", "x": 0.2, "z": 0.2},
                        ],
                    },
                    {
                        "floorNumber": 3,
                        "label": "Floor 3",
                        "height": 3.5,
                        "scale": 1.0,
                        "elements": [
                            {"name": "L3 Pillar SW", "type": "Columns", "x": -0.8, "z": 0.8},
                            {"name": "L3 Executive Desk", "type": "Furniture", "x": 0.1, "z": -0.2},
                        ],
                    },
                ],
            },
        )
        assert design_r.status_code == 201, design_r.text
        design_id = design_r.json()["id"]

        prom_r = await client.post(f"/api/v1/build-designs/{design_id}/promote", headers=hdrs)
        assert prom_r.status_code == 200, prom_r.text
        assert prom_r.json()["level_count"] == 3

        # Run AI Inspect across the whole selected building
        ai_r = await client.post(
            "/api/v1/ai/diagnose",
            headers=hdrs,
            json={"project_id": pid, "run_floor_audit": True},
        )
        assert ai_r.status_code == 200, ai_r.text
        ai_data = ai_r.json()
        assert ai_data["decision"] in ("Verified", "Flagged", "Pending")
        assert len(ai_data["floor_reports"]) == 3
        assert [fl["floor_code"] for fl in ai_data["floor_reports"]] == ["L1", "L2", "L3"]
        assert ai_data["building_details"]["furniture_count"] == 3
        assert ai_data["persisted_reviews"] > 0

        # Ensure every floor reports items & Verified/Flagged/Pending verdicts
        statuses_seen = set()
        for fl in ai_data["floor_reports"]:
            assert fl["furniture_count"] == 1
            for item in fl["items"]:
                assert item["status"] in ("Verified", "Flagged", "Pending")
                statuses_seen.add(item["status"])
        assert "Verified" in statuses_seen
        assert "Pending" in statuses_seen

        # Generate & download PDF report and verify per-floor content inside PDF bytes
        rep_r = await client.post(
            f"/api/v1/reports/generate/{pid}",
            headers=hdrs,
            json={"title": "Apex Floor Audit", "snapshots_b64": []},
        )
        assert rep_r.status_code == 201, rep_r.text
        rep_data = rep_r.json()
        assert len(rep_data["summary_json"]["floors"]) == 3

        dl_r = await client.get(f"/api/v1/reports/{rep_data['id']}/download", headers=hdrs)
        assert dl_r.status_code == 200
        assert dl_r.content.startswith(b"%PDF")

        pdf_text = _extract_pdf_text(dl_r.content)
        for expected in [
            "Apex Three-Floor Pavilion",
            "L1",
            "L2",
            "L3",
            "L1 Workstation #1",
            "L2 Conference Table",
            "L3 Executive Desk",
            "Furniture",
            "Verified",
            "Pending",
        ]:
            assert expected in pdf_text, f"Missing '{expected}' in PDF text"
    finally:
        await client.delete(f"/api/v1/projects/{pid}", headers=hdrs)
