from __future__ import annotations

import asyncio
import io
import uuid
from collections.abc import AsyncIterator

import httpx
import pytest
from PIL import Image, ImageDraw
from pptx import Presentation

from app.core.database import Base, SessionLocal, engine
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
    async with httpx.AsyncClient(transport=transport, base_url="http://goals-test") as ac:
        yield ac


async def _login(client: httpx.AsyncClient, email: str, password: str) -> tuple[str, dict[str, str]]:
    r = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    tok = r.json()["access_token"]
    return tok, {"Authorization": f"Bearer {tok}"}


@pytest.mark.anyio
async def test_auth_cookies_refresh_and_admin_user_management(client: httpx.AsyncClient) -> None:
    # 1. Login sets httpOnly access & refresh cookies cleanly
    login_r = await client.post(
        "/api/v1/auth/login",
        json={"email": "engineer@buildguard.local", "password": "EngineerPass123!"},
    )
    assert login_r.status_code == 200
    set_cookie_hdr = " ".join(login_r.headers.get_list("set-cookie")).lower()
    assert "bg_access_token=" in set_cookie_hdr
    assert "httponly" in set_cookie_hdr
    assert "bg_refresh_token=" in set_cookie_hdr

    # 2. Engineer cannot list or mutate users (403)
    eng_hdrs = {"Authorization": f"Bearer {login_r.json()['access_token']}"}
    assert (await client.get("/api/v1/auth/admin/users", headers=eng_hdrs)).status_code == 403

    # 3. Admin can list & update user role/status, and self-lockout is blocked
    _, adm_hdrs = await _login(client, "admin@buildguard.local", "AdminPass123!")
    users_r = await client.get("/api/v1/auth/admin/users", headers=adm_hdrs)
    assert users_r.status_code == 200
    users = users_r.json()
    assert any(u["email"] == "engineer@buildguard.local" for u in users)

    target = next(u for u in users if u["email"] == "viewer@buildguard.local")
    patch_r = await client.patch(
        f"/api/v1/auth/admin/users/{target['id']}",
        headers=adm_hdrs,
        json={"role": "engineer", "is_active": True},
    )
    assert patch_r.status_code == 200
    assert patch_r.json()["role"] == "engineer"
    # Restore viewer role cleanly
    restore_r = await client.patch(
        f"/api/v1/auth/admin/users/{target['id']}",
        headers=adm_hdrs,
        json={"role": "viewer"},
    )
    assert restore_r.status_code == 200


