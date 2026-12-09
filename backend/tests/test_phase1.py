from collections.abc import AsyncIterator
from io import BytesIO
from pathlib import Path

import httpx
import pytest
from PIL import Image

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
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac


async def _login(client: httpx.AsyncClient, email: str, password: str) -> dict[str, str]:
    resp = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert resp.status_code == 200, resp.text
    token = resp.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.anyio
async def test_health_and_openapi(client: httpx.AsyncClient) -> None:
    res = await client.get("/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"
    docs = await client.get("/openapi.json")
    assert docs.status_code == 200
    assert "/api/v1/projects" in docs.json()["paths"]


@pytest.mark.anyio
async def test_auth_roles_and_registration(client: httpx.AsyncClient) -> None:
    bad = await client.post("/api/v1/auth/login", json={"email": "admin@buildguard.local", "password": "wrong"})
    assert bad.status_code == 401

    admin_hdrs = await _login(client, "admin@buildguard.local", "AdminPass123!")
    me = await client.get("/api/v1/auth/me", headers=admin_hdrs)
    assert me.status_code == 200
    assert me.json()["role"] == "admin"

    viewer_hdrs = await _login(client, "viewer@buildguard.local", "ViewerPass123!")
    denied = await client.post(
        "/api/v1/projects",
        headers=viewer_hdrs,
        json={"name": "Unauthorized Project"},
    )
    assert denied.status_code == 403


@pytest.mark.anyio
async def test_project_crud_photo_validation_and_tree(client: httpx.AsyncClient) -> None:
    eng_hdrs = await _login(client, "engineer@buildguard.local", "EngineerPass123!")

    listed = await client.get("/api/v1/projects", headers=eng_hdrs)
    assert listed.status_code == 200
    items = listed.json()
    assert len(items) >= 4
    assert all(p["is_demo"] is True for p in items if p["id"].startswith("demo-"))

    created = await client.post(
        "/api/v1/projects",
        headers=eng_hdrs,
        json={
            "name": "Phase 1 Test Pavilion",
            "location": "Pune Test Yard",
            "footprint_shape": "l-shape",
            "foundation_type": "piles",
            "structural_system": "steel",
            "plot_width": 14.0,
            "plot_depth": 12.0,
            "initial_floors": 3,
        },
    )
    assert created.status_code == 201, created.text
    proj = created.json()
    assert proj["is_demo"] is False
    assert proj["level_count"] == 3
    pid = proj["id"]

    patched = await client.patch(
        f"/api/v1/projects/{pid}",
        headers=eng_hdrs,
        json={"name": "Phase 1 Test Pavilion Updated", "show_crane": False},
    )
    assert patched.status_code == 200
    assert patched.json()["name"] == "Phase 1 Test Pavilion Updated"

    bad_upload = await client.post(
        f"/api/v1/projects/{pid}/photo",
        headers=eng_hdrs,
        files={"file": ("fake.png", b"not-a-real-image", "image/png")},
    )
    assert bad_upload.status_code == 400

    buf = BytesIO()
    Image.new("RGB", (64, 64), color=(132, 204, 22)).save(buf, format="PNG")
    good_upload = await client.post(
        f"/api/v1/projects/{pid}/photo",
        headers=eng_hdrs,
        files={"file": ("site.png", buf.getvalue(), "image/png")},
    )
    assert good_upload.status_code == 200
    assert good_upload.json()["photo_path"].startswith(f"/api/v1/projects/{pid}/photo")

    tree = await client.get(f"/api/v1/projects/{pid}/tree", headers=eng_hdrs)
    assert tree.status_code == 200
    assert len(tree.json()["levels"]) == 3

    deleted = await client.delete(f"/api/v1/projects/{pid}", headers=eng_hdrs)
    assert deleted.status_code == 204
    missing = await client.get(f"/api/v1/projects/{pid}", headers=eng_hdrs)
    assert missing.status_code == 404


@pytest.mark.anyio
async def test_settings_and_schema_export(client: httpx.AsyncClient) -> None:
    eng_hdrs = await _login(client, "engineer@buildguard.local", "EngineerPass123!")
    s_get = await client.get("/api/v1/settings", headers=eng_hdrs)
    assert s_get.status_code == 200
    assert s_get.json()["match_threshold_mm"] == 5.0

    # Non-admin engineer cannot mutate global system defaults (403)
    glob_denied = await client.patch(
        "/api/v1/settings",
        headers=eng_hdrs,
        json={"match_threshold_mm": 4.0},
    )
    assert glob_denied.status_code == 403

    # Starter sample project settings mutation must be forbidden (403) for non-admins
    starter_denied = await client.patch(
        "/api/v1/settings?project_id=demo-meridian-tower",
        headers=eng_hdrs,
        json={"match_threshold_mm": 4.0},
    )
    assert starter_denied.status_code == 403

    # Project-scoped tolerance validation on owned project rejects invalid ordering (minor <= match -> 400)
    proj_r = await client.post("/api/v1/projects", headers=eng_hdrs, json={"name": "Tolerance Test Site"})
    assert proj_r.status_code == 201
    own_pid = proj_r.json()["id"]
    bad_upd = await client.patch(
        f"/api/v1/settings?project_id={own_pid}",
        headers=eng_hdrs,
        json={"match_threshold_mm": 30.0, "minor_threshold_mm": 10.0},
    )
    assert bad_upd.status_code == 400
    await client.delete(f"/api/v1/projects/{own_pid}", headers=eng_hdrs)

    schema_file = Path(__file__).resolve().parents[1] / "schema.sql"
    assert schema_file.is_file()
    sql_text = schema_file.read_text(encoding="utf-8")
    for tbl in ("users", "projects", "deviations", "alignment_runs", "audit_log"):
        assert f"CREATE TABLE {tbl}" in sql_text
