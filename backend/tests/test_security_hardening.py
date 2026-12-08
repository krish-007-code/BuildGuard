from __future__ import annotations

import httpx
import pytest
from fastapi import Request

from app.core.config import Settings
from app.core.database import Base, SessionLocal, engine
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

    strong = Settings(APP_ENV="production", JWT_SECRET_KEY="x" * 40)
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

    # Demo session mints a scoped non-admin engineer token
    demo_r = await client.post("/api/v1/auth/demo-session")
    assert demo_r.status_code == 200
    demo_data = demo_r.json()
    assert demo_data["user"]["role"] == "engineer"
    demo_hdrs = {"Authorization": f"Bearer {demo_data['access_token']}"}

    # Demo engineer cannot mutate global tolerance settings (admin-only)
    glob_r = await client.patch("/api/v1/settings", headers=demo_hdrs, json={"match_threshold_mm": 4.0})
    assert glob_r.status_code == 403

    # Demo session cannot delete shared demo showcase projects
    del_demo = await client.delete("/api/v1/projects/demo-meridian-tower", headers=demo_hdrs)
    assert del_demo.status_code == 403

    # Invalid file signatures fail cleanly with 400
    bad_ifc = await client.post(
        "/api/v1/models/upload/demo-meridian-tower",
        headers=demo_hdrs,
        files={"file": ("bad.ifc", b"NOT_AN_IFC_HEADER", "application/octet-stream")},
    )
    assert bad_ifc.status_code == 400

    bad_pcd = await client.post(
        "/api/v1/scans/upload/demo-meridian-tower",
        headers=demo_hdrs,
        files={"file": ("bad.pcd", b"CORRUPT_HEADER_DATA", "application/octet-stream")},
    )
    assert bad_pcd.status_code == 400


@pytest.mark.anyio
async def test_rate_limit_enforced_with_retry_after(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("app.core.security_middleware.settings.RATE_LIMIT_PER_MIN", 3)
    transport = httpx.ASGITransport(app=app)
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


@pytest.mark.anyio
async def test_jwt_refresh_rotation_and_type_isolation(client: httpx.AsyncClient) -> None:
    demo_r = await client.post("/api/v1/auth/demo-session")
    assert demo_r.status_code == 200
    payload = demo_r.json()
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

    # Replaying the already-consumed refresh token must be rejected (401)
    replay_r = await client.post("/api/v1/auth/refresh", json={"refresh_token": refresh_token})
    assert replay_r.status_code == 401

    ok_me = await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {refreshed['access_token']}"})
    assert ok_me.status_code == 200

    # Logout revokes the active refresh token cleanly so it cannot be reused afterward
    logout_r = await client.post(
        "/api/v1/auth/logout",
        headers={"Authorization": f"Bearer {refreshed['access_token']}"},
        json={"refresh_token": refreshed["refresh_token"]},
    )
    assert logout_r.status_code == 204
    after_logout = await client.post("/api/v1/auth/refresh", json={"refresh_token": refreshed["refresh_token"]})
    assert after_logout.status_code == 401


@pytest.mark.anyio
async def test_pagination_headers_and_gemini_retry_recovery(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.api.v1 import ai as ai_router
    from app.schemas.ai import LlmStructuredResponse

    demo_r = await client.post("/api/v1/auth/demo-session")
    hdrs = {"Authorization": f"Bearer {demo_r.json()['access_token']}"}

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

    demo_r = await client.post("/api/v1/auth/demo-session")
    hdrs = {"Authorization": f"Bearer {demo_r.json()['access_token']}"}
    pid = (await client.get("/api/v1/projects", headers=hdrs)).json()[0]["id"]

    # Create a real synthetic PNG inspection photo with a dark diagonal crack
    buf = io.BytesIO()
    img = Image.new("RGB", (320, 200), (160, 170, 180))
    draw = ImageDraw.Draw(img)
    draw.line([(40, 30), (260, 170)], fill=(20, 20, 25), width=5)
    img.save(buf, format="PNG")
    buf.seek(0)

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

    # Clean up test defect box so demo data count remains unaffected
    del_r = await client.delete(f"/api/v1/defects/{df_id}", headers=hdrs)
    assert del_r.status_code == 204
