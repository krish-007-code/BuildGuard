from pathlib import Path

import httpx
import ifcopenshell
import ifcopenshell.api
import pytest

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


def _make_sample_ifc(tmp_path: Path) -> bytes:
    f = ifcopenshell.file(schema="IFC4")
    project = ifcopenshell.api.run("root.create_entity", f, ifc_class="IfcProject", name="P2Test")
    ifcopenshell.api.run("unit.assign_unit", f, length={"is_metric": True, "raw": "METERS"})
    ctx = ifcopenshell.api.run("context.add_context", f, context_type="Model")
    body = ifcopenshell.api.run(
        "context.add_context",
        f,
        context_type="Model",
        context_identifier="Body",
        target_view="MODEL_VIEW",
        parent=ctx,
    )
    site = ifcopenshell.api.run("root.create_entity", f, ifc_class="IfcSite", name="Site")
    bldg = ifcopenshell.api.run("root.create_entity", f, ifc_class="IfcBuilding", name="Bldg")
    storey = ifcopenshell.api.run("root.create_entity", f, ifc_class="IfcBuildingStorey", name="L1")
    storey.Elevation = 0.0
    ifcopenshell.api.run("aggregate.assign_object", f, relating_object=project, products=[site])
    ifcopenshell.api.run("aggregate.assign_object", f, relating_object=site, products=[bldg])
    ifcopenshell.api.run("aggregate.assign_object", f, relating_object=bldg, products=[storey])

    col = ifcopenshell.api.run("root.create_entity", f, ifc_class="IfcColumn", name="C-101")
    beam = ifcopenshell.api.run("root.create_entity", f, ifc_class="IfcBeam", name="B-101")
    slab = ifcopenshell.api.run("root.create_entity", f, ifc_class="IfcSlab", name="S-101")
    for elem in (col, beam, slab):
        ifcopenshell.api.run("spatial.assign_container", f, relating_structure=storey, products=[elem])
        rep = ifcopenshell.api.run(
            "geometry.add_wall_representation",
            f,
            context=body,
            length=1.0,
            height=3.0,
            thickness=0.3,
        )
        ifcopenshell.api.run("geometry.assign_representation", f, product=elem, representation=rep)

    out = tmp_path / "sample.ifc"
    f.write(str(out))
    return out.read_bytes()


@pytest.mark.anyio
async def test_ifc_upload_parse_and_validation(client: httpx.AsyncClient, tmp_path: Path) -> None:
    login_r = await client.post(
        "/api/v1/auth/login",
        json={"email": "engineer@buildguard.local", "password": "EngineerPass123!"},
    )
    hdrs = {"Authorization": f"Bearer {login_r.json()['access_token']}"}

    proj_r = await client.post(
        "/api/v1/projects",
        headers=hdrs,
        json={"name": "Phase 2 IFC Test", "initial_floors": 0},
    )
    assert proj_r.status_code == 201
    pid = proj_r.json()["id"]

    # Reject bad IFC bytes
    bad = await client.post(
        f"/api/v1/models/upload/{pid}",
        headers=hdrs,
        files={"file": ("bad.ifc", b"NOT AN IFC", "application/octet-stream")},
    )
    assert bad.status_code == 400

    # Upload real IFC
    ifc_bytes = _make_sample_ifc(tmp_path)
    ok = await client.post(
        f"/api/v1/models/upload/{pid}",
        headers=hdrs,
        files={"file": ("sample.ifc", ifc_bytes, "application/octet-stream")},
    )
    assert ok.status_code == 201, ok.text
    model = ok.json()
    assert model["parse_status"] == "ready"
    assert model["level_count"] == 1
    assert model["element_count"] == 3

    dl = await client.get(f"/api/v1/models/{model['id']}/file", headers=hdrs)
    assert dl.status_code == 200
    assert b"ISO-10303-21" in dl.content

    await client.delete(f"/api/v1/projects/{pid}", headers=hdrs)
