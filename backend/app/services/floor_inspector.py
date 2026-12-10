from __future__ import annotations

import math
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.entities import (
    AlignmentRun,
    BuildDesign,
    Defect,
    Deviation,
    Element,
    Level,
    Project,
    Review,
    Setting,
    User,
)

AI_REVIEW_PREFIX = "AI Inspector:"


def _classify_element(
    el: Element,
    dev_row: Deviation | None,
    rv: Review | None,
    match_mm: float,
) -> tuple[str, str, str]:
    """Return (status, source, reason) for a single building element."""
    has_manual = (
        rv is not None
        and rv.status in ("Verified", "Flagged", "Pending")
        and not rv.comment.startswith(AI_REVIEW_PREFIX)
    )
    if has_manual and rv is not None:
        note = rv.comment.strip() or f"Engineer sign-off: {rv.status}"
        return rv.status, "Engineer", note

    if dev_row is None:
        if el.category == "Windows":
            return (
                "Pending",
                "AI Inspector",
                "Exterior glazing excluded from LiDAR point matching; physical check pending.",
            )
        if el.category == "Furniture":
            return (
                "Pending",
                "AI Inspector",
                "Interior furniture layout planned; site scan verification pending.",
            )
        return (
            "Pending",
            "AI Inspector",
            f"No LiDAR scan comparison recorded for {el.category.lower()} yet.",
        )

    st = str(dev_row.status or "uncertain").lower()
    cov_pct = round(float(dev_row.coverage_ratio or 0.0) * 100.0)
    off = dev_row.abs_offset_mm

    if st in ("critical", "minor"):
        off_txt = f"{off:.1f} mm" if off is not None else "out of tolerance"
        return (
            "Flagged",
            "AI Inspector",
            f"{st.title()} geometric offset ({off_txt} vs <= {match_mm:.1f} mm limit).",
        )
    if st == "missing":
        return (
            "Flagged",
            "AI Inspector",
            f"Missing in as-built scan ({cov_pct}% surface coverage; {dev_row.point_count_near} pts).",
        )
    if st == "uncertain":
        if el.category == "Windows":
            return (
                "Pending",
                "AI Inspector",
                f"Low LiDAR reflectance on glass ({cov_pct}% cov); visual check pending.",
            )
        return (
            "Pending",
            "AI Inspector",
            f"Occluded or sparse scan ({cov_pct}% cov); confirmation pending.",
        )

    off_txt = f"{off:.1f} mm" if off is not None else "0.0 mm"
    return (
        "Verified",
        "AI Inspector",
        f"Verified in position ({off_txt} offset, {cov_pct}% coverage).",
    )


