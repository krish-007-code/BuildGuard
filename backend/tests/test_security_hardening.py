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
