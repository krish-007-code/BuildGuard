from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.config import settings
from app.core.database import get_db
from app.models.entities import AlignmentRun, Defect, Deviation, Element, Photo, Project, Setting, User

router = APIRouter(prefix="/ai", tags=["AI Inspector"])


class DiagnoseRequest(BaseModel):
    project_id: str
    element_id: str | None = None
    question: str | None = None


@router.post("/diagnose", response_model=dict[str, Any])
def diagnose_findings(
    payload: DiagnoseRequest,
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
) -> dict[str, Any]:
    project = db.get(Project, payload.project_id)
    if project is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")

    settings_row = db.scalar(select(Setting).where(Setting.project_id == project.id))
    if settings_row is None:
        settings_row = db.scalar(select(Setting).where(Setting.project_id.is_(None)))

    match_mm = settings_row.match_threshold_mm if settings_row else 5.0
    minor_mm = settings_row.minor_threshold_mm if settings_row else 25.0

    el = db.get(Element, payload.element_id) if payload.element_id else None
    dev = (
        db.scalar(
            select(Deviation)
            .where(Deviation.element_id == el.id)
            .order_by(Deviation.computed_at.desc())
        )
        if el is not None
        else None
    )

    total_elements = int(
        db.scalar(select(func.count(Element.id)).where(Element.project_id == project.id)) or 0
    )
    all_devs = list(db.scalars(select(Deviation).where(Deviation.project_id == project.id)))
    latest_run = db.scalar(
        select(AlignmentRun)
        .where(AlignmentRun.project_id == project.id)
        .order_by(AlignmentRun.created_at.desc())
    )
    photo_defects = list(
        db.scalars(
            select(Defect)
            .join(Photo, Defect.photo_id == Photo.id)
            .where(Photo.project_id == project.id)
        )
    )

    counts = {"match": 0, "minor": 0, "critical": 0, "missing": 0, "uncertain": 0}
    max_offset_mm = 0.0
    for d in all_devs:
        st = str(d.status or "uncertain").lower()
        if st in counts:
            counts[st] += 1
        if d.abs_offset_mm is not None and d.abs_offset_mm > max_offset_mm:
            max_offset_mm = float(d.abs_offset_mm)

    flagged_total = counts["minor"] + counts["critical"] + counts["missing"]
    flagged_defects = sum(1 for df in photo_defects if str(df.severity).lower() in ("critical", "minor", "missing"))

    if (dev is not None and dev.status in ("critical", "minor", "missing")) or flagged_total > 0 or flagged_defects > 0:
        decision = "Flagged"
        if dev is not None and dev.status in ("critical", "minor", "missing"):
            decision_reason = (
                f"{el.name} shows {dev.status.upper()} deviation ({dev.abs_offset_mm or 0:.1f} mm vs {match_mm} mm limit); "
                f"{flagged_total} structural deviation(s) and {flagged_defects} photo defect(s) flagged across {project.name}."
            )
        else:
            decision_reason = (
                f"Detected {flagged_total} flagged structural deviation(s) (peak {max_offset_mm:.1f} mm) "
                f"and {flagged_defects} surface defect(s) requiring engineering review."
            )
    elif len(all_devs) == 0 or (el is not None and dev is None) or counts["uncertain"] > 0:
        decision = "Pending"
        if len(all_devs) == 0:
            decision_reason = (
                f"{project.name} has {total_elements} planned structural elements with no LiDAR scan deviation comparison yet."
            )
        else:
            decision_reason = (
                f"{counts['uncertain']} element(s) remain UNCERTAIN due to partial scan coverage or noise; manual confirmation pending."
            )
    else:
        decision = "Verified"
        decision_reason = (
            f"All {counts['match']} scanned elements meet tolerance (<= {match_mm} mm, peak {max_offset_mm:.1f} mm)."
        )

    summary_counts = {
        **counts,
        "total_elements": total_elements,
        "total_deviations": len(all_devs),
        "photo_defects": len(photo_defects),
    }

    facts: dict[str, Any] = {
        "project_name": project.name,
        "is_demo": project.is_demo,
        "decision": decision,
        "decision_reason": decision_reason,
        "summary_counts": summary_counts,
        "alignment": {
            "method": latest_run.method,
            "rmse_mm": round((latest_run.inlier_rmse_m or 0.0) * 1000.0, 2) if latest_run.inlier_rmse_m is not None else None,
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
                "You are BuildGuard AI Inspector. Explain the structural scan verdict (Verified / Pending / Flagged) using ONLY the JSON "
                "measurements provided below. Never invent numbers, never invent building code clauses, and state "
                "clearly if data is uncompared.\n"
                f"Stored measurements: {facts}\n"
                f"Engineer question: {payload.question or 'Summarize verification verdict and next site check.'}"
            )
            resp = client.models.generate_content(model="gemini-2.5-flash", contents=prompt)
            return {
                "mode": "gemini",
                "badge": "Gemini AI (Grounded in DB measurements)",
                "decision": decision,
                "decision_reason": decision_reason,
                "summary_counts": summary_counts,
                "explanation": resp.text or "No response text returned.",
                "facts": facts,
            }
        except Exception as exc:
            # Fall back honestly if API call fails
            fallback_note = f"Gemini request failed ({exc}); showing rule-based summary."
    else:
        fallback_note = "AI Rule-Based Inspector (Grounded in DB measurements)"

    if el is None:
        text = (
            f"Decision: {decision.upper()}. Project '{project.name}' ({total_elements} parts) checked against "
            f"Match <= {match_mm} mm and Minor <= {minor_mm} mm: {decision_reason}"
        )
    elif dev is None:
        text = (
            f"Decision: {decision.upper()}. Element '{el.name}' ({el.category}) has no computed scan deviation yet. "
            f"Overall construction verdict: {decision_reason}"
        )
    elif dev.status == "missing":
        cov_pct = round(dev.coverage_ratio * 100, 1)
        text = (
            f"Decision: {decision.upper()}. Element '{el.name}' ({el.category}) is classified MISSING: "
            f"surface coverage is {cov_pct}% ({dev.point_count_near} nearby points). Verify on site before sign-off."
        )
    elif dev.status == "uncertain":
        cov_pct = round(dev.coverage_ratio * 100, 1)
        text = (
            f"Decision: {decision.upper()}. Element '{el.name}' ({el.category}) is UNCERTAIN: surface coverage is "
            f"{cov_pct}% with scan noise {dev.scan_noise_mm} mm. Re-scan occluded faces."
        )
    else:
        text = (
            f"Decision: {decision.upper()}. Element '{el.name}' ({el.category}) has status {dev.status.upper()} with measured offset "
            f"{dev.abs_offset_mm} mm (signed {dev.signed_offset_mm} mm, noise {dev.scan_noise_mm} mm). {decision_reason}"
        )

    return {
        "mode": "rule_based",
        "badge": fallback_note,
        "decision": decision,
        "decision_reason": decision_reason,
        "summary_counts": summary_counts,
        "explanation": text,
        "facts": facts,
    }
