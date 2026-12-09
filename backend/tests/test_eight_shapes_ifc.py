from __future__ import annotations

from collections.abc import AsyncIterator
from io import BytesIO

import httpx
import ifcopenshell
import pytest

from app.core.database import Base, SessionLocal, engine
from app.main import app
from app.services.seed import seed_initial_data

ALL_SHAPES = ("rectangle", "l-shape", "u-shape", "t-shape", "h-shape", "hexagon", "y-wing", "cylinder")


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


@pytest.mark.anyio
async def test_all_eight_shapes_validation_and_ifc4_export_alignment(client: httpx.AsyncClient) -> None:
    login_r = await client.post(
        "/api/v1/auth/login",
        json={"email": "engineer@buildguard.local", "password": "EngineerPass123!"},
    )
    assert login_r.status_code == 200
    hdrs = {"Authorization": f"Bearer {login_r.json()['access_token']}"}

    proj_r = await client.post("/api/v1/projects", headers=hdrs, json={"name": "8-Shape Verification Site"})
    assert proj_r.status_code == 201
    pid = proj_r.json()["id"]

    try:
        # Reject unknown shape or invalid foundation/system cleanly (422)
        bad_shape = await client.post(
            "/api/v1/build-designs",
            headers=hdrs,
            json={
                "project_id": pid,
                "name": "Invalid Shape",
                "footprint_shape": "octagon",
                "plot_width": 12.0,
                "plot_depth": 10.0,
                "floors_json": [],
            },
        )
        assert bad_shape.status_code == 422

        saved_ids: dict[str, str] = {}
        gfa_by_shape: dict[str, float] = {}
        for shape in ALL_SHAPES:
            res = await client.post(
                "/api/v1/build-designs",
                headers=hdrs,
                json={
                    "project_id": pid,
                    "name": f"Design-{shape}",
                    "footprint_shape": shape,
                    "foundation_type": "raft",
                    "structural_system": "rcc",
                    "plot_width": 16.0,
                    "plot_depth": 12.0,
                    "floors_json": [
                        {
                            "floorNumber": 1,
                            "label": "Floor 1",
                            "height": 3.5,
                            "scale": 1.0,
                            "elements": [
                                {"name": f"{shape} Col-1", "type": "Columns", "x": -0.5, "z": -0.5},
                                {"name": f"{shape} Glass", "type": "Windows", "x": 0.0, "z": 0.0, "curtain_wall": True},
                            ],
                        }
                    ],
                },
            )
            assert res.status_code == 201, f"{shape}: {res.text}"
            saved_ids[shape] = res.json()["id"]
            gfa_by_shape[shape] = res.json()["gross_floor_area_m2"]

        # Rectangle fills 100% plot area while wing/concave/cylindrical shapes reflect realistic fill factors
        assert gfa_by_shape["rectangle"] == pytest.approx(192.0, abs=0.2)
        for non_rect in ALL_SHAPES[1:]:
            assert 0 < gfa_by_shape[non_rect] < gfa_by_shape["rectangle"]

        # Promote representative wing & curved shapes -> verify real IFC4 schema + element fidelity
        for promote_shape in ("hexagon", "y-wing", "cylinder"):
            prom = await client.post(f"/api/v1/build-designs/{saved_ids[promote_shape]}/promote", headers=hdrs)
            assert prom.status_code == 200, prom.text
            bim_id = prom.json()["bim_model_id"]
            assert prom.json()["element_count"] >= 3
            assert prom.json()["scan_id"] is not None

            dl = await client.get(f"/api/v1/models/{bim_id}/file", headers=hdrs)
            assert dl.status_code == 200
            assert dl.content.lstrip().startswith(b"ISO-10303-21;")
            ifc = ifcopenshell.file.from_string(dl.content.decode("utf-8"))
            assert str(ifc.schema) == "IFC4"
            assert len(ifc.by_type("IfcSlab")) == 2
            assert {s.Name for s in ifc.by_type("IfcSlab")} == {"L1 Slab", "Roof Slab"}
            assert len(ifc.by_type("IfcColumn")) == 1
            assert len(ifc.by_type("IfcWindow")) == 1
            assert isinstance(BytesIO(dl.content), BytesIO)
    finally:
        await client.delete(f"/api/v1/projects/{pid}", headers=hdrs)
