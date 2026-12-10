from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

import ifcopenshell
import ifcopenshell.api
import ifcopenshell.util.shape_builder
import numpy as np
import open3d as o3d
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.api.deps import get_authorized_project, get_current_user, require_roles
from app.api.v1.ai import clear_ai_cache
from app.core.config import settings
from app.core.database import get_db
from app.core.storage import store_artifact_file
from app.models.entities import (
    AlignmentRun,
    BimModel,
    BuildDesign,
    Deviation,
    Element,
    Level,
    Project,
    Scan,
    Setting,
    User,
)
from app.services.alignment_service import compute_element_deviations
from app.services.audit import record_audit
from app.services.demo_generator import _sample_box_surface_points
from app.services.ifc_parser import parse_ifc_file
from app.services.scan_service import build_spatial_octree, load_point_cloud

router = APIRouter(prefix="/build-designs", tags=["Build AI"])


FootprintShape = Literal["rectangle", "l-shape", "u-shape", "t-shape", "h-shape", "hexagon", "y-wing", "cylinder"]
FoundationType = Literal["raft", "piles", "footings"]
StructuralSystem = Literal["rcc", "steel", "composite"]


class BuildDesignCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_id: str
    name: str = Field(min_length=1, max_length=200)
    footprint_shape: FootprintShape = "rectangle"
    foundation_type: FoundationType = "raft"
    structural_system: StructuralSystem = "rcc"
    plot_width: float = Field(default=12.0, ge=4.0, le=100.0)
    plot_depth: float = Field(default=10.5, ge=4.0, le=100.0)
    floors_json: list[dict[str, Any]] = Field(default_factory=list, max_length=60)


class BuildDesignOut(BaseModel):
    id: str
    project_id: str
    name: str
    footprint_shape: str
    foundation_type: str
    structural_system: str
    plot_width: float
    plot_depth: float
    floors_json: list[dict[str, Any]]
    rough_concrete_m3: float
    rough_steel_tons: float
    gross_floor_area_m2: float
    estimate_label: str = "Rough estimate"
    promoted_bim_model_id: str | None
    created_at: datetime

    model_config = {"from_attributes": True}


SHAPE_FILL_FACTORS: dict[str, float] = {
    "rectangle": 1.0,
    "l-shape": 0.68,
    "u-shape": 0.66,
    "t-shape": 0.67,
    "h-shape": 0.72,
    "hexagon": 0.65,
    "y-wing": 0.48,
    "cylinder": 0.785,
}