def inspect_project_floors(
    db: Session | None,
    project: Project,
    *,
    design: BuildDesign | None = None,
    levels: list[Level] | None = None,
    elements: list[Element] | None = None,
    deviations: list[Deviation] | None = None,
    reviews: list[Review] | None = None,
    defects: list[Defect] | None = None,
    latest_run: AlignmentRun | None = None,
    settings_row: Setting | None = None,
) -> dict[str, Any]:
    """Compute constructed building details, floor-by-floor verification, and item statuses."""
    if levels is None and db is not None:
        levels = list(
            db.scalars(select(Level).where(Level.project_id == project.id).order_by(Level.floor_number.asc()))
        )
    else:
        levels = sorted(levels or [], key=lambda lv: lv.floor_number)

    if elements is None and db is not None:
        elements = list(
            db.scalars(select(Element).where(Element.project_id == project.id).order_by(Element.name.asc()))
        )
    else:
        elements = list(elements or [])

    if latest_run is None and db is not None:
        latest_run = db.scalar(
            select(AlignmentRun)
            .where(AlignmentRun.project_id == project.id, AlignmentRun.status == "completed")
            .order_by(AlignmentRun.created_at.desc())
        )

    if deviations is None and db is not None:
        if latest_run is not None:
            deviations = list(db.scalars(select(Deviation).where(Deviation.alignment_run_id == latest_run.id)))
        else:
            deviations = list(
                db.scalars(
                    select(Deviation).where(Deviation.project_id == project.id).order_by(Deviation.computed_at.desc())
                )
            )
    else:
        deviations = list(deviations or [])

    if reviews is None and db is not None:
        reviews = list(db.scalars(select(Review).where(Review.project_id == project.id)))
    else:
        reviews = list(reviews or [])

    if defects is None and db is not None:
        defects = list(db.scalars(select(Defect).where(Defect.project_id == project.id)))
    else:
        defects = list(defects or [])

    if settings_row is None and db is not None:
        settings_row = db.scalar(select(Setting).where(Setting.project_id == project.id))
        if settings_row is None:
            settings_row = db.scalar(select(Setting).where(Setting.project_id.is_(None)))

    if design is None and db is not None:
        design = db.scalar(
            select(BuildDesign).where(BuildDesign.project_id == project.id).order_by(BuildDesign.updated_at.desc())
        )

    match_mm = float(settings_row.match_threshold_mm) if settings_row else 5.0
    minor_mm = float(settings_row.minor_threshold_mm) if settings_row else 25.0

    dev_by_el: dict[str, Deviation] = {}
    for d in deviations:
        if d.element_id not in dev_by_el:
            dev_by_el[d.element_id] = d

    user_map: dict[str, str] = {}
    if db is not None:
        user_map = {u.id: u.full_name for u in db.scalars(select(User))}

    rev_by_el: dict[str, Review] = {}
    for r in sorted(
        reviews,
        key=lambda x: (0 if x.comment.startswith(AI_REVIEW_PREFIX) else 1, x.updated_at),
    ):
        rev_by_el[r.element_id] = r

    # Group elements by level_id (preserving ordered floors L1, L2, L3, ...)
    lvl_map = {lv.id: lv for lv in levels}
    by_level: dict[str | None, list[Element]] = {lv.id: [] for lv in levels}
    unassigned: list[Element] = []
    for el in sorted(elements, key=lambda e: (e.category == "Furniture", e.category, e.name)):
        if el.level_id and el.level_id in by_level:
            by_level[el.level_id].append(el)
        else:
            unassigned.append(el)

    verdict_counts = {"Verified": 0, "Flagged": 0, "Pending": 0}
    dev_counts = {"match": 0, "minor": 0, "critical": 0, "missing": 0, "uncertain": 0}
    element_verdicts: dict[str, str] = {}
    element_reasons: dict[str, str] = {}
    element_sources: dict[str, str] = {}
    furniture_total = 0

    for d in dev_by_el.values():
        dst = str(d.status or "uncertain").lower()
        if dst in dev_counts:
            dev_counts[dst] += 1

    def _build_item_dict(el: Element) -> dict[str, Any]:
        nonlocal furniture_total
        dev_row = dev_by_el.get(el.id)
        rv = rev_by_el.get(el.id)
        verdict, source, reason = _classify_element(el, dev_row, rv, match_mm)
        element_verdicts[el.id] = verdict
        element_reasons[el.id] = reason
        element_sources[el.id] = source
        verdict_counts[verdict] = verdict_counts.get(verdict, 0) + 1
        if el.category == "Furniture":
            furniture_total += 1
        has_manual = (
            rv is not None
            and rv.status in ("Verified", "Flagged", "Pending")
            and not rv.comment.startswith(AI_REVIEW_PREFIX)
        )
        return {
            "element_id": el.id,
            "name": el.name,
            "category": el.category,
            "ifc_type": el.ifc_type,
            "dimensions_m": f"{el.dim_x:.2f} x {el.dim_y:.2f} x {el.dim_z:.2f}",
            "offset_mm": round(float(dev_row.abs_offset_mm), 1)
            if dev_row and dev_row.abs_offset_mm is not None
            else None,
            "coverage_pct": round(float(dev_row.coverage_ratio or 0.0) * 100) if dev_row is not None else None,
            "scan_noise_mm": round(float(dev_row.scan_noise_mm), 2)
            if dev_row and dev_row.scan_noise_mm is not None
            else None,
            "scan_status": dev_row.status.upper() if dev_row else "UNCOMPARED",
            "status": verdict,
            "source": source,
            "note": reason,
            "signed_off_by": (
                user_map.get(rv.reviewer_id or "", "Engineer") if (has_manual and rv is not None) else None
            ),
            "signed_off_at": (
                rv.updated_at.strftime("%Y-%m-%d %H:%M UTC")
                if (has_manual and rv is not None and rv.updated_at is not None)
                else None
            ),
        }

    floor_reports: list[dict[str, Any]] = []
    for lv in levels:
        floor_els = by_level.get(lv.id, [])
        items = [_build_item_dict(el) for el in floor_els]
        f_ver = sum(1 for it in items if it["status"] == "Verified")
        f_flg = sum(1 for it in items if it["status"] == "Flagged")
        f_pnd = sum(1 for it in items if it["status"] == "Pending")
        f_furn = sum(1 for it in items if it["category"] == "Furniture")
        f_struct = len(items) - f_furn
        floor_status = "Flagged" if f_flg > 0 else ("Pending" if f_pnd > 0 or len(items) == 0 else "Verified")
        floor_reports.append(
            {
                "level_id": lv.id,
                "floor_number": lv.floor_number,
                "floor_code": f"L{lv.floor_number}",
                "floor_name": lv.name,
                "floor_label": f"L{lv.floor_number} — {lv.name}",
                "elevation_m": round(float(lv.elevation_m), 2),
                "height_m": round(float(lv.height_m), 2),
                "total_items": len(items),
                "furniture_count": f_furn,
                "structural_count": f_struct,
                "verified_count": f_ver,
                "flagged_count": f_flg,
                "pending_count": f_pnd,
                "status": floor_status,
                "items": items,
            }
        )

    if unassigned:
        items = [_build_item_dict(el) for el in unassigned]
        f_ver = sum(1 for it in items if it["status"] == "Verified")
        f_flg = sum(1 for it in items if it["status"] == "Flagged")
        f_pnd = sum(1 for it in items if it["status"] == "Pending")
        f_furn = sum(1 for it in items if it["category"] == "Furniture")
        floor_reports.append(
            {
                "level_id": None,
                "floor_number": len(levels) + 1,
                "floor_code": "Site",
                "floor_name": "Site & Unassigned Elements",
                "floor_label": "Site — Unassigned Elements",
                "elevation_m": 0.0,
                "height_m": 0.0,
                "total_items": len(items),
                "furniture_count": f_furn,
                "structural_count": len(items) - f_furn,
                "verified_count": f_ver,
                "flagged_count": f_flg,
                "pending_count": f_pnd,
                "status": "Flagged" if f_flg > 0 else ("Pending" if f_pnd > 0 else "Verified"),
                "items": items,
            }
        )

    total_h = round(sum(float(lv.height_m) for lv in levels), 2) if levels else 0.0
    width_m = round(float(design.plot_width if design else project.plot_width), 2)
    depth_m = round(float(design.plot_depth if design else project.plot_depth), 2)
    gfa_m2 = (
        round(float(design.gross_floor_area_m2), 1)
        if design and design.gross_floor_area_m2
        else round(width_m * depth_m * max(1, len(levels)), 1)
    )
    concrete_m3 = (
        round(float(design.rough_concrete_m3), 1)
        if design and design.rough_concrete_m3
        else round(gfa_m2 * 0.28 + len(elements) * 1.4, 1)
    )
    steel_tons = (
        round(float(design.rough_steel_tons), 1)
        if design and design.rough_steel_tons
        else round(concrete_m3 * 0.115, 1)
    )

    cols = [el for el in elements if el.category == "Columns"]
    span_note = "N/A"
    if len(cols) >= 2:
        lowest_y = min(c.planned_y for c in cols)
        ground_cols = [c for c in cols if abs(c.planned_y - lowest_y) < 0.8]
        dists = []
        for idx_a in range(len(ground_cols)):
            for idx_b in range(idx_a + 1, len(ground_cols)):
                ca, cb = ground_cols[idx_a], ground_cols[idx_b]
                dists.append(math.hypot(ca.planned_x - cb.planned_x, ca.planned_z - cb.planned_z))
        if dists:
            span_note = f"{min(dists):.2f}m .. {max(dists):.2f}m"

    flagged_defects = sum(1 for df in defects if str(df.severity).lower() in ("critical", "minor", "missing"))
    if verdict_counts["Flagged"] > 0 or flagged_defects > 0:
        overall_decision = "Flagged"
    elif verdict_counts["Pending"] > 0 or len(elements) == 0:
        overall_decision = "Pending"
    else:
        overall_decision = "Verified"

    building_details: dict[str, Any] = {
        "building_name": design.name if design else project.name,
        "footprint_shape": (design.footprint_shape if design else project.footprint_shape) or "rectangle",
        "foundation_type": (design.foundation_type if design else project.foundation_type) or "raft",
        "structural_system": (design.structural_system if design else project.structural_system) or "rcc",
        "plot_width_m": width_m,
        "plot_depth_m": depth_m,
        "total_height_m": total_h,
        "floor_count": len(levels),
        "gross_floor_area_m2": gfa_m2,
        "concrete_m3": concrete_m3,
        "steel_tons": steel_tons,
        "total_elements": len(elements),
        "furniture_count": furniture_total,
        "pillar_count": len(cols),
        "pillar_span_range": span_note,
        "match_threshold_mm": match_mm,
        "minor_threshold_mm": minor_mm,
    }

    return {
        "overall_decision": overall_decision,
        "verdict_counts": verdict_counts,
        "dev_counts": dev_counts,
        "building_details": building_details,
        "floor_reports": floor_reports,
        "element_verdicts": element_verdicts,
        "element_reasons": element_reasons,
        "element_sources": element_sources,
        "lvl_map": lvl_map,
        "dev_by_el": dev_by_el,
        "rev_by_el": rev_by_el,
        "latest_run": latest_run,
        "flagged_defects": flagged_defects,
    }


