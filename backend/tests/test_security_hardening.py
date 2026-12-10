from __future__ import annotations

import httpx
import pytest
from fastapi import Request

from app.core.config import Settings
from app.core.database import Base, SessionLocal, engine, normalize_database_url
from app.core.security_middleware import _resolve_client_ip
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


def test_production_config_rejects_weak_secrets() -> None:
    weak = Settings(APP_ENV="production", JWT_SECRET_KEY="dev-only-change-before-production-buildguard-ai")
    with pytest.raises(RuntimeError):
        weak.validate_runtime()

    short = Settings(APP_ENV="production", JWT_SECRET_KEY="short_secret_value_123")
    with pytest.raises(RuntimeError):
        short.validate_runtime()

    strong = Settings(
        APP_ENV="production",
        JWT_SECRET_KEY="x" * 40,
        DATABASE_URL="postgresql+psycopg://buildguard:test@localhost/buildguard",
        STORAGE_BACKEND="s3",
        S3_BUCKET="bg-bucket",
        REDIS_URL="redis://localhost:6379/0",
    )
    strong.validate_runtime()


def test_trusted_proxies_xff_spoof_ignored_when_untrusted() -> None:
    scope = {
        "type": "http",
        "method": "GET",
        "path": "/api/v1/auth/login",
        "headers": [(b"x-forwarded-for", b"1.2.3.4, 5.6.7.8")],
        "client": ("198.51.100.22", 12345),
    }
    req = Request(scope)
    assert _resolve_client_ip(req) == "198.51.100.22"


@pytest.mark.anyio
async def test_health_readiness_and_auth_protections(client: httpx.AsyncClient) -> None:
    health = await client.get("/health")
    assert health.status_code == 200
    assert health.json()["db"] == "ok"

    # Unauthenticated image / project photo routes must reject
    assert (await client.get("/api/v1/projects/demo-meridian-tower/photo")).status_code == 401
    assert (await client.get("/api/v1/photos/nonexistent/image")).status_code == 401

    # Public demo-session bypass must be disabled (404/405)
    demo_r = await client.post("/api/v1/auth/demo-session")
    assert demo_r.status_code in {404, 405}

    # Real user self-registration + scoped non-admin token + per-user isolation
    import uuid as _uuid

    u1_email = f"eng1_{_uuid.uuid4().hex[:8]}@buildguard.local"
    u2_email = f"eng2_{_uuid.uuid4().hex[:8]}@buildguard.local"
    reg1 = await client.post(
        "/api/v1/auth/register",
        json={"email": u1_email, "full_name": "Engineer One", "password": "StrongPass123!", "role": "engineer"},
    )
    assert reg1.status_code == 201
    eng1_hdrs = {"Authorization": f"Bearer {reg1.json()['access_token']}"}

    reg2 = await client.post(
        "/api/v1/auth/register",
        json={"email": u2_email, "full_name": "Engineer Two", "password": "StrongPass123!", "role": "engineer"},
    )
    assert reg2.status_code == 201
    eng2_hdrs = {"Authorization": f"Bearer {reg2.json()['access_token']}"}

    # Engineer cannot mutate global tolerance settings (admin-only)
    glob_r = await client.patch("/api/v1/settings", headers=eng1_hdrs, json={"match_threshold_mm": 4.0})
    assert glob_r.status_code == 403

    # Non-admin cannot delete shared starter buildings
    del_starter = await client.delete("/api/v1/projects/demo-meridian-tower", headers=eng1_hdrs)
    assert del_starter.status_code == 403

    # User One creates a private project -> User Two cannot read or delete it (403 isolation)
    priv_r = await client.post("/api/v1/projects", headers=eng1_hdrs, json={"name": "Private Site A"})
    assert priv_r.status_code == 201
    priv_pid = priv_r.json()["id"]
    assert (await client.get(f"/api/v1/projects/{priv_pid}", headers=eng2_hdrs)).status_code == 403
    assert (await client.delete(f"/api/v1/projects/{priv_pid}", headers=eng2_hdrs)).status_code == 403
    assert (await client.delete(f"/api/v1/projects/{priv_pid}", headers=eng1_hdrs)).status_code == 204

    demo_hdrs = eng1_hdrs

    # Non-admin engineer cannot mutate starter sample projects (403)
    starter_ifc_denied = await client.post(
        "/api/v1/models/upload/demo-meridian-tower",
        headers=demo_hdrs,
        files={"file": ("bad.ifc", b"NOT_AN_IFC_HEADER", "application/octet-stream")},
    )
    assert starter_ifc_denied.status_code == 403

    # Invalid file signatures on user-owned project fail cleanly with 400
    upload_proj = await client.post("/api/v1/projects", headers=demo_hdrs, json={"name": "Upload Sig Check"})
    assert upload_proj.status_code == 201
    up_pid = upload_proj.json()["id"]
    bad_ifc = await client.post(
        f"/api/v1/models/upload/{up_pid}",
        headers=demo_hdrs,
        files={"file": ("bad.ifc", b"NOT_AN_IFC_HEADER", "application/octet-stream")},
    )
    assert bad_ifc.status_code == 400

    bad_pcd = await client.post(
        f"/api/v1/scans/upload/{up_pid}",
        headers=demo_hdrs,
        files={"file": ("bad.pcd", b"CORRUPT_HEADER_DATA", "application/octet-stream")},
    )
    assert bad_pcd.status_code == 400
    await client.delete(f"/api/v1/projects/{up_pid}", headers=demo_hdrs)