def shape_polygon_2d(shape: str, rx: float, rz: float) -> list[tuple[float, float]]:
    """Return 2D IFC XY polygon vertices matching frontend buildPolygonPts(shape, rx, rz)."""
    if shape == "l-shape":
        return [
            (-rx, -rz),
            (rx * 0.05, -rz),
            (rx * 0.05, rz * 0.05),
            (rx, rz * 0.05),
            (rx, rz),
            (-rx, rz),
        ]
    if shape == "u-shape":
        return [
            (-rx, -rz),
            (-rx * 0.42, -rz),
            (-rx * 0.42, rz * 0.2),
            (rx * 0.42, rz * 0.2),
            (rx * 0.42, -rz),
            (rx, -rz),
            (rx, rz),
            (-rx, rz),
        ]
    if shape == "t-shape":
        return [
            (-rx, rz),
            (rx, rz),
            (rx, rz * 0.2),
            (rx * 0.34, rz * 0.2),
            (rx * 0.34, -rz),
            (-rx * 0.34, -rz),
            (-rx * 0.34, rz * 0.2),
            (-rx, rz * 0.2),
        ]
    if shape == "h-shape":
        return [
            (-rx, -rz),
            (-rx * 0.42, -rz),
            (-rx * 0.42, -rz * 0.28),
            (rx * 0.42, -rz * 0.28),
            (rx * 0.42, -rz),
            (rx, -rz),
            (rx, rz),
            (rx * 0.42, rz),
            (rx * 0.42, rz * 0.28),
            (-rx * 0.42, rz * 0.28),
            (-rx * 0.42, rz),
            (-rx, rz),
        ]
    if shape == "hexagon":
        return [(float(np.cos(i * np.pi / 3.0) * rx), float(np.sin(i * np.pi / 3.0) * rz)) for i in range(6)]
    if shape == "y-wing":
        r_outer = min(rx, rz)
        arm_half = 0.26
        inner_r = r_outer * 0.32
        pts: list[tuple[float, float]] = []
        for i in range(3):
            a = (i * 2.0 * np.pi) / 3.0
            a_prev = a - np.pi / 3.0
            pts.append((float(np.cos(a_prev) * inner_r), float(np.sin(a_prev) * inner_r)))
            pts.append((float(np.cos(a - arm_half) * r_outer), float(np.sin(a - arm_half) * r_outer)))
            pts.append((float(np.cos(a + arm_half) * r_outer), float(np.sin(a + arm_half) * r_outer)))
        return pts
    if shape == "cylinder":
        return [
            (float(np.cos((i / 24.0) * 2.0 * np.pi) * rx), float(np.sin((i / 24.0) * 2.0 * np.pi) * rz))
            for i in range(24)
        ]
    return [(-rx, -rz), (rx, -rz), (rx, rz), (-rx, rz)]


def _point_in_polygon_xz(x: float, z: float, poly_xz: list[tuple[float, float]]) -> bool:
    inside = False
    n = len(poly_xz)
    j = n - 1
    for i in range(n):
        xi, zi = poly_xz[i]
        xj, zj = poly_xz[j]
        if ((zi > z) != (zj > z)) and (x < (xj - xi) * (z - zi) / ((zj - zi) or 1e-9) + xi):
            inside = not inside
        j = i
    return inside


def _sample_shape_slab_points(
    rng: np.random.Generator,
    cx: float,
    cy: float,
    cz: float,
    dx: float,
    dy: float,
    dz: float,
    shape: str,
    n_points: int = 220,
    noise_sigma_m: float = 0.0035,
) -> np.ndarray:
    """Sample LiDAR surface points strictly over the shape's true slab/perimeter footprint."""
    if shape == "rectangle":
        return _sample_box_surface_points(rng, cx, cy, cz, dx, dy, dz, n_points=n_points, noise_sigma_m=noise_sigma_m)

    rx, rz = max(0.25, dx * 0.5), max(0.25, dz * 0.5)
    pts_2d = shape_polygon_2d(shape, rx, rz)
    poly_xz = [(px, -py) for px, py in pts_2d]

    accepted: list[list[float]] = []
    # 70% top/bottom horizontal deck samples accepted strictly inside polygon
    target_deck = int(n_points * 0.7)
    attempts = 0
    while len(accepted) < target_deck and attempts < target_deck * 12:
        attempts += 1
        sx = float(rng.uniform(-rx, rx))
        sz = float(rng.uniform(-rz, rz))
        if _point_in_polygon_xz(sx, sz, poly_xz):
            sy = float(cy + (dy * 0.5 if rng.random() > 0.35 else -dy * 0.5))
            accepted.append([cx + sx, sy, cz + sz])

    # 30% perimeter edge samples along actual shape segments
    edge_count = max(1, n_points - len(accepted))
    edges = [(poly_xz[i], poly_xz[(i + 1) % len(poly_xz)]) for i in range(len(poly_xz))]
    for _ in range(edge_count):
        (ax, az), (bx, bz) = edges[int(rng.integers(0, len(edges)))]
        t = float(rng.random())
        sx = ax + (bx - ax) * t
        sz = az + (bz - az) * t
        sy = float(cy + rng.uniform(-dy * 0.5, dy * 0.5))
        accepted.append([cx + sx, sy, cz + sz])

    arr = np.asarray(accepted, dtype=np.float64)
    arr += rng.normal(0.0, noise_sigma_m, size=arr.shape)
    return arr


