from __future__ import annotations

import logging
import uuid
from datetime import datetime
from typing import Any, Literal

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, UploadFile, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_authorized_project, get_current_user, require_roles
from app.api.v1.ws import ws_hub
from app.core.config import settings
from app.core.database import SessionLocal, get_db
from app.core.storage import store_artifact_file
from app.models.entities import (
    AlignmentRun,
    BackgroundJob,
    BuildDesign,
    Defect,
    Deviation,
    Element,
    Level,
    Project,
    Report,
    Review,
    Setting,
    User,
)
from app.services.audit import record_audit
from app.services.pdf_report import build_audit_pdf

logger = logging.getLogger("buildguard.jobs")
router = APIRouter(prefix="/jobs", tags=["Background Jobs"])


class BackgroundJobOut(BaseModel):
    id: str
    project_id: str | None
    job_type: str
    status: str
    progress_pct: int
    message: str
    result_json: dict[str, Any]
    error_message: str | None = None
    attempts: int
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class AsyncReportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(default="Structural Inspection Audit", min_length=1, max_length=200)
    report_type: Literal["audit", "site_inspection"] = "audit"
    snapshots_b64: list[str] = Field(default_factory=list, max_length=8)


def _execute_pdf_job(
    job_id: str,
    project_id: str,
    user_id: str,
    user_name: str,
    title: str,
    snapshots_b64: list[str],
    report_type: str = "audit",
) -> None:
    """Run PDF report generation cleanly off the request thread with persistent status & retries."""
    max_attempts = 2
    for attempt in range(1, max_attempts + 1):
        with SessionLocal() as db:
            job = db.get(BackgroundJob, job_id)
            project = db.get(Project, project_id)
            if job is None or project is None:
                return
            job.status = "running"
            job.attempts = attempt
            job.progress_pct = 20
            job.message = f"Rendering multi-page PDF report (attempt {attempt}/{max_attempts})"
            db.commit()
            ws_hub.publish_sync(job_id, {"job_id": job_id, "stage": "running", "progress": 20})

            try:
                levels = list(
                    db.scalars(select(Level).where(Level.project_id == project_id).order_by(Level.floor_number.asc()))
                )
                elements = list(
                    db.scalars(select(Element).where(Element.project_id == project_id).order_by(Element.name.asc()))
                )
                latest_run = db.scalar(
                    select(AlignmentRun)
                    .where(AlignmentRun.project_id == project_id, AlignmentRun.status == "completed")
                    .order_by(AlignmentRun.created_at.desc())
                )
                deviations = (
                    list(db.scalars(select(Deviation).where(Deviation.alignment_run_id == latest_run.id)))
                    if latest_run
                    else []
                )
                reviews = list(db.scalars(select(Review).where(Review.project_id == project_id)))
                defects = list(db.scalars(select(Defect).where(Defect.project_id == project_id)))
                latest_design = db.scalar(
                    select(BuildDesign)
                    .where(BuildDesign.project_id == project_id)
                    .order_by(BuildDesign.updated_at.desc())
                )
                settings_row = db.scalar(select(Setting).where(Setting.project_id == project_id)) or db.scalar(
                    select(Setting).where(Setting.project_id.is_(None))
                )

                from app.core.storage import load_artifact_bytes
                from app.models.entities import Photo
                from app.services.pdf_report import build_site_inspection_pdf

                report_id = str(uuid.uuid4())
                pdf_path = settings.storage_path / "reports" / f"{report_id}.pdf"
                if report_type == "site_inspection":
                    photos = list(
                        db.scalars(
                            select(Photo).where(Photo.project_id == project_id).order_by(Photo.created_at.desc())
                        )
                    )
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
                        reviewer_name=user_name,
                        snapshots_b64=snapshots_b64,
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
                        reviewer_name=user_name,
                        snapshots_b64=snapshots_b64,
                        design=latest_design,
                        settings_row=settings_row,
                        db=db,
                    )
                stored_ref = store_artifact_file(f"reports/{report_id}.pdf", pdf_path, content_type="application/pdf")
                rep = Report(
                    id=report_id,
                    project_id=project_id,
                    title=title,
                    file_path=stored_ref,
                    reviewer_name=user_name,
                    is_demo=bool(project.is_demo or project.is_sample),
                    summary_json=summary,
                    created_by=user_id,
                )
                db.add(rep)
                record_audit(
                    db,
                    action="report.generate_async",
                    entity_type="report",
                    entity_id=rep.id,
                    project_id=project_id,
                    user_id=user_id,
                    details={"job_id": job_id},
                )
                job.status = "completed"
                job.progress_pct = 100
                job.message = "PDF report ready"
                job.error_message = None
                job.result_json = {"report_id": rep.id, "title": rep.title}
                db.commit()
                ws_hub.publish_sync(
                    job_id,
                    {"job_id": job_id, "stage": "completed", "progress": 100, "report_id": rep.id},
                )
                return
            except Exception as exc:
                logger.warning("PDF background job %s attempt %s failed: %s", job_id, attempt, type(exc).__name__)
                if attempt >= max_attempts:
                    job.status = "failed"
                    job.progress_pct = 100
                    job.message = "Report generation failed"
                    job.error_message = type(exc).__name__
                    db.commit()
                    ws_hub.publish_sync(
                        job_id,
                        {"job_id": job_id, "stage": "failed", "progress": 100, "error": type(exc).__name__},
                    )