@pytest.mark.anyio
async def test_rate_limit_enforced_with_retry_after(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.core.security_middleware import RateLimitMiddleware

    RateLimitMiddleware.clear_local_buckets()
    monkeypatch.setattr("app.core.security_middleware.settings.RATE_LIMIT_PER_MIN", 3)
    transport = httpx.ASGITransport(app=app)
    try:
        async with httpx.AsyncClient(transport=transport, base_url="http://rl-test") as ac:
            statuses: list[int] = []
            last_retry: str | None = None
            for _ in range(5):
                r = await ac.post("/api/v1/auth/login", json={"email": "nobody@x.io", "password": "wrongpassword"})
                statuses.append(r.status_code)
                if r.status_code == 429:
                    last_retry = r.headers.get("retry-after")
            assert 429 in statuses
            assert last_retry is not None and int(last_retry) >= 1
    finally:
        RateLimitMiddleware.clear_local_buckets()


@pytest.mark.anyio
async def test_jwt_refresh_rotation_and_type_isolation(client: httpx.AsyncClient) -> None:
    login_r = await client.post(
        "/api/v1/auth/login",
        json={"email": "engineer@buildguard.local", "password": "EngineerPass123!"},
    )
    assert login_r.status_code == 200
    payload = login_r.json()
    access_token = payload["access_token"]
    refresh_token = payload.get("refresh_token")
    assert refresh_token

    # Refresh token cannot be used directly as an access token
    bad_me = await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {refresh_token}"})
    assert bad_me.status_code == 401

    # Access token cannot be passed to /auth/refresh
    bad_refresh = await client.post("/api/v1/auth/refresh", json={"refresh_token": access_token})
    assert bad_refresh.status_code == 401

    # Valid refresh token rotates cleanly to a fresh access/refresh pair
    ok_refresh = await client.post("/api/v1/auth/refresh", json={"refresh_token": refresh_token})
    assert ok_refresh.status_code == 200
    refreshed = ok_refresh.json()
    assert refreshed["access_token"]
    assert refreshed["refresh_token"]

    ok_me = await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {refreshed['access_token']}"})
    assert ok_me.status_code == 200

    # Replaying an already-consumed refresh token triggers reuse detection (401) and invalidates sessions
    replay_r = await client.post("/api/v1/auth/refresh", json={"refresh_token": refresh_token})
    assert replay_r.status_code == 401
    revoked_me = await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {refreshed['access_token']}"})
    assert revoked_me.status_code == 401

    # Fresh login + explicit logout revokes active refresh token cleanly
    fresh_login = await client.post(
        "/api/v1/auth/login",
        json={"email": "engineer@buildguard.local", "password": "EngineerPass123!"},
    )
    assert fresh_login.status_code == 200
    fresh_toks = fresh_login.json()
    logout_r = await client.post(
        "/api/v1/auth/logout",
        headers={"Authorization": f"Bearer {fresh_toks['access_token']}"},
        json={"refresh_token": fresh_toks["refresh_token"]},
    )
    assert logout_r.status_code == 204
    after_logout = await client.post("/api/v1/auth/refresh", json={"refresh_token": fresh_toks["refresh_token"]})
    assert after_logout.status_code == 401


@pytest.mark.anyio
async def test_pagination_headers_and_gemini_retry_recovery(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.api.v1 import ai as ai_router
    from app.schemas.ai import LlmStructuredResponse

    login_r = await client.post(
        "/api/v1/auth/login",
        json={"email": "engineer@buildguard.local", "password": "EngineerPass123!"},
    )
    hdrs = {"Authorization": f"Bearer {login_r.json()['access_token']}"}

    paged = await client.get("/api/v1/projects?skip=0&limit=2", headers=hdrs)
    assert paged.status_code == 200
    assert len(paged.json()) <= 2
    assert int(paged.headers["x-total-count"]) >= len(paged.json())

    pid = paged.json()[0]["id"]
    els = await client.get(f"/api/v1/projects/{pid}/elements?skip=0&limit=5", headers=hdrs)
    assert els.status_code == 200
    assert len(els.json()) <= 5
    assert "x-total-count" in {k.lower() for k in els.headers}

    # Gemini retry recovers cleanly from a transient first failure
    ai_router.clear_ai_cache(pid)
    monkeypatch.setattr(ai_router.settings, "GEMINI_API_KEY", "retry-mock-key")
    monkeypatch.setattr(ai_router, "_LLM_RETRY_DELAYS_SEC", (0.01,))
    calls = {"count": 0}

    def flaky_gemini(facts: dict[str, object], user_question: str | None) -> LlmStructuredResponse:
        calls["count"] += 1
        if calls["count"] == 1:
            raise TimeoutError("Transient upstream timeout")
        return LlmStructuredResponse(
            summary="Recovered after transient retry.",
            priority_focus="Continue L1 framing inspection.",
            next_steps=["Inspect beams"],
        )

    monkeypatch.setattr(ai_router, "_call_gemini_structured", flaky_gemini)
    res = await client.post(
        "/api/v1/ai/diagnose",
        headers=hdrs,
        json={"project_id": pid, "run_floor_audit": False, "question": "Test retry"},
    )
    assert res.status_code == 200
    assert calls["count"] == 2
    assert res.json()["mode"] == "gemini"
    assert res.json()["fallback_used"] is False


@pytest.mark.anyio
async def test_defect_correction_tracking_lifecycle(client: httpx.AsyncClient) -> None:
    import io

    from PIL import Image, ImageDraw

    login_r = await client.post(
        "/api/v1/auth/login",
        json={"email": "engineer@buildguard.local", "password": "EngineerPass123!"},
    )
    hdrs = {"Authorization": f"Bearer {login_r.json()['access_token']}"}
    starter_pid = (await client.get("/api/v1/projects", headers=hdrs)).json()[0]["id"]

    # Create a real synthetic PNG inspection photo with a dark diagonal crack
    buf = io.BytesIO()
    img = Image.new("RGB", (320, 200), (160, 170, 180))
    draw = ImageDraw.Draw(img)
    draw.line([(40, 30), (260, 170)], fill=(20, 20, 25), width=5)
    img.save(buf, format="PNG")
    buf.seek(0)

    # Starter sample building refuses non-admin uploads (403)
    denied_r = await client.post(
        f"/api/v1/photos/upload/{starter_pid}",
        headers=hdrs,
        data={"title": "Denied Upload", "location_label": "L1"},
        files={"file": ("crack.png", buf.getvalue(), "image/png")},
    )
    assert denied_r.status_code == 403

    own_proj = await client.post("/api/v1/projects", headers=hdrs, json={"name": "Defect Lifecycle Site"})
    assert own_proj.status_code == 201
    pid = own_proj.json()["id"]

    photo_r = await client.post(
        f"/api/v1/photos/upload/{pid}",
        headers=hdrs,
        data={"title": "Column Crack Sample", "location_label": "L1 Zone A"},
        files={"file": ("crack.png", buf.getvalue(), "image/png")},
    )
    assert photo_r.status_code == 201
    photo_id = photo_r.json()["id"]

    cv_r = await client.post(f"/api/v1/defects/suggest-cracks/{photo_id}", headers=hdrs)
    assert cv_r.status_code == 200
    assert "Experimental OpenCV" in cv_r.json()["experimental_warning"]

    df_r = await client.post(
        "/api/v1/defects",
        headers=hdrs,
        json={
            "project_id": pid,
            "photo_id": photo_id,
            "title": "Shear Wall Crack #1",
            "defect_type": "Structural Crack",
            "severity": "minor",
            "bbox_x_pct": 12.0,
            "bbox_y_pct": 15.0,
            "bbox_w_pct": 40.0,
            "bbox_h_pct": 35.0,
            "source": "opencv_experimental",
            "notes": "Verified by engineer",
        },
    )
    assert df_r.status_code == 201
    df_id = df_r.json()["id"]
    assert df_r.json()["resolution_status"] == "open"

    # Extra unknown field fails 422 (ConfigDict extra='forbid')
    bad_patch = await client.patch(
        f"/api/v1/defects/{df_id}",
        headers=hdrs,
        json={"resolution_status": "resolved", "unknown": 1},
    )
    assert bad_patch.status_code == 422

    # Transition open -> in_progress -> resolved
    prog_r = await client.patch(
        f"/api/v1/defects/{df_id}",
        headers=hdrs,
        json={"resolution_status": "in_progress", "notes": "Epoxy injection started"},
    )
    assert prog_r.status_code == 200
    assert prog_r.json()["resolution_status"] == "in_progress"

    res_r = await client.patch(
        f"/api/v1/defects/{df_id}",
        headers=hdrs,
        json={"resolution_status": "resolved"},
    )
    assert res_r.status_code == 200
    assert res_r.json()["resolution_status"] == "resolved"

    # Clean up test project and defect
    del_r = await client.delete(f"/api/v1/defects/{df_id}", headers=hdrs)
    assert del_r.status_code == 204
    assert (await client.delete(f"/api/v1/projects/{pid}", headers=hdrs)).status_code == 204


def test_normalize_database_url_postgres_and_sqlite() -> None:
    assert (
        normalize_database_url("postgres://user:pass@host.neon.tech/db?sslmode=require")
        == "postgresql+psycopg://user:pass@host.neon.tech/db?sslmode=require"
    )
    assert (
        normalize_database_url("postgresql://user:pass@host.neon.tech/db?sslmode=require")
        == "postgresql+psycopg://user:pass@host.neon.tech/db?sslmode=require"
    )
    assert normalize_database_url("sqlite:///./buildguard.db") == "sqlite:///./buildguard.db"


@pytest.mark.anyio
async def test_xyz_scan_upload_and_malformed_rejection(client: httpx.AsyncClient) -> None:
    login_r = await client.post(
        "/api/v1/auth/login",
        json={"email": "engineer@buildguard.local", "password": "EngineerPass123!"},
    )
    hdrs = {"Authorization": f"Bearer {login_r.json()['access_token']}"}
    proj_r = await client.post(
        "/api/v1/projects",
        headers=hdrs,
        json={"name": "XYZ Upload Test", "initial_floors": 1},
    )
    assert proj_r.status_code == 201
    pid = proj_r.json()["id"]

    bad_xyz = await client.post(
        f"/api/v1/scans/upload/{pid}",
        headers=hdrs,
        files={"file": ("bad.xyz", b"<script>alert(1)</script>\nnot numbers", "text/plain")},
    )
    assert bad_xyz.status_code == 400

    # Valid 15-point ASCII XYZ scan (needed >= 12 points for KNN covariance noise estimate)
    lines = ["# BuildGuard XYZ sample", "// comment line"] + [
        f"{(i % 5) * 0.5} {i // 5 * 1.1} {(i % 3) * 0.4} 200 180 140" for i in range(15)
    ]
    good_xyz = "\n".join(lines).encode("utf-8")
    ok_xyz = await client.post(
        f"/api/v1/scans/upload/{pid}",
        headers=hdrs,
        files={"file": ("site_cloud.xyz", good_xyz, "text/plain")},
    )
    assert ok_xyz.status_code == 201, ok_xyz.text
    assert ok_xyz.json()["file_format"] == "xyz"
    assert ok_xyz.json()["point_count"] == 15

    # Clean up test project
    del_proj = await client.delete(f"/api/v1/projects/{pid}", headers=hdrs)
    assert del_proj.status_code == 204


@pytest.mark.anyio
async def test_photo_to_bim_cost_and_defect_reconstruction(client: httpx.AsyncClient) -> None:
    import io

    from PIL import Image, ImageDraw

    login_r = await client.post(
        "/api/v1/auth/login",
        json={"email": "engineer@buildguard.local", "password": "EngineerPass123!"},
    )
    assert login_r.status_code == 200
    hdrs = {"Authorization": f"Bearer {login_r.json()['access_token']}"}

    # Reject non-image uploads cleanly
    bad_img = await client.post(
        "/api/v1/projects/from-photo",
        headers=hdrs,
        files={"file": ("not_image.png", b"NOT IMAGE DATA", "image/png")},
    )
    assert bad_img.status_code == 400

    # Upload a synthetic textured construction building elevation PNG with sky/concrete gradient and crack contour
    import numpy as np

    rng = np.random.default_rng(7)
    yy, xx = np.mgrid[0:640, 0:480]
    sky = np.clip(185 + 0.08 * yy + 0.05 * xx + rng.normal(0, 5.5, (640, 480)), 0, 255).astype(np.uint8)
    arr = np.stack([sky, np.clip(sky - 4, 0, 255), np.clip(sky - 10, 0, 255)], axis=-1)
    # Concrete facade block with subtle stucco/sensor variation
    facade_tex = np.clip(148 + 0.06 * (yy[80:580, 90:390] - 80) + rng.normal(0, 7.0, (500, 300)), 0, 255).astype(
        np.uint8
    )
    arr[80:580, 90:390, :] = np.stack([facade_tex, facade_tex, np.clip(facade_tex + 4, 0, 255)], axis=-1)

    buf = io.BytesIO()
    img = Image.fromarray(arr, mode="RGB")
    draw = ImageDraw.Draw(img)
    draw.rectangle([90, 80, 390, 580], outline=(45, 50, 58), width=4)
    for y in (200, 320, 440):
        draw.line([(95, y), (385, y)], fill=(60, 70, 82), width=6)
    draw.line([(160, 340), (285, 425)], fill=(25, 25, 30), width=5)
    img.save(buf, format="PNG")
    buf.seek(0)

    res = await client.post(
        "/api/v1/projects/from-photo",
        headers=hdrs,
        data={"project_name": "Site House Photo Twin", "location": "Hyderabad"},
        files={"file": ("house_photo.png", buf.getvalue(), "image/png")},
    )
    assert res.status_code == 201, res.text
    payload = res.json()
    assert payload["project"]["name"] == "Site House Photo Twin"
    assert payload["bim_model_id"]
    assert payload["floors"] >= 1
    assert payload["concrete_m3"] > 0
    assert payload["steel_tonnes"] > 0
    assert payload["estimated_cost_inr"] > 0
    assert payload["estimated_cost_usd"] > 0
    assert payload["analysis_mode"] in {"opencv_photogrammetry", "gemini_vision"}
    assert len(payload["defects"]) >= 1

    # Verify generated IFC file downloads cleanly & project cleans up
    ifc_dl = await client.get(f"/api/v1/models/{payload['bim_model_id']}/file", headers=hdrs)
    assert ifc_dl.status_code == 200
    assert b"ISO-10303-21;" in ifc_dl.content

    del_proj = await client.delete(f"/api/v1/projects/{payload['project']['id']}", headers=hdrs)
    assert del_proj.status_code == 204
