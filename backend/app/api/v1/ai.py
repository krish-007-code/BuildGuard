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

    facts: dict[str, Any] = {
        "project_name": project.name,
        "is_demo": project.is_demo,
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
                "You are BuildGuard AI Inspector. Explain the structural scan findings using ONLY the JSON "
                "measurements provided below. Never invent numbers, never invent building code clauses, and state "
                "clearly if data is uncompared.\n"
                f"Stored measurements: {facts}\n"
                f"Engineer question: {payload.question or 'Summarize status and next check.'}"
            )
            resp = client.models.generate_content(model="gemini-2.5-flash", contents=prompt)
            return {
                "mode": "gemini",
                "badge": "Gemini AI (Grounded in DB measurements)",
                "explanation": resp.text or "No response text returned.",
                "facts": facts,
            }
        except Exception as exc:
            # Fall back honestly if API call fails
            fallback_note = f"Gemini request failed ({exc}); showing rule-based summary."
    else:
        fallback_note = "Rule-based (No GEMINI_API_KEY configured)"

    if el is None:
        text = (
            f"Project '{project.name}' is configured with Match <= {match_mm} mm and Minor <= {minor_mm} mm. "
            "Select an element to inspect stored planned vs scanned variance."
        )
    elif dev is None:
        text = (
            f"Element '{el.name}' ({el.category}) has no computed scan deviation yet. "
            "Run FPFH+ICP alignment and deviation analysis first."
        )
    elif dev.status == "missing":
        cov_pct = round(dev.coverage_ratio * 100, 1)
        text = (
            f"Element '{el.name}' ({el.category}) is classified MISSING: surrounding scan context has coverage, "
            f"but element surface coverage is {cov_pct}% ({dev.point_count_near} nearby points). "
            "Verify on site whether installation was omitted."
        )
    elif dev.status == "uncertain":
        cov_pct = round(dev.coverage_ratio * 100, 1)
        text = (
            f"Element '{el.name}' ({el.category}) is classified UNCERTAIN: surface coverage is "
            f"{cov_pct}% with scan noise {dev.scan_noise_mm} mm. "
            "Re-scan occluded faces before sign-off."
        )
    else:
        text = (
            f"Element '{el.name}' ({el.category}) has status {dev.status.upper()} with measured offset "
            f"{dev.abs_offset_mm} mm (signed {dev.signed_offset_mm} mm) and local scan noise {dev.scan_noise_mm} mm, "
            f"checked against configured tolerances (Match <= {match_mm} mm, Minor <= {minor_mm} mm)."
        )

    return {
        "mode": "rule_based",
        "badge": fallback_note,
        "explanation": text,
        "facts": facts,
    }