@router.post("/reports/generate/{project_id}", response_model=BackgroundJobOut, status_code=status.HTTP_202_ACCEPTED)
def enqueue_pdf_report_job(
    project_id: str,
    payload: AsyncReportRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> BackgroundJobOut:
    """Queue PDF generation in a background task and return a trackable job_id immediately."""
    _ = get_authorized_project(db, project_id, current_user)
    job = BackgroundJob(
        project_id=project_id,
        user_id=current_user.id,
        job_type="pdf_report",
        status="queued",
        progress_pct=5,
        message="Queued for PDF generation",
    )
    db.add(job)
    db.commit()
    db.refresh(job)
    background_tasks.add_task(
        _execute_pdf_job,
        job.id,
        project_id,
        current_user.id,
        current_user.full_name,
        payload.title.strip(),
        payload.snapshots_b64,
        payload.report_type,
    )
    return BackgroundJobOut.model_validate(job)


def _execute_photo_bim_job(
    job_id: str,
    *,
    clean_raw: bytes,
    ext: str,
    img_content_type: str,
    use_gemini: bool,
    user_id: str,
    project_name: str | None,
    location: str | None,
    project_id: str | None,
    known_height_m: float | None,
    known_floor_height_m: float | None,
    known_width_m: float | None,
) -> None:
    """Run Photo-to-BIM OpenCV + Gemini Vision + 3D materialization asynchronously with progress updates."""
    from app.api.v1.projects import persist_photo_bim_result
    from app.services.photo_bim_service import analyze_building_photo

    with SessionLocal() as db:
        job = db.get(BackgroundJob, job_id)
        user = db.get(User, user_id)
        if job is None or user is None:
            return
        job.status = "running"
        job.attempts = 1
        job.progress_pct = 25
        job.message = "Running OpenCV geometry & surface crack analysis..."
        db.commit()
        ws_hub.publish_sync(job_id, {"job_id": job_id, "stage": "running", "progress": 25})
        try:
            analysis = analyze_building_photo(
                clean_raw,
                ext=ext,
                gemini_api_key=settings.GEMINI_API_KEY if use_gemini else "",
                custom_name=project_name,
                known_height_m=known_height_m,
                known_floor_height_m=known_floor_height_m,
                known_width_m=known_width_m,
            )
            job.progress_pct = 70
            job.message = "Materializing 3D BIM levels, IFC model & defect links..."
            db.commit()
            ws_hub.publish_sync(job_id, {"job_id": job_id, "stage": "running", "progress": 70})

            result = persist_photo_bim_result(
                db=db,
                current_user=user,
                analysis=analysis,
                clean_raw=clean_raw,
                ext=ext,
                img_content_type=img_content_type,
                project_id=project_id,
                location=location,
            )
            job.project_id = result["project"]["id"]
            job.status = "completed"
            job.progress_pct = 100
            job.message = "3D BIM model & defects ready"
            job.error_message = None
            job.result_json = result
            db.commit()
            ws_hub.publish_sync(job_id, {"job_id": job_id, "stage": "completed", "progress": 100})
        except Exception as exc:
            logger.warning("Photo-to-BIM job %s failed: %s", job_id, exc)
            job.status = "failed"
            job.progress_pct = 100
            job.message = str(exc) if isinstance(exc, ValueError) else "Photo reconstruction failed"
            job.error_message = str(exc) if isinstance(exc, ValueError) else type(exc).__name__
            db.commit()
            ws_hub.publish_sync(
                job_id, {"job_id": job_id, "stage": "failed", "progress": 100, "error": job.error_message}
            )


@router.post("/from-photo", response_model=BackgroundJobOut, status_code=status.HTTP_202_ACCEPTED)
async def enqueue_photo_to_bim_job(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    project_name: str | None = Form(None),
    location: str | None = Form(None),
    project_id: str | None = Form(None),
    known_height_m: float | None = Form(None),
    known_floor_height_m: float | None = Form(None),
    known_width_m: float | None = Form(None),
    external_ai_consent: bool = Form(False),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> BackgroundJobOut:
    """Enqueue photo-to-3D BIM reconstruction with immediate job_id and progress polling."""
    from pathlib import Path

    from fastapi.concurrency import run_in_threadpool

    from app.api.v1.projects import ALLOWED_IMAGE_EXTS
    from app.core.guardrails import enforce_ai_access_and_quota, sanitize_and_validate_image_bytes
    from app.core.upload_utils import read_upload_bounded, sanitize_upload_filename

    if project_id:
        _ = get_authorized_project(db, project_id, current_user, allow_shared_template=False, require_write=True)
    enforce_ai_access_and_quota(db, current_user, consume=True)

    orig_name = sanitize_upload_filename(file.filename, "building_photo.jpg")
    ext = Path(orig_name).suffix.lower()
    if ext not in ALLOWED_IMAGE_EXTS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported image format. Allowed: .png, .jpg, .jpeg, .webp",
        )
    max_bytes = settings.PHOTO_MAX_UPLOAD_MB * 1024 * 1024
    size_detail = f"Image size must be between 1 byte and {settings.PHOTO_MAX_UPLOAD_MB} MB"
    raw = await read_upload_bounded(file, max_bytes=max_bytes, empty_detail=size_detail, oversized_detail=size_detail)
    clean_raw, _, _, img_content_type = await run_in_threadpool(sanitize_and_validate_image_bytes, raw, ext)
    use_gemini = bool(external_ai_consent or current_user.external_ai_consent)

    job = BackgroundJob(
        project_id=project_id,
        user_id=current_user.id,
        job_type="photo_bim",
        status="queued",
        progress_pct=10,
        message="Photo validated; starting 3D reconstruction...",
    )
    db.add(job)
    db.commit()
    db.refresh(job)
    background_tasks.add_task(
        _execute_photo_bim_job,
        job.id,
        clean_raw=clean_raw,
        ext=ext,
        img_content_type=img_content_type,
        use_gemini=use_gemini,
        user_id=current_user.id,
        project_name=project_name,
        location=location,
        project_id=project_id,
        known_height_m=known_height_m,
        known_floor_height_m=known_floor_height_m,
        known_width_m=known_width_m,
    )
    return BackgroundJobOut.model_validate(job)


@router.get("/{job_id}", response_model=BackgroundJobOut)
def get_job_status(
    job_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> BackgroundJobOut:
    """Poll status, progress percentage, error state, and result metadata for any background job."""
    job = db.get(BackgroundJob, job_id)
    if job is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")
    if job.project_id:
        _ = get_authorized_project(db, job.project_id, current_user)
    elif current_user.role != "admin" and job.user_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized to view this job")
    return BackgroundJobOut.model_validate(job)
