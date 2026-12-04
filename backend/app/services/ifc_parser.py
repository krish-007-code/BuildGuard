from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any, cast

import ifcopenshell
import ifcopenshell.geom
import ifcopenshell.util.element
import ifcopenshell.util.placement
import ifcopenshell.util.unit
import numpy as np

IFC_CATEGORY_MAP: dict[str, str] = {
    "IfcColumn": "Columns",
    "IfcBeam": "Beams",
    "IfcMember": "Beams",
    "IfcSlab": "Slabs",
    "IfcRoof": "Slabs",
    "IfcWall": "Walls",
    "IfcWallStandardCase": "Walls",
    "IfcCurtainWall": "Walls",
    "IfcDoor": "Doors",
    "IfcWindow": "Windows",
    "IfcStair": "Stairs",
    "IfcStairFlight": "Stairs",
    "IfcRamp": "Stairs",
    "IfcOpeningElement": "MEP Sleeves",
    "IfcFlowSegment": "MEP Sleeves",
    "IfcFlowTerminal": "MEP Sleeves",
    "IfcBuildingElementProxy": "MEP Sleeves",
    "IfcReinforcingBar": "Rebar",
    "IfcReinforcingMesh": "Rebar",
    "IfcFurnishingElement": "Furniture",
    "IfcFurniture": "Furniture",
}


@dataclass
class ParsedLevel:
    ifc_global_id: str | None
    floor_number: int
    name: str
    elevation_m: float
    height_m: float


@dataclass
class ParsedElement:
    ifc_global_id: str | None
    ifc_type: str
    category: str
    name: str
    level_global_id: str | None
    planned_x: float
    planned_y: float
    planned_z: float
    dim_x: float
    dim_y: float
    dim_z: float
    bbox: dict[str, float]
    properties: dict[str, Any]


@dataclass
class ParsedIfcResult:
    schema_version: str
    levels: list[ParsedLevel]
    elements: list[ParsedElement]


def _default_dims_for_category(category: str) -> tuple[float, float, float]:
    return {
        "Columns": (0.45, 3.5, 0.45),
        "Beams": (4.0, 0.45, 0.35),
        "Slabs": (12.0, 0.25, 10.0),
        "Walls": (4.0, 3.2, 0.25),
        "Doors": (1.0, 2.1, 0.12),
        "Windows": (1.6, 1.4, 0.12),
        "Stairs": (3.2, 3.5, 1.4),
        "MEP Sleeves": (0.35, 0.35, 0.35),
        "Rebar": (0.15, 3.2, 0.15),
    }.get(category, (0.5, 0.5, 0.5))


