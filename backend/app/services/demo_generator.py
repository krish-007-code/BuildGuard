from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import cast

import ifcopenshell
import ifcopenshell.api
import numpy as np
import open3d as o3d


@dataclass
class DemoBenchmarkFiles:
    ifc_path: Path
    ply_path: Path
    truth_summary: dict[str, str]


def _add_box_element(
    ifc: ifcopenshell.file,
    body_ctx: ifcopenshell.entity_instance,
    storey: ifcopenshell.entity_instance,
    ifc_class: str,
    name: str,
    cx: float,
    cy_ifc: float,
    z_base_ifc: float,
    dx: float,
    dy_ifc: float,
    dz_ifc: float,
) -> ifcopenshell.entity_instance:
    elem = ifcopenshell.api.run("root.create_entity", ifc, ifc_class=ifc_class, name=name)
    ifcopenshell.api.run("spatial.assign_container", ifc, relating_structure=storey, products=[elem])

    builder = ifcopenshell.util.shape_builder.ShapeBuilder(ifc)
    rect = builder.rectangle(size=(dx, dy_ifc), position=(-dx * 0.5, -dy_ifc * 0.5))
    ext = builder.extrude(rect, magnitude=dz_ifc)
    rep = builder.get_representation(context=body_ctx, items=[ext])
    ifcopenshell.api.run("geometry.assign_representation", ifc, product=elem, representation=rep)

    mat = np.eye(4, dtype=float)
    mat[0, 3] = cx
    mat[1, 3] = cy_ifc
    mat[2, 3] = z_base_ifc
    ifcopenshell.api.run("geometry.edit_object_placement", ifc, product=elem, matrix=mat)
    return cast(ifcopenshell.entity_instance, elem)


def _sample_box_surface_points(
    rng: np.random.Generator,
    cx: float,
    cy_world: float,
    cz: float,
    dx: float,
    dy_world: float,
    dz: float,
    n_points: int,
    noise_sigma_m: float,
) -> np.ndarray:
    """Sample points uniformly across all 6 faces of an axis-aligned box in Three.js Y-up coords."""
    hx, hy, hz = dx * 0.5, dy_world * 0.5, dz * 0.5
    areas = np.array([dy_world * dz, dy_world * dz, dx * dz, dx * dz, dx * dy_world, dx * dy_world])
    probs = areas / areas.sum()
    faces = rng.choice(6, size=n_points, p=probs)
    pts = np.zeros((n_points, 3), dtype=np.float64)
    u = rng.uniform(-1.0, 1.0, size=n_points)
    v = rng.uniform(-1.0, 1.0, size=n_points)

    for idx in range(n_points):
        f = faces[idx]
        if f == 0:
            pts[idx] = [cx + hx, cy_world + u[idx] * hy, cz + v[idx] * hz]
        elif f == 1:
            pts[idx] = [cx - hx, cy_world + u[idx] * hy, cz + v[idx] * hz]
        elif f == 2:
            pts[idx] = [cx + u[idx] * hx, cy_world + hy, cz + v[idx] * hz]
        elif f == 3:
            pts[idx] = [cx + u[idx] * hx, cy_world - hy, cz + v[idx] * hz]
        elif f == 4:
            pts[idx] = [cx + u[idx] * hx, cy_world + v[idx] * hy, cz + hz]
        else:
            pts[idx] = [cx + u[idx] * hx, cy_world + v[idx] * hy, cz - hz]

    if noise_sigma_m > 0:
        pts += rng.normal(0.0, noise_sigma_m, size=pts.shape)
    return pts


