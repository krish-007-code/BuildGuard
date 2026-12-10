import math
from typing import TypedDict

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.security import hash_password
from app.models.entities import BimModel, Element, Level, Project, Scan, Setting, User


class DemoProjectSpec(TypedDict):
    id: str
    name: str
    category: str
    type_tag: str
    location: str
    client: str
    footprint_shape: str
    foundation_type: str
    structural_system: str
    plot_width: float
    plot_depth: float
    show_crane: bool
    floors: int
    health_score: float
    progress_4d: float


def _populate_demo_building_elements(db: Session, proj: Project, floors: int) -> None:
    shape = proj.footprint_shape or "rectangle"
    for f_idx in range(floors):
        scale = 1.0 if shape != "y-wing" else round(max(0.45, 1.0 - f_idx * 0.055), 2)
        lvl = Level(
            project_id=proj.id,
            floor_number=f_idx + 1,
            name=f"Level {f_idx + 1}",
            elevation_m=round(f_idx * 3.5, 2),
            height_m=3.5,
            scale=scale,
            stage="cured" if f_idx < floors - 1 else "poured",
        )
        db.add(lvl)
        db.flush()

        sw = round(proj.plot_width * scale, 2)
        sd = round(proj.plot_depth * scale, 2)
        db.add(
            Element(
                project_id=proj.id,
                level_id=lvl.id,
                ifc_type="IfcSlab",
                category="Slabs",
                name=f"L{f_idx + 1} Structural Slab",
                planned_x=0.0,
                planned_y=lvl.elevation_m,
                planned_z=0.0,
                dim_x=sw,
                dim_y=0.3,
                dim_z=sd,
                properties_json={"seeded_demo": True, "shape": shape},
            )
        )

        # Shape-specific columns & perimeter all-sides glass envelope
        if shape == "cylinder":
            rad_x = sw * 0.42
            rad_z = sd * 0.42
            for p_i in range(8):
                ang = (p_i / 8.0) * math.pi * 2.0
                db.add(
                    Element(
                        project_id=proj.id,
                        level_id=lvl.id,
                        ifc_type="IfcColumn",
                        category="Columns",
                        name=f"L{f_idx + 1} Ring Col {p_i + 1}",
                        planned_x=round(math.cos(ang) * rad_x, 3),
                        planned_y=lvl.elevation_m + 1.75,
                        planned_z=round(math.sin(ang) * rad_z, 3),
                        dim_x=0.45,
                        dim_y=3.5,
                        dim_z=0.45,
                        properties_json={"seeded_demo": True, "shape": shape},
                    )
                )
            db.add(
                Element(
                    project_id=proj.id,
                    level_id=lvl.id,
                    ifc_type="IfcWindow",
                    category="Windows",
                    name=f"L{f_idx + 1} 360° Glass Curtain",
                    planned_x=0.0,
                    planned_y=lvl.elevation_m + 1.75,
                    planned_z=0.0,
                    dim_x=sw * 0.96,
                    dim_y=3.2,
                    dim_z=sd * 0.96,
                    properties_json={"seeded_demo": True, "shape": "cylinder", "curtain_wall": True},
                )
            )
        elif shape == "y-wing":
            wing_r = sw * 0.40
            for w_i, base_deg in enumerate([0, 120, 240]):
                ang = math.radians(base_deg)
                db.add(
                    Element(
                        project_id=proj.id,
                        level_id=lvl.id,
                        ifc_type="IfcColumn",
                        category="Columns",
                        name=f"L{f_idx + 1} Wing {w_i + 1} Pier",
                        planned_x=round(math.cos(ang) * wing_r, 3),
                        planned_y=lvl.elevation_m + 1.75,
                        planned_z=round(math.sin(ang) * wing_r, 3),
                        dim_x=0.52,
                        dim_y=3.5,
                        dim_z=0.52,
                        properties_json={"seeded_demo": True, "shape": shape},
                    )
                )
            db.add(
                Element(
                    project_id=proj.id,
                    level_id=lvl.id,
                    ifc_type="IfcWindow",
                    category="Windows",
                    name=f"L{f_idx + 1} Y-Wing Glass Shell",
                    planned_x=0.0,
                    planned_y=lvl.elevation_m + 1.75,
                    planned_z=0.0,
                    dim_x=sw * 0.96,
                    dim_y=3.2,
                    dim_z=sd * 0.96,
                    properties_json={"seeded_demo": True, "shape": "y-wing", "curtain_wall": True},
                )
            )
        elif shape == "l-shape":
            pts = [
                ("NW", -sw * 0.42, -sd * 0.42),
                ("N-Mid", 0.0, -sd * 0.42),
                ("NE", sw * 0.42, -sd * 0.42),
                ("SW", -sw * 0.42, sd * 0.42),
                ("Inner", 0.0, 0.0),
                ("S-Wing", -sw * 0.05, sd * 0.42),
            ]
            for tag, cx, cz in pts:
                db.add(
                    Element(
                        project_id=proj.id,
                        level_id=lvl.id,
                        ifc_type="IfcColumn",
                        category="Columns",
                        name=f"L{f_idx + 1} Col {tag}",
                        planned_x=round(cx, 3),
                        planned_y=lvl.elevation_m + 1.75,
                        planned_z=round(cz, 3),
                        dim_x=0.45,
                        dim_y=3.5,
                        dim_z=0.45,
                        properties_json={"seeded_demo": True, "shape": shape},
                    )
                )
            db.add(
                Element(
                    project_id=proj.id,
                    level_id=lvl.id,
                    ifc_type="IfcWindow",
                    category="Windows",
                    name=f"L{f_idx + 1} L-Wing All-Sides Glass",
                    planned_x=0.0,
                    planned_y=lvl.elevation_m + 1.75,
                    planned_z=0.0,
                    dim_x=sw * 0.96,
                    dim_y=3.2,
                    dim_z=sd * 0.96,
                    properties_json={"seeded_demo": True, "shape": "l-shape", "curtain_wall": True},
                )
            )
        elif shape == "hexagon":
            rad_x = sw * 0.43
            rad_z = sd * 0.43
            for p_i in range(6):
                ang = (p_i / 6.0) * math.pi * 2.0
                db.add(
                    Element(
                        project_id=proj.id,
                        level_id=lvl.id,
                        ifc_type="IfcColumn",
                        category="Columns",
                        name=f"L{f_idx + 1} Hex Pier {p_i + 1}",
                        planned_x=round(math.cos(ang) * rad_x, 3),
                        planned_y=lvl.elevation_m + 1.75,
                        planned_z=round(math.sin(ang) * rad_z, 3),
                        dim_x=0.48,
                        dim_y=3.5,
                        dim_z=0.48,
                        properties_json={"seeded_demo": True, "shape": shape},
                    )
                )
            db.add(
                Element(
                    project_id=proj.id,
                    level_id=lvl.id,
                    ifc_type="IfcWindow",
                    category="Windows",
                    name=f"L{f_idx + 1} Hex All-Sides Glass",
                    planned_x=0.0,
                    planned_y=lvl.elevation_m + 1.75,
                    planned_z=0.0,
                    dim_x=sw * 0.96,
                    dim_y=3.2,
                    dim_z=sd * 0.96,
                    properties_json={"seeded_demo": True, "shape": "hexagon", "curtain_wall": True},
                )
            )
        elif shape == "h-shape":
            for tag, cx, cz in [
                ("NW", -sw * 0.42, -sd * 0.42),
                ("NE", sw * 0.42, -sd * 0.42),
                ("Bridge-W", -sw * 0.14, 0.0),
                ("Bridge-E", sw * 0.14, 0.0),
                ("SW", -sw * 0.42, sd * 0.42),
                ("SE", sw * 0.42, sd * 0.42),
            ]:
                db.add(
                    Element(
                        project_id=proj.id,
                        level_id=lvl.id,
                        ifc_type="IfcColumn",
                        category="Columns",
                        name=f"L{f_idx + 1} Wing Col {tag}",
                        planned_x=round(cx, 3),
                        planned_y=lvl.elevation_m + 1.75,
                        planned_z=round(cz, 3),
                        dim_x=0.48,
                        dim_y=3.5,
                        dim_z=0.48,
                        properties_json={"seeded_demo": True, "shape": shape},
                    )
                )
            db.add(
                Element(
                    project_id=proj.id,
                    level_id=lvl.id,
                    ifc_type="IfcWindow",
                    category="Windows",
                    name=f"L{f_idx + 1} H-Wing All-Sides Glass",
                    planned_x=0.0,
                    planned_y=lvl.elevation_m + 1.75,
                    planned_z=0.0,
                    dim_x=sw * 0.96,
                    dim_y=3.2,
                    dim_z=sd * 0.96,
                    properties_json={"seeded_demo": True, "shape": "h-shape", "curtain_wall": True},
                )
            )
        elif shape == "u-shape":
            for tag, nx, nz in [
                ("NW", -0.42, -0.42),
                ("NC", 0.0, -0.42),
                ("NE", 0.42, -0.42),
                ("MW", -0.42, 0.0),
                ("ME", 0.42, 0.0),
                ("SW", -0.42, 0.42),
                ("SE", 0.42, 0.42),
            ]:
                db.add(
                    Element(
                        project_id=proj.id,
                        level_id=lvl.id,
                        ifc_type="IfcColumn",
                        category="Columns",
                        name=f"L{f_idx + 1} Col {tag}",
                        planned_x=round(sw * nx, 3),
                        planned_y=lvl.elevation_m + 1.75,
                        planned_z=round(sd * nz, 3),
                        dim_x=0.45,
                        dim_y=3.5,
                        dim_z=0.45,
                        properties_json={"seeded_demo": True, "shape": "u-shape"},
                    )
                )
        elif shape == "t-shape":
            for tag, nx, nz in [
                ("NW", -0.42, -0.42),
                ("NC", 0.0, -0.42),
                ("NE", 0.42, -0.42),
                ("CW", -0.14, 0.0),
                ("CE", 0.14, 0.0),
                ("SW", -0.14, 0.42),
                ("SE", 0.14, 0.42),
            ]:
                db.add(
                    Element(
                        project_id=proj.id,
                        level_id=lvl.id,
                        ifc_type="IfcColumn",
                        category="Columns",
                        name=f"L{f_idx + 1} Col {tag}",
                        planned_x=round(sw * nx, 3),
                        planned_y=lvl.elevation_m + 1.75,
                        planned_z=round(sd * nz, 3),
                        dim_x=0.45,
                        dim_y=3.5,
                        dim_z=0.45,
                        properties_json={"seeded_demo": True, "shape": "t-shape"},
                    )
                )
        else:
            for tag, cx, cz in [
                ("NW", -sw * 0.42, -sd * 0.42),
                ("NE", sw * 0.42, -sd * 0.42),
                ("SW", -sw * 0.42, sd * 0.42),
                ("SE", sw * 0.42, sd * 0.42),
            ]:
                db.add(
                    Element(
                        project_id=proj.id,
                        level_id=lvl.id,
                        ifc_type="IfcColumn",
                        category="Columns",
                        name=f"L{f_idx + 1} Column {tag}",
                        planned_x=round(cx, 3),
                        planned_y=lvl.elevation_m + 1.75,
                        planned_z=round(cz, 3),
                        dim_x=0.45,
                        dim_y=3.5,
                        dim_z=0.45,
                        properties_json={"seeded_demo": True, "shape": shape},
                    )
                )
    if floors >= 1:
        top_scale = 1.0 if shape != "y-wing" else round(max(0.45, 1.0 - (floors - 1) * 0.055), 2)
        roof_y = round(floors * 3.5 + 0.15, 2)
        db.add(
            Element(
                project_id=proj.id,
                level_id=lvl.id,
                ifc_type="IfcSlab",
                category="Slabs",
                name="Roof Slab",
                planned_x=0.0,
                planned_y=roof_y,
                planned_z=0.0,
                dim_x=round(proj.plot_width * top_scale, 2),
                dim_y=0.3,
                dim_z=round(proj.plot_depth * top_scale, 2),
                properties_json={"seeded_demo": True, "shape": shape, "roof_slab": True},
            )
        )


