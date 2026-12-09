from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import get_authorized_project, get_current_user, require_roles
from app.core.config import settings
from app.core.database import get_db
from app.core.storage import load_artifact_bytes, store_artifact_file
from app.core.upload_utils import sanitize_upload_filename
from app.models.entities import (
    AlignmentRun,
    BuildDesign,
    Defect,
    Deviation,
    Element,
    Level,
    Report,
    Review,
    Setting,
    User,
)
from app.services.audit import record_audit
from app.services.pdf_report import build_audit_pdf

router = APIRouter(prefix="/reports", tags=["Reports"])


class GenerateReportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(default="Structural Inspection Audit", min_length=1, max_length=200)
    snapshots_b64: list[str] = Field(default_factory=list, max_length=8)


class ReportOut(BaseModel):
    id: str
    project_id: str
    title: str
    reviewer_name: str
    is_demo: bool
    summary_json: dict[str, Any]
    created_at: datetime

    model_config = {"from_attributes": True}


@router.get("/project/{project_id}", response_model=list[ReportOut])
def list_project_reports(
    project_id: str,
    response: Response,
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=100, ge=1, le=500),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[ReportOut]:
    _ = get_authorized_project(db, project_id, current_user)
    stmt = select(Report).where(Report.project_id == project_id)
    total = int(db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
    response.headers["X-Total-Count"] = str(total)
    rows = list(db.scalars(stmt.order_by(Report.created_at.desc()).offset(skip).limit(limit)))
    return [ReportOut.model_validate(r) for r in rows]


@router.post("/generate/{project_id}", response_model=ReportOut, status_code=status.HTTP_201_CREATED)
def generate_project_report(
    project_id: str,
    payload: GenerateReportRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> ReportOut:
    project = get_authorized_project(db, project_id, current_user)

    levels = list(db.scalars(select(Level).where(Level.project_id == project_id).order_by(Level.floor_number.asc())))
    elements = list(db.scalars(select(Element).where(Element.project_id == project_id).order_by(Element.name.asc())))
    latest_run = db.scalar(
        select(AlignmentRun)
        .where(AlignmentRun.project_id == project_id, AlignmentRun.status == "completed")
        .order_by(AlignmentRun.created_at.desc())
    )
    deviations = (
        list(db.scalars(select(Deviation).where(Deviation.alignment_run_id == latest_run.id))) if latest_run else []
    )
    reviews = list(db.scalars(select(Review).where(Review.project_id == project_id)))
    defects = list(db.scalars(select(Defect).where(Defect.project_id == project_id)))
    latest_design = db.scalar(
        select(BuildDesign).where(BuildDesign.project_id == project_id).order_by(BuildDesign.updated_at.desc())
    )
    settings_row = db.scalar(select(Setting).where(Setting.project_id == project_id))
    if settings_row is None:
        settings_row = db.scalar(select(Setting).where(Setting.project_id.is_(None)))

    report_id = str(uuid.uuid4())
    pdf_path = settings.storage_path / "reports" / f"{report_id}.pdf"
    summary = build_audit_pdf(
        pdf_path,
        project=project,
        levels=levels,
        elements=elements,
        deviations=deviations,
        reviews=reviews,
        defects=defects,
        latest_run=latest_run,
        reviewer_name=current_user.full_name,
        snapshots_b64=payload.snapshots_b64,
        design=latest_design,
        settings_row=settings_row,
        db=db,
    )
    stored_pdf_ref = store_artifact_file(f"reports/{report_id}.pdf", pdf_path, content_type="application/pdf")

    rep = Report(
        id=report_id,
        project_id=project_id,
        title=payload.title.strip(),
        file_path=stored_pdf_ref,
        reviewer_name=current_user.full_name,
        is_demo=bool(project.is_demo or project.is_sample),
        summary_json=summary,
        created_by=current_user.id,
    )
    db.add(rep)
    record_audit(
        db,
        action="report.generate",
        entity_type="report",
        entity_id=rep.id,
        project_id=project_id,
        user_id=current_user.id,
        details={"title": rep.title, "summary": summary},
    )
    db.commit()
    db.refresh(rep)
    return ReportOut.model_validate(rep)


@router.get("/{report_id}/download")
def download_report_pdf(
    report_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Response:
    rep = db.get(Report, report_id)
    if rep is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="PDF report not found")
    _ = get_authorized_project(db, rep.project_id, current_user)
    try:
        pdf_bytes = load_artifact_bytes(rep.file_path)
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="PDF report not found") from exc
    safe_filename = sanitize_upload_filename(f"{rep.title}.pdf", "audit_report.pdf")
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{safe_filename}"'},
    )