def persist_ai_floor_reviews(
    db: Session,
    *,
    project_id: str,
    inspection: dict[str, Any],
    user: User,
) -> int:
    """Save AI Inspector floor-by-floor verdicts into Review rows without overwriting manual engineer reviews."""
    rev_by_el: dict[str, Review] = inspection["rev_by_el"]
    dev_by_el: dict[str, Deviation] = inspection["dev_by_el"]
    updated_count = 0

    for floor in inspection["floor_reports"]:
        floor_code = floor["floor_code"]
        for item in floor["items"]:
            if item["source"] == "Engineer":
                continue
            el_id = item["element_id"]
            existing = rev_by_el.get(el_id)
            dev_row = dev_by_el.get(el_id)
            comment = f"{AI_REVIEW_PREFIX} [{floor_code}] {item['note']}"
            if existing is not None and existing.comment.startswith(AI_REVIEW_PREFIX):
                if existing.status != item["status"] or existing.comment != comment:
                    existing.status = item["status"]
                    existing.comment = comment
                    existing.reviewer_id = user.id
                    existing.deviation_id = dev_row.id if dev_row else existing.deviation_id
                    updated_count += 1
            elif existing is None:
                rv = Review(
                    project_id=project_id,
                    element_id=el_id,
                    deviation_id=dev_row.id if dev_row else None,
                    reviewer_id=user.id,
                    status=item["status"],
                    comment=comment,
                )
                db.add(rv)
                rev_by_el[el_id] = rv
                updated_count += 1

    if updated_count > 0:
        db.commit()
    return updated_count