def _upgrade_untouched_demo_shapes(db: Session) -> None:
    demo_floor_map = {
        "demo-meridian-tower": 6,
        "demo-aurelia-spire": 10,
        "demo-solstice-exchange": 8,
        "demo-kairo-pavilion": 5,
        "demo-veyra-atrium": 6,
        "demo-nyx-terminal": 4,
    }
    for pid, fl_cnt in demo_floor_map.items():
        proj = db.get(Project, pid)
        if proj is None:
            continue
        top_lvl = db.scalar(select(Level).where(Level.project_id == pid).order_by(Level.floor_number.desc()).limit(1))
        shape = proj.footprint_shape or "rectangle"
        top_scale = 1.0 if shape != "y-wing" else round(max(0.45, 1.0 - (fl_cnt - 1) * 0.055), 2)
        has_any_glass = db.scalar(
            select(Element.id).where(Element.project_id == pid, Element.category == "Windows").limit(1)
        )
        if has_any_glass is not None and top_lvl is not None:
            top_glass = db.scalar(
                select(Element.id)
                .where(Element.project_id == pid, Element.level_id == top_lvl.id, Element.category == "Windows")
                .limit(1)
            )
            if top_glass is None:
                shape_label = {
                    "hexagon": "Hex ",
                    "cylinder": "Cylinder ",
                    "y-wing": "Y-Wing ",
                    "h-shape": "H-Shape ",
                }.get(shape, "")
                db.add(
                    Element(
                        project_id=proj.id,
                        level_id=top_lvl.id,
                        ifc_type="IfcWindow",
                        category="Windows",
                        name=f"L{fl_cnt} {shape_label}All-Sides Glass",
                        planned_x=0.0,
                        planned_y=top_lvl.elevation_m + 1.75,
                        planned_z=0.0,
                        dim_x=round(proj.plot_width * top_scale * 0.96, 3),
                        dim_y=3.2,
                        dim_z=round(proj.plot_depth * top_scale * 0.96, 3),
                        properties_json={"seeded_demo": True, "shape": shape, "curtain_wall": True},
                    )
                )
        has_bim = db.scalar(select(BimModel.id).where(BimModel.project_id == pid).limit(1))
        has_scan = db.scalar(select(Scan.id).where(Scan.project_id == pid).limit(1))
        if has_bim or has_scan:
            continue
        first_slab = db.scalar(select(Element).where(Element.project_id == pid, Element.category == "Slabs").limit(1))
        if first_slab is not None and "shape" not in (first_slab.properties_json or {}):
            for old_el in db.scalars(select(Element).where(Element.project_id == pid)):
                db.delete(old_el)
            for old_lv in db.scalars(select(Level).where(Level.project_id == pid)):
                db.delete(old_lv)
            db.flush()
            _populate_demo_building_elements(db, proj, fl_cnt)
            continue
        existing_roof = db.scalar(
            select(Element).where(Element.project_id == pid, Element.name == "Roof Slab").limit(1)
        )
        expected_roof_y = round(fl_cnt * 3.5 + 0.15, 2)
        if existing_roof is not None:
            if existing_roof.planned_y < round(fl_cnt * 3.5 + 0.05, 2):
                existing_roof.planned_y = expected_roof_y
            continue
        if fl_cnt >= 1:
            db.add(
                Element(
                    project_id=proj.id,
                    level_id=top_lvl.id if top_lvl else None,
                    ifc_type="IfcSlab",
                    category="Slabs",
                    name="Roof Slab",
                    planned_x=0.0,
                    planned_y=expected_roof_y,
                    planned_z=0.0,
                    dim_x=round(proj.plot_width * top_scale, 2),
                    dim_y=0.3,
                    dim_z=round(proj.plot_depth * top_scale, 2),
                    properties_json={"seeded_demo": True, "shape": shape, "roof_slab": True},
                )
            )