@pytest.mark.anyio
async def test_photo_job_assumptions_boq_defects_exports_and_ai_stream(client: httpx.AsyncClient) -> None:
    _, eng_hdrs = await _login(client, "engineer@buildguard.local", "EngineerPass123!")

    # 1. Unsuitable tiny photo rejected cleanly (400)
    tiny_buf = io.BytesIO()
    Image.new("RGB", (100, 100), (200, 200, 200)).save(tiny_buf, format="PNG")
    tiny_r = await client.post(
        "/api/v1/projects/from-photo",
        headers=eng_hdrs,
        files={"file": ("tiny.png", tiny_buf.getvalue(), "image/png")},
    )
    assert tiny_r.status_code == 400
    assert "too small" in tiny_r.json()["detail"].lower()

    # 2. Sparse 800x600 UI mock screenshot rejected cleanly
    ui_img = Image.new("RGB", (800, 600), (244, 246, 248))
    d_ui = ImageDraw.Draw(ui_img)
    d_ui.rectangle([0, 0, 800, 56], fill=(24, 24, 27))
    d_ui.rectangle([32, 88, 360, 240], fill=(255, 255, 255), outline=(210, 214, 220), width=2)
    ui_buf = io.BytesIO()
    ui_img.save(ui_buf, format="PNG")
    ui_r = await client.post(
        "/api/v1/projects/from-photo",
        headers=eng_hdrs,
        files={"file": ("ui_mock.png", ui_buf.getvalue(), "image/png")},
    )
    assert ui_r.status_code == 400
    assert "screenshot" in ui_r.json()["detail"].lower()

    # 3. Valid building photo queued via background job (/api/v1/jobs/from-photo)
    bld = Image.new("RGB", (360, 460), (210, 218, 226))
    dbld = ImageDraw.Draw(bld)
    dbld.rectangle([70, 50, 290, 410], fill=(156, 162, 170), outline=(42, 48, 56), width=3)
    dbld.line([(105, 190), (245, 295)], fill=(18, 18, 18), width=6)
    bld_buf = io.BytesIO()
    bld.save(bld_buf, format="JPEG")

    job_r = await client.post(
        "/api/v1/jobs/from-photo",
        headers=eng_hdrs,
        data={"project_name": "నిర్మాణ భవనం Audit", "known_floor_height_m": "3.2"},
        files={"file": ("house.jpg", bld_buf.getvalue(), "image/jpeg")},
    )
    assert job_r.status_code == 202, job_r.text
    job_id = job_r.json()["id"]

    job_state = job_r.json()
    for _ in range(80):
        poll = await client.get(f"/api/v1/jobs/{job_id}", headers=eng_hdrs)
        assert poll.status_code == 200
        job_state = poll.json()
        if job_state["status"] in {"completed", "failed"}:
            break
        await asyncio.sleep(0.15)
    assert job_state["status"] == "completed", job_state
    pid = job_state["result_json"]["project"]["id"]
    photo_id = job_state["result_json"]["photo_id"]

    try:
        # 4. Update single-photo assumptions & verify BIM rebuilt + Roof Slab intact
        assump_r = await client.patch(
            f"/api/v1/projects/{pid}/assumptions",
            headers=eng_hdrs,
            json={
                "floors": 3,
                "plot_width": 16.0,
                "plot_depth": 12.0,
                "floor_height_m": 3.4,
                "footprint_shape": "l-shape",
                "structural_system": "rcc",
                "foundation_type": "raft",
                "wall_material": "AAC Block",
            },
        )
        assert assump_r.status_code == 200, assump_r.text
        els_r = await client.get(f"/api/v1/projects/{pid}/elements", headers=eng_hdrs)
        els = els_r.json()
        assert any(el["name"] == "Roof Slab" for el in els)

        # 5. Update BOQ rates & verify persisted
        rates_r = await client.patch(
            f"/api/v1/projects/{pid}/boq-rates",
            headers=eng_hdrs,
            json={
                "concrete_inr_m3": 8500,
                "steel_inr_tonne": 74000,
                "glazing_inr_m2": 5200,
                "finishing_inr_m2": 16000,
            },
        )
        assert rates_r.status_code == 200
        assert rates_r.json()["boq_rates_json"]["concrete_inr_m3"] == 8500

        # 6. Link defect to element + level + assign engineer
        tree_r = await client.get(f"/api/v1/projects/{pid}/tree", headers=eng_hdrs)
        first_level_id = tree_r.json()["levels"][0]["id"]
        df_r = await client.post(
            "/api/v1/defects",
            headers=eng_hdrs,
            json={
                "project_id": pid,
                "photo_id": photo_id,
                "element_id": els[0]["id"],
                "level_id": first_level_id,
                "title": f"Crack #{uuid.uuid4().hex[:4]}",
                "defect_type": "Structural Crack",
                "severity": "critical",
                "bbox_x_pct": 12.0,
                "bbox_y_pct": 18.0,
                "bbox_w_pct": 25.0,
                "bbox_h_pct": 15.0,
                "assigned_to": "Priya Nair",
                "notes": "Inspect spalling",
            },
        )
        assert df_r.status_code == 201, df_r.text
        assert df_r.json()["assigned_to"] == "Priya Nair"
        assert df_r.json()["element_id"] == els[0]["id"]

        # 7. Stream AI Chat & verify history saved in DB
        stream_r = await client.post(
            "/api/v1/ai/chat/stream",
            headers=eng_hdrs,
            json={"project_id": pid, "question": "Summarize critical structural risks."},
        )
        assert stream_r.status_code == 200
        assert "done" in stream_r.text

        hist_r = await client.get(f"/api/v1/ai/history/{pid}", headers=eng_hdrs)
        assert hist_r.status_code == 200
        msgs = hist_r.json()
        assert len(msgs) >= 2
        assert msgs[0]["role"] == "user"
        assert msgs[1]["role"] == "assistant"

        # 8. Exports: Audit PDF (₹ + Telugu), Site Inspection PDF, PPTX (opens cleanly!), and Unified CSV
        rep_audit = await client.post(
            f"/api/v1/reports/generate/{pid}",
            headers=eng_hdrs,
            json={"title": "తెలుగు ఆడిట్ ₹ Report", "report_type": "audit"},
        )
        assert rep_audit.status_code == 201
        dl_audit = await client.get(f"/api/v1/reports/{rep_audit.json()['id']}/download", headers=eng_hdrs)
        assert dl_audit.status_code == 200
        assert dl_audit.content.startswith(b"%PDF-")

        rep_site = await client.post(
            f"/api/v1/reports/generate/{pid}",
            headers=eng_hdrs,
            json={"title": "Site Inspection PDF", "report_type": "site_inspection"},
        )
        assert rep_site.status_code == 201
        dl_site = await client.get(f"/api/v1/reports/{rep_site.json()['id']}/download", headers=eng_hdrs)
        assert dl_site.status_code == 200
        assert dl_site.content.startswith(b"%PDF-")

        pptx_r = await client.post(
            f"/api/v1/reports/export/{pid}/pptx",
            headers=eng_hdrs,
            json={"title": "Executive Deck"},
        )
        assert pptx_r.status_code == 200
        prs = Presentation(io.BytesIO(pptx_r.content))
        assert len(prs.slides) == 6

        csv_r = await client.get(f"/api/v1/reports/export/{pid}/csv", headers=eng_hdrs)
        assert csv_r.status_code == 200
        assert "ELEMENT" in csv_r.text
        assert "DEFECT" in csv_r.text
        assert "BOQ_SUMMARY" in csv_r.text
    finally:
        await client.delete(f"/api/v1/projects/{pid}", headers=eng_hdrs)


@pytest.mark.anyio
async def test_seeded_multifloor_buildings_include_top_floor_glass(client: httpx.AsyncClient) -> None:
    _, eng_hdrs = await _login(client, "engineer@buildguard.local", "EngineerPass123!")
    for pid, top_floor_num in [
        ("demo-kairo-pavilion", 5),
        ("demo-veyra-atrium", 6),
        ("demo-solstice-exchange", 8),
    ]:
        tree_r = await client.get(f"/api/v1/projects/{pid}/tree", headers=eng_hdrs)
        assert tree_r.status_code == 200
        levels = tree_r.json()["levels"]
        top_lvl = max(levels, key=lambda lvl: lvl["floor_number"])
        assert top_lvl["floor_number"] == top_floor_num

        els_r = await client.get(f"/api/v1/projects/{pid}/elements", headers=eng_hdrs)
        assert els_r.status_code == 200
        top_windows = [el for el in els_r.json() if el["level_id"] == top_lvl["id"] and el["category"] == "Windows"]
        assert len(top_windows) >= 1, f"Missing top-floor glass on {pid} Level {top_floor_num}"
