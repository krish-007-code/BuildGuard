from __future__ import annotations

import csv
import io
import uuid
from datetime import datetime
from typing import Any, Literal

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
    Photo,
    Report,
    Review,
    Setting,
    User,
)
from app.services.audit import record_audit
from app.services.pdf_report import build_audit_pdf, build_site_inspection_pdf
from app.services.photo_bim_service import compute_photo_boq_estimate, conceptual_estimate_label
from app.services.pptx_report import build_project_pptx

router = APIRouter(prefix="/reports", tags=["Reports"])


class GenerateReportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(default="Structural Inspection Audit", min_length=1, max_length=200)
    report_type: Literal["audit", "site_inspection"] = "audit"
    snapshots_b64: list[str] = Field(default_factory=list, max_length=8)


class ExportPptxRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(default="BuildGuard Executive Presentation", min_length=1, max_length=200)
    snapshots_b64: list[str] = Field(default_factory=list, max_length=4)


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
    if payload.report_type == "site_inspection":
        photos = list(db.scalars(select(Photo).where(Photo.project_id == project_id).order_by(Photo.created_at.desc())))
        photo_bytes_map: dict[str, bytes] = {}
        for ph in photos[:3]:
            try:
                photo_bytes_map[ph.id] = load_artifact_bytes(ph.file_path)
            except Exception:
                continue
        summary = build_site_inspection_pdf(
            pdf_path,
            project=project,
            levels=levels,
            elements=elements,
            deviations=deviations,
            reviews=reviews,
            defects=defects,
            photos=photos,
            photo_bytes_map=photo_bytes_map,
            latest_run=latest_run,
            reviewer_name=current_user.full_name,
            snapshots_b64=payload.snapshots_b64,
            design=latest_design,
            settings_row=settings_row,
            db=db,
        )
    else:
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


@router.post("/export/{project_id}/pptx")
def export_project_pptx(
    project_id: str,
    payload: ExportPptxRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> Response:
    """Generate and stream a multi-slide PowerPoint presentation (.pptx) for the active project."""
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
    settings_row = db.scalar(select(Setting).where(Setting.project_id == project_id)) or db.scalar(
        select(Setting).where(Setting.project_id.is_(None))
    )

    pptx_path = settings.storage_path / "reports" / f"deck_{uuid.uuid4().hex}.pptx"
    build_project_pptx(
        pptx_path,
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
    )
    pptx_bytes = pptx_path.read_bytes()
    safe_name = sanitize_upload_filename(f"{project.name}_presentation.pptx", "buildguard_presentation.pptx")
    record_audit(
        db,
        action="report.export_pptx",
        entity_type="project",
        entity_id=project_id,
        project_id=project_id,
        user_id=current_user.id,
        details={"title": payload.title},
    )
    db.commit()
    return Response(
        content=pptx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.presentationml.presentation",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}"'},
    )


def _csv_safe(val: Any) -> str:
    txt = str(val if val is not None else "")
    if txt and txt[0] in ("=", "+", "-", "@", "\t", "\r"):
        return f"'{txt}"
    return txt


@router.get("/export/{project_id}/csv")
def export_project_csv(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Response:
    """Export unified CSV of structural elements, deviations, defect candidates, and BOQ costs."""
    project = get_authorized_project(db, project_id, current_user)
    levels = list(db.scalars(select(Level).where(Level.project_id == project_id).order_by(Level.floor_number.asc())))
    elements = list(db.scalars(select(Element).where(Element.project_id == project_id).order_by(Element.name.asc())))
    latest_run = db.scalar(
        select(AlignmentRun)
        .where(AlignmentRun.project_id == project_id, AlignmentRun.status == "completed")
        .order_by(AlignmentRun.created_at.desc())
    )
    dev_map = (
        {d.element_id: d for d in db.scalars(select(Deviation).where(Deviation.alignment_run_id == latest_run.id))}
        if latest_run
        else {}
    )
    defects = list(db.scalars(select(Defect).where(Defect.project_id == project_id)))
    level_name_by_id = {lv.id: lv.name for lv in levels}

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        ["Section", "Name / Title", "Category / Type", "Level / Location", "Metric / Dimensions", "Status", "Notes"]
    )
    for el in elements:
        dev = dev_map.get(el.id)
        dev_str = f"{dev.abs_offset_mm:.1f} mm" if dev and dev.abs_offset_mm is not None else "Not scanned"
        writer.writerow(
            [
                "ELEMENT",
                _csv_safe(el.name),
                _csv_safe(el.category),
                _csv_safe(level_name_by_id.get(el.level_id or "", "All")),
                f"{el.dim_x:.2f}x{el.dim_y:.2f}x{el.dim_z:.2f}m | {dev_str}",
                _csv_safe(dev.status if dev else "planned"),
                "",
            ]
        )
    for df in defects:
        writer.writerow(
            [
                "DEFECT",
                _csv_safe(df.title),
                _csv_safe(df.defect_type),
                _csv_safe(df.assigned_to or "Unassigned"),
                f"{df.metric_label} ({round((df.confidence or 0.5) * 100)}%)",
                f"{df.severity} / {df.review_status}",
                _csv_safe(df.notes),
            ]
        )
    pillars_per_fl = max(4, round(sum(1 for e in elements if "col" in e.category.lower()) / max(1, len(levels))))
    c_m3, st_t, gl_m2, gfa_m2, cost_inr, cost_usd = compute_photo_boq_estimate(
        plot_width_m=float(project.plot_width or 12.0),
        plot_depth_m=float(project.plot_depth or 10.5),
        floors=max(1, len(levels)),
        footprint_shape=str(project.footprint_shape or "rectangle"),
        structural_system=str(project.structural_system or "rcc"),
        foundation_type=str(project.foundation_type or "raft"),
        pillars_per_floor=pillars_per_fl,
        rate_overrides=project.boq_rates_json or None,
    )
    writer.writerow(
        [
            "BOQ_SUMMARY",
            _csv_safe(project.name),
            _csv_safe(conceptual_estimate_label()),
            f"{len(levels)} Floors / {gfa_m2} m2 GFA",
            f"Concrete {c_m3} m3 | Steel {st_t} t | Glazing {gl_m2} m2",
            f"INR {cost_inr:,.0f}",
            f"USD ~${cost_usd:,.0f}",
        ]
    )
    safe_name = sanitize_upload_filename(f"{project.name}_audit_export.csv", "buildguard_export.csv")
    return Response(
        content=buf.getvalue().encode("utf-8-sig"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}"'},
    )
