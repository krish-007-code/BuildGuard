from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.config import settings
from app.core.database import get_db
from app.models.entities import Deviation, Element, Project, Setting, User
from app.services.audit import record_audit
from app.services.floor_inspector import inspect_project_floors, persist_ai_floor_reviews

router = APIRouter(prefix="/ai", tags=["AI Inspector"])


class DiagnoseRequest(BaseModel):
    project_id: str
    element_id: str | None = None
    question: str | None = None
    run_floor_audit: bool = True


@router.post("/diagnose", response_model=dict[str, Any])
def diagnose_findings(
    payload: DiagnoseRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    project = db.get(Project, payload.project_id)
    if project is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")

    settings_row = db.scalar(select(Setting).where(Setting.project_id == project.id))
    if settings_row is None:
        settings_row = db.scalar(select(Setting).where(Setting.project_id.is_(None)))

    match_mm = settings_row.match_threshold_mm if settings_row else 5.0
    minor_mm = settings_row.minor_threshold_mm if settings_row else 25.0

    inspection = inspect_project_floors(db, project, settings_row=settings_row)
    persisted_reviews = 0
    if payload.run_floor_audit and current_user.role in ("admin", "engineer"):
        persisted_reviews = persist_ai_floor_reviews(
            db, project_id=project.id, inspection=inspection, user=current_user
        )
        record_audit(
            db,
            action="ai.floor_inspect",
            entity_type="project",
            entity_id=project.id,
            project_id=project.id,
            user_id=current_user.id,
            details={
                "verdict_counts": inspection["verdict_counts"],
                "floors": len(inspection["floor_reports"]),
                "updated_reviews": persisted_reviews,
            },
        )
        db.commit()

    el = db.get(Element, payload.element_id) if payload.element_id else None
    dev: Deviation | None = inspection["dev_by_el"].get(el.id) if el is not None else None
    if el is not None and dev is None:
        dev = db.scalar(
            select(Deviation)
            .where(Deviation.element_id == el.id)
            .order_by(Deviation.computed_at.desc())
        )

    counts = inspection["dev_counts"]
    verdict_counts = inspection["verdict_counts"]
    building_details = inspection["building_details"]
    floor_reports = inspection["floor_reports"]
    latest_run = inspection["latest_run"]
    flagged_defects = inspection["flagged_defects"]

    all_devs = list(inspection["dev_by_el"].values())
    max_offset_mm = max(
        (float(d.abs_offset_mm) for d in all_devs if d.abs_offset_mm is not None),
        default=0.0,
    )
    flagged_total = counts["minor"] + counts["critical"] + counts["missing"]

    if (dev is not None and dev.status in ("critical", "minor", "missing")) or verdict_counts["Flagged"] > 0 or flagged_defects > 0:
        decision = "Flagged"
        if dev is not None and dev.status in ("critical", "minor", "missing"):
            decision_reason = (
                f"{el.name} shows {dev.status.upper()} deviation ({dev.abs_offset_mm or 0:.1f} mm vs {match_mm} mm limit); "
                f"across {building_details['floor_count']} floor(s): {verdict_counts['Verified']} Verified, "
                f"{verdict_counts['Flagged']} Flagged, {verdict_counts['Pending']} Pending."
            )
        else:
            decision_reason = (
                f"Inspected {building_details['total_elements']} items across {building_details['floor_count']} floor(s): "
                f"{verdict_counts['Verified']} Verified, {verdict_counts['Flagged']} Flagged (peak {max_offset_mm:.1f} mm), "
                f"{verdict_counts['Pending']} Pending."
            )
    elif len(all_devs) == 0 or (el is not None and dev is None) or verdict_counts["Pending"] > 0:
        decision = "Pending"
        if len(all_devs) == 0:
            decision_reason = (
                f"{project.name} has {building_details['total_elements']} items across {building_details['floor_count']} floor(s) "
                f"({building_details['furniture_count']} furniture); awaiting LiDAR scan comparison."
            )
        else:
            decision_reason = (
                f"Inspected {building_details['floor_count']} floor(s): {verdict_counts['Verified']} Verified and "
                f"{verdict_counts['Pending']} item(s) Pending physical/scan confirmation."
            )
    else:
        decision = "Verified"
        decision_reason = (
            f"All {verdict_counts['Verified']} items across {building_details['floor_count']} floor(s) "
            f"(including {building_details['furniture_count']} furniture items) verified within <= {match_mm} mm."
        )

    summary_counts = {
        **counts,
        "total_elements": building_details["total_elements"],
        "total_deviations": len(all_devs),
        "photo_defects": flagged_defects,
    }

    facts: dict[str, Any] = {
        "project_name": project.name,
        "is_demo": project.is_demo,
        "decision": decision,
        "decision_reason": decision_reason,
        "verdict_counts": verdict_counts,
        "building_details": building_details,
        "floors_summary": [
            {
                "floor": fl["floor_label"],
                "items": fl["total_items"],
                "furniture": fl["furniture_count"],
                "verified": fl["verified_count"],
                "flagged": fl["flagged_count"],
                "pending": fl["pending_count"],
                "status": fl["status"],
            }
            for fl in floor_reports
        ],
        "summary_counts": summary_counts,
        "alignment": {
            "method": latest_run.method,
            "rmse_mm": round((latest_run.inlier_rmse_m or 0.0) * 1000.0, 2)
            if latest_run.inlier_rmse_m is not None
            else None,
            "fitness": latest_run.fitness,
        }
        if latest_run
        else None,
        "tolerances": {"match_mm": match_mm, "minor_mm": minor_mm},
        "element": {
            "name": el.name,
            "category": el.category,
            "ifc_type": el.ifc_type,
            "planned_xyz_m": [el.planned_x, el.planned_y, el.planned_z],
        }
        if el
        else None,
        "deviation": {
            "status": dev.status,
            "abs_offset_mm": dev.abs_offset_mm,
            "signed_offset_mm": dev.signed_offset_mm,
            "scan_noise_mm": dev.scan_noise_mm,
            "coverage_ratio": dev.coverage_ratio,
        }
        if dev
        else None,
    }

    if settings.GEMINI_API_KEY.strip():
        try:
            from google import genai

            client = genai.Client(api_key=settings.GEMINI_API_KEY.strip())
            prompt = (
                "You are BuildGuard AI Inspector. Explain the floor-by-floor verification verdict (Verified / Pending / Flagged) "
                "using ONLY the JSON measurements provided below. Highlight per-floor findings including furniture and structural items. "
                "Never invent numbers or building code clauses.\n"
                f"Stored measurements: {facts}\n"
                f"Engineer question: {payload.question or 'Summarize floor-by-floor verification verdict and next check.'}"
            )
            resp = client.models.generate_content(model="gemini-2.5-flash", contents=prompt)
            return {
                "mode": "gemini",
                "badge": "Gemini AI (Floor-by-Floor DB Audit)",
                "decision": decision,
                "decision_reason": decision_reason,
                "verdict_counts": verdict_counts,
                "building_details": building_details,
                "floor_reports": floor_reports,
                "persisted_reviews": persisted_reviews,
                "summary_counts": summary_counts,
                "explanation": resp.text or "No response text returned.",
                "facts": facts,
            }
        except Exception as exc:
            fallback_note = f"Gemini request failed ({exc}); showing rule-based floor audit."
    else:
        fallback_note = "AI Floor Inspector (Grounded in DB measurements)"

    floor_lines = ", ".join(
        f"{fl['floor_code']} ({fl['verified_count']}V/{fl['flagged_count']}F/{fl['pending_count']}P)"
        for fl in floor_reports
    )
    if el is None:
        text = (
            f"Decision: {decision.upper()}. Inspected {building_details['building_name']} "
            f"({building_details['floor_count']} floors, {building_details['total_elements']} items incl. "
            f"{building_details['furniture_count']} furniture): {floor_lines}. {decision_reason}"
        )
    elif dev is None:
        text = (
            f"Decision: {decision.upper()}. Element '{el.name}' ({el.category}) has no scan deviation yet. "
            f"Floor summary: {floor_lines}."
        )
    elif dev.status == "missing":
        cov_pct = round(dev.coverage_ratio * 100, 1)
        text = (
            f"Decision: {decision.upper()}. '{el.name}' ({el.category}) is MISSING ({cov_pct}% cov, {dev.point_count_near} pts). "
            f"Floors: {floor_lines}."
        )
    elif dev.status == "uncertain":
        cov_pct = round(dev.coverage_ratio * 100, 1)
        text = (
            f"Decision: {decision.upper()}. '{el.name}' ({el.category}) is UNCERTAIN ({cov_pct}% cov, {dev.scan_noise_mm} mm noise). "
            f"Floors: {floor_lines}."
        )
    else:
        text = (
            f"Decision: {decision.upper()}. '{el.name}' ({el.category}) is {dev.status.upper()} "
            f"({dev.abs_offset_mm} mm offset, noise {dev.scan_noise_mm} mm). Floors: {floor_lines}. {decision_reason}"
        )

    return {
        "mode": "rule_based",
        "badge": fallback_note,
        "decision": decision,
        "decision_reason": decision_reason,
        "verdict_counts": verdict_counts,
        "building_details": building_details,
        "floor_reports": floor_reports,
        "persisted_reviews": persisted_reviews,
        "summary_counts": summary_counts,
        "explanation": text,
        "facts": facts,
    }