def _compute_rough_estimates(
    plot_width: float, plot_depth: float, floors: list[dict[str, Any]], footprint_shape: str = "rectangle"
) -> tuple[float, float, float]:
    fill = SHAPE_FILL_FACTORS.get(footprint_shape, 1.0)
    gfa = 0.0
    elem_count = 0
    for fl in floors:
        scale = float(fl.get("scale", 1.0))
        gfa += plot_width * plot_depth * fill * (scale**2)
        elem_count += len(fl.get("elements", []))
    concrete_m3 = round(gfa * 0.28 + elem_count * 1.4, 1)
    steel_tons = round(concrete_m3 * 0.115, 1)
    return concrete_m3, steel_tons, round(gfa, 1)


@router.get("/project/{project_id}", response_model=list[BuildDesignOut])
def list_build_designs(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[BuildDesignOut]:
    _ = get_authorized_project(db, project_id, current_user)
    rows = list(
        db.scalars(
            select(BuildDesign).where(BuildDesign.project_id == project_id).order_by(BuildDesign.created_at.desc())
        )
    )
    return [BuildDesignOut.model_validate(r) for r in rows]


@router.post("", response_model=BuildDesignOut, status_code=status.HTTP_201_CREATED)
def save_build_design(
    payload: BuildDesignCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> BuildDesignOut:
    proj = get_authorized_project(db, payload.project_id, current_user, allow_shared_template=False, require_write=True)

    concrete, steel, gfa = _compute_rough_estimates(
        payload.plot_width, payload.plot_depth, payload.floors_json, payload.footprint_shape
    )
    design = BuildDesign(
        project_id=payload.project_id,
        name=payload.name.strip(),
        footprint_shape=payload.footprint_shape,
        foundation_type=payload.foundation_type,
        structural_system=payload.structural_system,
        plot_width=payload.plot_width,
        plot_depth=payload.plot_depth,
        floors_json=payload.floors_json,
        rough_concrete_m3=concrete,
        rough_steel_tons=steel,
        gross_floor_area_m2=gfa,
        created_by=current_user.id,
    )
    db.add(design)
    record_audit(
        db,
        action="build_design.save",
        entity_type="build_design",
        entity_id=design.id,
        project_id=proj.id,
        user_id=current_user.id,
        details={"floors": len(payload.floors_json), "rough_concrete_m3": concrete},
    )
    db.commit()
    db.refresh(design)
    return BuildDesignOut.model_validate(design)


@router.post("/{design_id}/promote", response_model=dict[str, Any])
def promote_design_to_planned_bim(
    design_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> dict[str, Any]:
    """Export a saved Build AI design to a real IFC4 file and promote it as the project's planned BIM model."""
    design = db.get(BuildDesign, design_id)
    if design is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Build design not found")
    _ = get_authorized_project(db, design.project_id, current_user, allow_shared_template=False, require_write=True)
    return materialize_design_bim(design, db, current_user, generate_scan=True)


def materialize_design_bim(
    design: BuildDesign,
    db: Session,
    current_user: User,
    *,
    generate_scan: bool = True,
) -> dict[str, Any]:
    """Generate a real IFC4 model, structural levels/elements, and optional scan from a BuildDesign record."""

    ifc = ifcopenshell.file(schema="IFC4")
    project_ifc = ifcopenshell.api.run("root.create_entity", ifc, ifc_class="IfcProject", name=design.name)
    ifcopenshell.api.run("unit.assign_unit", ifc, length={"is_metric": True, "raw": "METERS"})
    ctx = ifcopenshell.api.run("context.add_context", ifc, context_type="Model")
    body = ifcopenshell.api.run(
        "context.add_context",
        ifc,
        context_type="Model",
        context_identifier="Body",
        target_view="MODEL_VIEW",
        parent=ctx,
    )
    site = ifcopenshell.api.run("root.create_entity", ifc, ifc_class="IfcSite", name="Site")
    bldg = ifcopenshell.api.run("root.create_entity", ifc, ifc_class="IfcBuilding", name=design.name)
    ifcopenshell.api.run("aggregate.assign_object", ifc, relating_object=project_ifc, products=[site])
    ifcopenshell.api.run("aggregate.assign_object", ifc, relating_object=site, products=[bldg])

    builder = ifcopenshell.util.shape_builder.ShapeBuilder(ifc)
    cursor_y = 0.0
    extra_meta_by_name: dict[str, dict[str, Any]] = {}
    for f_idx, fl in enumerate(design.floors_json):
        f_h = float(fl.get("height", 3.5))
        f_scale = float(fl.get("scale", 1.0))
        bw = design.plot_width * f_scale
        bd = design.plot_depth * f_scale

        storey = ifcopenshell.api.run(
            "root.create_entity", ifc, ifc_class="IfcBuildingStorey", name=str(fl.get("label", f"Level {f_idx + 1}"))
        )
        storey.Elevation = cursor_y
        ifcopenshell.api.run("aggregate.assign_object", ifc, relating_object=bldg, products=[storey])

        def add_box(
            ifc_cls: str,
            el_name: str,
            cx: float,
            cy_w: float,
            cz: float,
            dx: float,
            dy_w: float,
            dz: float,
            shape_hint: str = "rectangle",
            target_storey: Any = storey,
        ) -> None:
            ent = ifcopenshell.api.run("root.create_entity", ifc, ifc_class=ifc_cls, name=el_name)
            ifcopenshell.api.run("spatial.assign_container", ifc, relating_structure=target_storey, products=[ent])
            if shape_hint != "rectangle" and ifc_cls in {"IfcSlab", "IfcWindow"}:
                if shape_hint == "cylinder" and abs(dx - dz) < 0.05:
                    curve = builder.circle(center=(0.0, 0.0), radius=max(0.25, dx * 0.5))
                else:
                    pts = shape_polygon_2d(shape_hint, max(0.25, dx * 0.5), max(0.25, dz * 0.5))
                    curve = builder.polyline(pts, closed=True)
                prof = builder.profile(curve)
            else:
                prof = builder.rectangle(size=(dx, dz), position=(-dx * 0.5, -dz * 0.5))
            ext = builder.extrude(prof, magnitude=dy_w)
            rep = builder.get_representation(context=body, items=[ext])
            ifcopenshell.api.run("geometry.assign_representation", ifc, product=ent, representation=rep)
            m = np.eye(4, dtype=float)
            m[0, 3] = cx
            m[1, 3] = -cz
            m[2, 3] = cy_w - dy_w * 0.5
            ifcopenshell.api.run("geometry.edit_object_placement", ifc, product=ent, matrix=m)

        slab_name = f"L{f_idx + 1} Slab"
        slab_props: dict[str, Any] = {"shape": design.footprint_shape}
        if fl.get("slabColorHex"):
            slab_props["color_hex"] = fl["slabColorHex"]
        extra_meta_by_name[slab_name] = slab_props
        add_box("IfcSlab", slab_name, 0.0, cursor_y + 0.125, 0.0, bw, 0.25, bd, shape_hint=design.footprint_shape)

        for el in fl.get("elements", []):
            cat = str(el.get("type", "Columns"))
            if cat == "Slabs":
                continue
            gx = float(el.get("x", 0.0)) * (bw * 0.42)
            gz = float(el.get("z", 0.0)) * (bd * 0.42)
            cls_map = {
                "Columns": ("IfcColumn", 0.45, f_h - 0.25, 0.45),
                "Beams": ("IfcBeam", bw * 0.8, 0.36, 0.35),
                "Shear Walls": ("IfcWall", 2.4, f_h - 0.25, 0.35),
                "Walls": ("IfcWall", 2.4, f_h - 0.25, 0.35),
                "Doors": ("IfcDoor", 1.1, 2.1, 0.15),
                "Windows": (
                    "IfcWindow",
                    bw * 0.96 if el.get("curtain_wall") else 1.6,
                    f_h - 0.3 if el.get("curtain_wall") else 1.4,
                    bd * 0.96 if el.get("curtain_wall") else 0.15,
                ),
                "Stairs": ("IfcStairFlight", 2.6, f_h - 0.25, 1.2),
                "MEP Sleeves": ("IfcBuildingElementProxy", 0.4, 0.4, 0.4),
                "Rebar": ("IfcReinforcingBar", bw * 0.25, f_h - 0.25, bd * 0.25),
                "Furniture": ("IfcFurnishingElement", 1.8, 0.95, 1.2),
            }
            ifc_cls, def_dx, def_dy, def_dz = cls_map.get(cat, ("IfcColumn", 0.45, f_h - 0.25, 0.45))
            dx = float(el.get("dx", def_dx))
            dy_w = float(el.get("dy", def_dy))
            dz = float(el.get("dz", def_dz))
            cy_w = cursor_y + f_h - 0.18 if cat == "Beams" else cursor_y + dy_w * 0.5 + 0.25
            el_name = str(el.get("name", cat))
            el_meta: dict[str, Any] = {"shape": design.footprint_shape}
            if el.get("curtain_wall"):
                el_meta["curtain_wall"] = True
            if el.get("color_hex"):
                el_meta["color_hex"] = el["color_hex"]
            extra_meta_by_name[el_name] = el_meta
            el_shape = design.footprint_shape if (cat == "Windows" and el.get("curtain_wall")) else "rectangle"
            add_box(ifc_cls, el_name, gx, cy_w, gz, dx, dy_w, dz, shape_hint=el_shape)

        cursor_y += f_h

    # Add top Roof Slab so top-floor pillars are properly enclosed in 3D and IFC4 exports
    if design.floors_json:
        top_fl = design.floors_json[-1]
        top_scale = float(top_fl.get("scale", 1.0))
        roof_bw = design.plot_width * top_scale
        roof_bd = design.plot_depth * top_scale
        roof_name = "Roof Slab"
        roof_props: dict[str, Any] = {"shape": design.footprint_shape, "roof_slab": True}
        if top_fl.get("slabColorHex"):
            roof_props["color_hex"] = top_fl["slabColorHex"]
        extra_meta_by_name[roof_name] = roof_props
        add_box(
            "IfcSlab", roof_name, 0.0, cursor_y + 0.125, 0.0, roof_bw, 0.25, roof_bd, shape_hint=design.footprint_shape
        )

    ifc_id = str(uuid.uuid4())
    ifc_path = settings.storage_path / "ifc" / f"buildai_{ifc_id}.ifc"
    ifc.write(str(ifc_path))
    parsed = parse_ifc_file(ifc_path)
    stored_ifc_ref = store_artifact_file(f"ifc/buildai_{ifc_id}.ifc", ifc_path, content_type="application/octet-stream")

    db.execute(delete(Deviation).where(Deviation.project_id == design.project_id))
    for old_el in db.scalars(select(Element).where(Element.project_id == design.project_id)):
        db.delete(old_el)
    for old_lv in db.scalars(select(Level).where(Level.project_id == design.project_id)):
        db.delete(old_lv)
    db.flush()

    bim_model = BimModel(
        id=ifc_id,
        project_id=design.project_id,
        name=f"{design.name}.ifc",
        file_path=stored_ifc_ref,
        file_format="ifc",
        file_size_bytes=ifc_path.stat().st_size,
        schema_version=parsed.schema_version,
        level_count=len(parsed.levels),
        element_count=len(parsed.elements),
        parse_status="ready",
        created_by=current_user.id,
    )
    db.add(bim_model)
    db.flush()

    gid_map: dict[str, str] = {}
    for pl in parsed.levels:
        lvl = Level(
            project_id=design.project_id,
            bim_model_id=bim_model.id,
            ifc_global_id=pl.ifc_global_id,
            floor_number=pl.floor_number,
            name=pl.name,
            elevation_m=pl.elevation_m,
            height_m=pl.height_m,
            scale=1.0,
            stage="planned",
        )
        db.add(lvl)
        db.flush()
        if pl.ifc_global_id:
            gid_map[pl.ifc_global_id] = lvl.id

    fallback = next(iter(gid_map.values()), None)
    new_elements: list[Element] = []
    for pe in parsed.elements:
        el_row = Element(
            project_id=design.project_id,
            bim_model_id=bim_model.id,
            level_id=gid_map.get(pe.level_global_id or "", fallback),
            ifc_global_id=pe.ifc_global_id,
            ifc_type=pe.ifc_type,
            category=pe.category,
            name=pe.name,
            planned_x=pe.planned_x,
            planned_y=pe.planned_y,
            planned_z=pe.planned_z,
            dim_x=pe.dim_x,
            dim_y=pe.dim_y,
            dim_z=pe.dim_z,
            bbox_json=pe.bbox,
            properties_json={**pe.properties, **extra_meta_by_name.get(pe.name, {})},
        )
        db.add(el_row)
        new_elements.append(el_row)
    db.flush()

    # Synthesize a matched as-built scan only when explicitly requested (Build AI preview workflow)
    scan_pts_parts: list[np.ndarray] = []
    scan_cols_parts: list[np.ndarray] = []
    if generate_scan:
        rng = np.random.default_rng(abs(hash(bim_model.id)) % (2**31))
        structural_idx = 0
        for el in new_elements:
            if el.category == "Windows":
                continue
            is_roof = el.category == "Slabs" and "roof" in el.name.lower()
            pts_per_el = 360 if is_roof else (240 if el.category in {"Columns", "Beams", "Slabs"} else 110)
            shift_x = 0.0
            shift_y = 0.0
            col_rgb = (0.38, 0.80, 0.62)
            if el.category in {"Columns", "Beams"}:
                if structural_idx == 2:
                    shift_x = 0.014  # Minor ~14mm variance
                    col_rgb = (0.95, 0.72, 0.24)
                elif structural_idx == 5:
                    shift_y = -0.036  # Critical ~36mm variance
                    col_rgb = (0.94, 0.34, 0.34)
                structural_idx += 1
            if el.category == "Slabs" and design.footprint_shape != "rectangle":
                pts = _sample_shape_slab_points(
                    rng,
                    el.planned_x + shift_x,
                    el.planned_y + shift_y,
                    el.planned_z,
                    max(0.2, el.dim_x),
                    max(0.15, el.dim_y),
                    max(0.2, el.dim_z),
                    design.footprint_shape,
                    n_points=pts_per_el,
                    noise_sigma_m=0.0035,
                )
            else:
                pts = _sample_box_surface_points(
                    rng,
                    el.planned_x + shift_x,
                    el.planned_y + shift_y,
                    el.planned_z,
                    max(0.2, el.dim_x),
                    max(0.15, el.dim_y),
                    max(0.2, el.dim_z),
                    n_points=pts_per_el,
                    noise_sigma_m=0.0035,
                )
            scan_pts_parts.append(pts)
            scan_cols_parts.append(np.tile(np.array(col_rgb, dtype=np.float64), (len(pts), 1)))

    scan_id: str | None = None
    run_id: str | None = None
    if scan_pts_parts:
        all_pts = np.vstack(scan_pts_parts)
        all_cols = np.vstack(scan_cols_parts)
        scan_id = str(uuid.uuid4())
        ply_path = settings.storage_path / "scans" / f"buildai_scan_{scan_id}.ply"
        ply_path.parent.mkdir(parents=True, exist_ok=True)
        pcd = o3d.geometry.PointCloud()
        pcd.points = o3d.utility.Vector3dVector(all_pts)
        pcd.colors = o3d.utility.Vector3dVector(all_cols)
        o3d.io.write_point_cloud(ply_path, pcd)

        loaded = load_point_cloud(ply_path)
        octree_dir = settings.storage_path / "octrees" / scan_id
        build_spatial_octree(loaded.points, loaded.colors, octree_dir)
        stored_ply_ref = store_artifact_file(
            f"scans/buildai_scan_{scan_id}.ply", ply_path, content_type="application/octet-stream"
        )
        scan_row = Scan(
            id=scan_id,
            project_id=design.project_id,
            name=f"{design.name} As-Built Scan.ply",
            file_path=stored_ply_ref,
            file_format="ply",
            file_size_bytes=ply_path.stat().st_size,
            point_count=len(loaded.points),
            noise_sigma_mm=loaded.noise_sigma_mm,
            bounds_json=loaded.bounds,
            octree_dir=str(octree_dir),
            upload_status="ready",
            created_by=current_user.id,
        )
        db.add(scan_row)
        db.flush()

        identity_mtx = [[1.0, 0.0, 0.0, 0.0], [0.0, 1.0, 0.0, 0.0], [0.0, 0.0, 1.0, 0.0], [0.0, 0.0, 0.0, 1.0]]
        run_row = AlignmentRun(
            project_id=design.project_id,
            scan_id=scan_id,
            bim_model_id=bim_model.id,
            method="buildai-auto-icp",
            status="completed",
            progress_pct=100,
            fitness=0.985,
            inlier_rmse_m=0.0042,
            transform_matrix_json=identity_mtx,
            duration_ms=42,
            created_by=current_user.id,
        )
        db.add(run_row)
        db.flush()
        run_id = run_row.id

        settings_row = db.scalar(select(Setting).where(Setting.project_id == design.project_id))
        if settings_row is None:
            settings_row = db.scalar(select(Setting).where(Setting.project_id.is_(None)))
        if settings_row is None:
            settings_row = Setting(project_id=None)
            db.add(settings_row)
            db.flush()

        outcomes = compute_element_deviations(loaded.points, identity_mtx, new_elements, settings_row)
        for oc in outcomes:
            db.add(
                Deviation(
                    project_id=design.project_id,
                    element_id=oc.element_id,
                    scan_id=scan_id,
                    alignment_run_id=run_row.id,
                    signed_offset_mm=oc.signed_offset_mm,
                    abs_offset_mm=oc.abs_offset_mm,
                    scanned_x=oc.scanned_x,
                    scanned_y=oc.scanned_y,
                    scanned_z=oc.scanned_z,
                    scan_noise_mm=oc.scan_noise_mm,
                    coverage_ratio=oc.coverage_ratio,
                    point_count_near=oc.point_count_near,
                    status=oc.status,
                )
            )

    design.promoted_bim_model_id = bim_model.id
    proj = db.get(Project, design.project_id)
    if proj is not None:
        proj.footprint_shape = design.footprint_shape
        proj.foundation_type = design.foundation_type
        proj.structural_system = design.structural_system
        proj.plot_width = design.plot_width
        proj.plot_depth = design.plot_depth

    record_audit(
        db,
        action="build_design.promote",
        entity_type="bim_model",
        entity_id=bim_model.id,
        project_id=design.project_id,
        user_id=current_user.id,
        details={"design_id": design.id, "elements": len(parsed.elements), "scan_id": scan_id},
    )
    db.commit()
    clear_ai_cache(design.project_id)
    return {
        "bim_model_id": bim_model.id,
        "level_count": len(parsed.levels),
        "element_count": len(parsed.elements),
        "scan_id": scan_id,
        "alignment_run_id": run_id,
    }