def generate_benchmark_building(output_dir: Path, seed: int = 42) -> DemoBenchmarkFiles:
    """
    Generate a 5-floor fictional IFC building and a noisy PLY scan with 4 injected ground-truth errors:
      1. L2 Column C-NE shifted +55 mm along +X
      2. L3 Beam B-North lowered -24 mm along -Y (vertical)
      3. L1 MEP Sleeve S-1 omitted (missing) while surrounding slab is well-scanned
      4. L4 Wall W-West heavily occluded (sparse points -> uncertain)
    """
    import ifcopenshell.util.shape_builder

    output_dir.mkdir(parents=True, exist_ok=True)
    ifc_path = output_dir / "meridian_benchmark_5f.ifc"
    ply_path = output_dir / "meridian_benchmark_scan.ply"

    ifc = ifcopenshell.file(schema="IFC4")
    project = ifcopenshell.api.run("root.create_entity", ifc, ifc_class="IfcProject", name="Meridian Benchmark 5F")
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
    site = ifcopenshell.api.run("root.create_entity", ifc, ifc_class="IfcSite", name="Benchmark Site")
    bldg = ifcopenshell.api.run("root.create_entity", ifc, ifc_class="IfcBuilding", name="Meridian 5F")
    ifcopenshell.api.run("aggregate.assign_object", ifc, relating_object=project, products=[site])
    ifcopenshell.api.run("aggregate.assign_object", ifc, relating_object=site, products=[bldg])

    rng = np.random.default_rng(seed)
    all_scan_pts: list[np.ndarray] = []
    all_scan_cols: list[np.ndarray] = []
    floor_h = 3.5

    def add_element_and_scan(
        storey: ifcopenshell.entity_instance,
        ifc_class: str,
        name: str,
        cx: float,
        cy_world: float,
        cz: float,
        dx: float,
        dy_world: float,
        dz: float,
        rgb: tuple[float, float, float],
        pts_count: int = 900,
        shift_scan: tuple[float, float, float] = (0.0, 0.0, 0.0),
        omit_scan: bool = False,
        occlude_scan: bool = False,
    ) -> None:
        # World Y-up (cx, cy_world, cz) -> IFC Z-up (cx, -cz, cy_world - dy_world*0.5)
        cy_ifc = -cz
        z_base_ifc = cy_world - dy_world * 0.5
        _add_box_element(ifc, body, storey, ifc_class, name, cx, cy_ifc, z_base_ifc, dx, dz, dy_world)

        if omit_scan:
            return
        if occlude_scan:
            # Sparse noisy hits in occluded pocket -> insufficient coverage -> uncertain
            sparse = _sample_box_surface_points(
                rng, cx, cy_world, cz, dx, dy_world, dz, n_points=6, noise_sigma_m=0.045
            )
            all_scan_pts.append(sparse)
            all_scan_cols.append(np.tile(np.array(rgb), (len(sparse), 1)))
            return

        sc_pts = _sample_box_surface_points(
            rng,
            cx + shift_scan[0],
            cy_world + shift_scan[1],
            cz + shift_scan[2],
            dx,
            dy_world,
            dz,
            n_points=pts_count,
            noise_sigma_m=0.002,
        )
        all_scan_pts.append(sc_pts)
        all_scan_cols.append(np.tile(np.array(rgb), (len(sc_pts), 1)))

    for f_idx in range(5):
        elev = f_idx * floor_h
        storey = ifcopenshell.api.run(
            "root.create_entity", ifc, ifc_class="IfcBuildingStorey", name=f"Level {f_idx + 1}"
        )
        storey.Elevation = elev
        ifcopenshell.api.run("aggregate.assign_object", ifc, relating_object=bldg, products=[storey])

        # Structural Slab
        add_element_and_scan(
            storey,
            "IfcSlab",
            f"L{f_idx + 1} Slab",
            0.0,
            elev + 0.125,
            0.0,
            12.0,
            0.25,
            10.0,
            rgb=(0.55, 0.62, 0.70),
            pts_count=2600,
        )

        # 4 Corner Columns
        for tag, col_x, col_z in [("NW", -5.0, -4.0), ("NE", 5.0, -4.0), ("SW", -5.0, 4.0), ("SE", 5.0, 4.0)]:
            shift = (0.055, 0.0, 0.0) if (f_idx == 1 and tag == "NE") else (0.0, 0.0, 0.0)
            add_element_and_scan(
                storey,
                "IfcColumn",
                f"L{f_idx + 1} Column C-{tag}",
                col_x,
                elev + floor_h * 0.5,
                col_z,
                0.48,
                floor_h - 0.25,
                0.48,
                rgb=(0.45, 0.55, 0.68),
                pts_count=1100,
                shift_scan=shift,
            )

        # North & South Perimeter Beams (L3 Beam B-North lowered by 24 mm)
        beam_drop = (0.0, -0.024, 0.0) if f_idx == 2 else (0.0, 0.0, 0.0)
        add_element_and_scan(
            storey,
            "IfcBeam",
            f"L{f_idx + 1} Beam B-North",
            0.0,
            elev + floor_h - 0.25,
            -4.0,
            9.5,
            0.45,
            0.35,
            rgb=(0.38, 0.48, 0.60),
            pts_count=1200,
            shift_scan=beam_drop,
        )
        add_element_and_scan(
            storey,
            "IfcBeam",
            f"L{f_idx + 1} Beam B-South",
            0.0,
            elev + floor_h - 0.25,
            4.0,
            9.5,
            0.45,
            0.35,
            rgb=(0.38, 0.48, 0.60),
            pts_count=1200,
        )

        # West Shear Wall (L4 Wall W-West heavily occluded -> uncertain)
        add_element_and_scan(
            storey,
            "IfcWall",
            f"L{f_idx + 1} Wall W-West",
            -5.0,
            elev + floor_h * 0.5,
            0.0,
            0.28,
            floor_h - 0.25,
            6.5,
            rgb=(0.75, 0.78, 0.82),
            pts_count=1400,
            occlude_scan=(f_idx == 3),
        )

        # East Wall with Window & Door on Level 1
        if f_idx == 0:
            add_element_and_scan(
                storey,
                "IfcDoor",
                "L1 Main Entry Door",
                0.0,
                elev + 1.15,
                4.0,
                1.2,
                2.1,
                0.15,
                rgb=(0.72, 0.45, 0.20),
                pts_count=550,
            )
            add_element_and_scan(
                storey,
                "IfcBuildingElementProxy",
                "L1 MEP Sleeve S-1",
                2.2,
                elev + 0.35,
                1.5,
                0.42,
                0.45,
                0.42,
                rgb=(0.15, 0.70, 0.90),
                pts_count=450,
                omit_scan=True,
            )
        else:
            add_element_and_scan(
                storey,
                "IfcWindow",
                f"L{f_idx + 1} Curtain Window",
                5.0,
                elev + 1.75,
                0.0,
                0.16,
                1.5,
                2.4,
                rgb=(0.25, 0.75, 0.95),
                pts_count=600,
            )

        # Stair Flight & Rebar Cage
        add_element_and_scan(
            storey,
            "IfcStairFlight",
            f"L{f_idx + 1} Core Stair",
            -1.8,
            elev + floor_h * 0.5,
            -1.2,
            2.6,
            floor_h - 0.25,
            1.2,
            rgb=(0.55, 0.52, 0.48),
            pts_count=700,
        )
        add_element_and_scan(
            storey,
            "IfcReinforcingBar",
            f"L{f_idx + 1} Core Rebar Cage",
            1.8,
            elev + floor_h * 0.5,
            -1.2,
            0.35,
            floor_h - 0.25,
            0.35,
            rgb=(0.85, 0.52, 0.15),
            pts_count=500,
        )

    # Canonical top Roof Slab enclosing the 5th floor in both BIM and LiDAR scan
    add_element_and_scan(
        storey,
        "IfcSlab",
        "Roof Slab",
        0.0,
        5 * floor_h + 0.125,
        0.0,
        12.0,
        0.25,
        10.0,
        rgb=(0.55, 0.62, 0.70),
        pts_count=2600,
    )

    ifc.write(str(ifc_path))

    pts_world = np.vstack(all_scan_pts)
    cols = np.vstack(all_scan_cols)

    # Apply a mild known rigid transform (3.5 deg Y-yaw + [0.35, 0.08, -0.22] offset)
    # so Open3D FPFH + RANSAC + Point-to-Plane ICP genuinely solves the registration!
    theta = np.deg2rad(3.5)
    rot_y = np.array(
        [
            [np.cos(theta), 0.0, np.sin(theta)],
            [0.0, 1.0, 0.0],
            [-np.sin(theta), 0.0, np.cos(theta)],
        ],
        dtype=np.float64,
    )
    pts_misaligned = (pts_world @ rot_y.T) + np.array([0.35, 0.08, -0.22])

    pcd = o3d.geometry.PointCloud()
    pcd.points = o3d.utility.Vector3dVector(pts_misaligned)
    pcd.colors = o3d.utility.Vector3dVector(np.clip(cols, 0.0, 1.0))
    o3d.io.write_point_cloud(ply_path, pcd)

    return DemoBenchmarkFiles(
        ifc_path=ifc_path,
        ply_path=ply_path,
        truth_summary={
            "L2 Column C-NE": "+55.0 mm X-shift (expected critical)",
            "L3 Beam B-North": "-24.0 mm Y-drop (expected minor)",
            "L1 MEP Sleeve S-1": "omitted from scan (expected missing)",
            "L4 Wall W-West": "occluded 6 sparse pts (expected uncertain)",
        },
    )