def seed_initial_data(db: Session) -> None:
    """Seed baseline role accounts, tolerance settings, and starter constructed BIM buildings."""
    from app.core.config import settings

    is_prod = settings.APP_ENV.lower() == "production"
    admin_user: User | None = None

    if not is_prod:
        default_users = [
            ("admin@buildguard.local", "Aarav Mehta (Admin)", "admin", "AdminPass123!"),
            ("engineer@buildguard.local", "Priya Nair (Lead Structural)", "engineer", "EngineerPass123!"),
            ("viewer@buildguard.local", "Rohan Kapoor (Site Observer)", "viewer", "ViewerPass123!"),
        ]
        for email, full_name, role, raw_pw in default_users:
            existing = db.scalar(select(User).where(User.email == email))
            if existing is None:
                existing = User(
                    email=email,
                    full_name=full_name,
                    role=role,
                    hashed_password=hash_password(raw_pw),
                    is_active=True,
                    email_verified=True,
                    external_ai_consent=True,
                )
                db.add(existing)
                db.flush()
            elif not existing.email_verified:
                existing.email_verified = True
            if role == "admin":
                admin_user = existing
    if settings.INITIAL_ADMIN_EMAIL and settings.INITIAL_ADMIN_PASSWORD:
        admin_email = settings.INITIAL_ADMIN_EMAIL.strip().lower()
        if len(settings.INITIAL_ADMIN_PASSWORD) >= 12 and "@" in admin_email:
            existing_admin = db.scalar(select(User).where(User.email == admin_email))
            if existing_admin is None:
                existing_admin = User(
                    email=admin_email,
                    full_name="Workspace Admin",
                    role="admin",
                    hashed_password=hash_password(settings.INITIAL_ADMIN_PASSWORD),
                    is_active=True,
                    email_verified=True,
                    external_ai_consent=True,
                )
                db.add(existing_admin)
                db.flush()
            admin_user = existing_admin

    global_setting = db.scalar(select(Setting).where(Setting.project_id.is_(None)))
    if global_setting is None:
        db.add(
            Setting(
                project_id=None,
                match_threshold_mm=5.0,
                minor_threshold_mm=25.0,
                min_coverage_ratio=0.25,
                max_noise_mm=18.0,
                units="mm",
            )
        )

    if not settings.DEMO_SEED_ENABLED:
        db.commit()
        return

    demo_projects: list[DemoProjectSpec] = [
        {
            "id": "demo-meridian-tower",
            "name": "Meridian Civic Tower",
            "category": "Commercial High-Rise",
            "type_tag": "Superstructure",
            "location": "Bengaluru, Sector IV",
            "client": "Meridian Urban Works",
            "footprint_shape": "rectangle",
            "foundation_type": "piles",
            "structural_system": "rcc",
            "plot_width": 16.0,
            "plot_depth": 14.0,
            "show_crane": True,
            "floors": 6,
            "health_score": 91.5,
            "progress_4d": 78.0,
        },
        {
            "id": "demo-aurelia-spire",
            "name": "Aurelia Y-Wing Spire",
            "category": "Stepped Supertall Archetype",
            "type_tag": "Landmark",
            "location": "Harbor District",
            "client": "Aurelia Twin Lab",
            "footprint_shape": "y-wing",
            "foundation_type": "piles",
            "structural_system": "composite",
            "plot_width": 18.0,
            "plot_depth": 18.0,
            "show_crane": False,
            "floors": 10,
            "health_score": 96.0,
            "progress_4d": 92.0,
        },
        {
            "id": "demo-solstice-exchange",
            "name": "Solstice Cylindrical Exchange",
            "category": "Circular Core Tower",
            "type_tag": "Superstructure",
            "location": "Financial Plaza",
            "client": "Solstice Civic Trust",
            "footprint_shape": "cylinder",
            "foundation_type": "raft",
            "structural_system": "rcc",
            "plot_width": 14.0,
            "plot_depth": 14.0,
            "show_crane": False,
            "floors": 8,
            "health_score": 88.0,
            "progress_4d": 70.0,
        },
        {
            "id": "demo-kairo-pavilion",
            "name": "Kairo Sovereign Pavilion (RB-011)",
            "category": "Cantilever Civic Pavilion",
            "type_tag": "Landmark",
            "location": "East Tech Corridor",
            "client": "Kairo Civic Developments",
            "footprint_shape": "l-shape",
            "foundation_type": "raft",
            "structural_system": "steel",
            "plot_width": 15.0,
            "plot_depth": 13.0,
            "show_crane": True,
            "floors": 5,
            "health_score": 90.0,
            "progress_4d": 65.0,
        },
        {
            "id": "demo-veyra-atrium",
            "name": "Veyra Hexagonal Atrium",
            "category": "Commercial Innovation Hub",
            "type_tag": "Superstructure",
            "location": "North Science Quarter",
            "client": "Veyra Infrastructure Group",
            "footprint_shape": "hexagon",
            "foundation_type": "piles",
            "structural_system": "composite",
            "plot_width": 18.0,
            "plot_depth": 16.0,
            "show_crane": False,
            "floors": 6,
            "health_score": 93.0,
            "progress_4d": 82.0,
        },
        {
            "id": "demo-nyx-terminal",
            "name": "Nyx Twin-Wing Terminal",
            "category": "Civic Transit Concourse",
            "type_tag": "Infrastructure",
            "location": "West Rail Terminus",
            "client": "Nyx Metro Authority",
            "footprint_shape": "h-shape",
            "foundation_type": "raft",
            "structural_system": "steel",
            "plot_width": 22.0,
            "plot_depth": 16.0,
            "show_crane": True,
            "floors": 4,
            "health_score": 89.5,
            "progress_4d": 74.0,
        },
    ]

    for spec in demo_projects:
        existing_proj = db.get(Project, spec["id"])
        if existing_proj is not None:
            if not existing_proj.is_sample:
                existing_proj.is_sample = True
            continue
        proj = Project(
            id=spec["id"],
            name=spec["name"],
            category=spec["category"],
            type_tag=spec["type_tag"],
            location=spec["location"],
            client=spec["client"],
            footprint_shape=spec["footprint_shape"],
            foundation_type=spec["foundation_type"],
            structural_system=spec["structural_system"],
            plot_width=spec["plot_width"],
            plot_depth=spec["plot_depth"],
            show_crane=spec["show_crane"],
            is_demo=True,
            is_sample=True,
            health_score=spec["health_score"],
            progress_4d=spec["progress_4d"],
            rms_error_mm=None,
            telemetry_json={"seeded": True, "note": "Sample starter building"},
            trend_4d_json=[20.0, 35.0, 48.0, 62.0, 74.0, spec["progress_4d"]],
            created_by=admin_user.id if admin_user else None,
        )
        db.add(proj)
        db.flush()
        _populate_demo_building_elements(db, proj, spec["floors"])

    _upgrade_untouched_demo_shapes(db)
    db.commit()