def parse_ifc_file(file_path: Path) -> ParsedIfcResult:
    """Parse an IFC file using IfcOpenShell into world Y-up coordinates (meters)."""
    ifc = ifcopenshell.open(str(file_path))
    unit_scale = float(ifcopenshell.util.unit.calculate_unit_scale(ifc) or 1.0)

    storeys = list(ifc.by_type("IfcBuildingStorey"))
    storeys.sort(key=lambda s: float(getattr(s, "Elevation", 0.0) or 0.0))

    parsed_levels: list[ParsedLevel] = []
    for idx, storey in enumerate(storeys):
        elev_m = float(getattr(storey, "Elevation", 0.0) or 0.0) * unit_scale
        next_elev_m = (
            float(getattr(storeys[idx + 1], "Elevation", 0.0) or 0.0) * unit_scale
            if idx + 1 < len(storeys)
            else elev_m + 3.5
        )
        height_m = max(2.4, round(next_elev_m - elev_m, 3))
        parsed_levels.append(
            ParsedLevel(
                ifc_global_id=getattr(storey, "GlobalId", None),
                floor_number=idx + 1,
                name=str(getattr(storey, "Name", None) or f"Level {idx + 1}"),
                elevation_m=round(elev_m, 4),
                height_m=height_m,
            )
        )

    geom_settings = ifcopenshell.geom.settings()
    geom_settings.set("use-world-coords", True)

    parsed_elements: list[ParsedElement] = []
    seen_ids: set[str] = set()

    for ifc_class, category in IFC_CATEGORY_MAP.items():
        for raw_prod in ifc.by_type(ifc_class):
            prod = cast(ifcopenshell.entity_instance, raw_prod)
            gid = str(getattr(prod, "GlobalId", "") or "")
            if gid and gid in seen_ids:
                continue
            if gid:
                seen_ids.add(gid)

            if ifc_class == "IfcBuildingElementProxy":
                pname = str(getattr(prod, "Name", "") or "").lower()
                ptype = str(getattr(prod, "ObjectType", "") or "").lower()
                if "rebar" in pname or "rebar" in ptype:
                    eff_category = "Rebar"
                elif "stair" in pname or "stair" in ptype:
                    eff_category = "Stairs"
                else:
                    eff_category = "MEP Sleeves"
            else:
                eff_category = category

            storey_obj = ifcopenshell.util.element.get_container(prod)
            level_gid = (
                str(getattr(storey_obj, "GlobalId", ""))
                if storey_obj and storey_obj.is_a("IfcBuildingStorey")
                else None
            )

            # Extract mesh bounding box via IfcOpenShell geometry engine when available
            cx = cy = cz = 0.0
            dx, dy, dz = _default_dims_for_category(eff_category)
            bbox: dict[str, float] = {}
            got_geom = False

            try:
                shape = cast(Any, ifcopenshell.geom.create_shape(geom_settings, prod))
                verts = np.asarray(shape.geometry.verts, dtype=np.float64).reshape(-1, 3)
                if len(verts) >= 3:
                    # Convert IFC Z-up (x, y, z) -> Three.js Y-up (x, z, -y)
                    world_verts = np.column_stack([verts[:, 0], verts[:, 2], -verts[:, 1]])
                    vmin = world_verts.min(axis=0)
                    vmax = world_verts.max(axis=0)
                    center = (vmin + vmax) * 0.5
                    ext = np.maximum(vmax - vmin, 0.05)
                    cx, cy, cz = float(center[0]), float(center[1]), float(center[2])
                    dx, dy, dz = float(ext[0]), float(ext[1]), float(ext[2])
                    bbox = {
                        "min_x": round(float(vmin[0]), 5),
                        "min_y": round(float(vmin[1]), 5),
                        "min_z": round(float(vmin[2]), 5),
                        "max_x": round(float(vmax[0]), 5),
                        "max_y": round(float(vmax[1]), 5),
                        "max_z": round(float(vmax[2]), 5),
                    }
                    got_geom = True
            except Exception:
                got_geom = False

            if not got_geom:
                try:
                    mat = ifcopenshell.util.placement.get_local_placement(prod.ObjectPlacement)
                    px = float(mat[0][3]) * unit_scale
                    py_ifc = float(mat[1][3]) * unit_scale
                    pz_ifc = float(mat[2][3]) * unit_scale
                    cx, cy, cz = px, pz_ifc + dy * 0.5, -py_ifc
                except Exception:
                    pass
                bbox = {
                    "min_x": round(cx - dx * 0.5, 5),
                    "min_y": round(cy - dy * 0.5, 5),
                    "min_z": round(cz - dz * 0.5, 5),
                    "max_x": round(cx + dx * 0.5, 5),
                    "max_y": round(cy + dy * 0.5, 5),
                    "max_z": round(cz + dz * 0.5, 5),
                }

            psets = ifcopenshell.util.element.get_psets(prod)
            clean_props: dict[str, Any] = {}
            for pset_name, pset_vals in psets.items():
                if isinstance(pset_vals, dict):
                    clean_props[str(pset_name)] = {
                        str(k): v
                        for k, v in pset_vals.items()
                        if k != "id" and isinstance(v, (str, int, float, bool))
                    }

            parsed_elements.append(
                ParsedElement(
                    ifc_global_id=gid or None,
                    ifc_type=prod.is_a(),
                    category=eff_category,
                    name=str(getattr(prod, "Name", None) or f"{eff_category} {gid[:6]}"),
                    level_global_id=level_gid,
                    planned_x=round(cx, 5),
                    planned_y=round(cy, 5),
                    planned_z=round(cz, 5),
                    dim_x=round(dx, 5),
                    dim_y=round(dy, 5),
                    dim_z=round(dz, 5),
                    bbox=bbox,
                    properties=clean_props,
                )
            )

    return ParsedIfcResult(
        schema_version=str(ifc.schema),
        levels=parsed_levels,
        elements=parsed_elements,
    )
