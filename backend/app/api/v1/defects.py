from __future__ import annotations

import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Literal

import cv2
import numpy as np
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile, status
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_authorized_project, get_current_user, require_roles
from app.api.v1.ai import clear_ai_cache
from app.core.config import settings
from app.core.database import get_db
from app.core.guardrails import sanitize_and_validate_image_bytes
from app.core.storage import load_artifact_bytes, store_artifact_bytes
from app.core.upload_utils import read_upload_bounded
from app.models.entities import Defect, Element, Level, Photo, User
from app.services.audit import record_audit
from app.services.photo_bim_service import extract_surface_defect_candidates, is_likely_ui_screenshot

router = APIRouter(tags=["DefectVision Photos & Defects"])

ALLOWED_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp"}


class PhotoOut(BaseModel):
    id: str
    project_id: str
    element_id: str | None
    title: str
    location_label: str
    width_px: int
    height_px: int
    image_url: str
    created_at: datetime

    model_config = {"from_attributes": True}


class DefectCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_id: str
    photo_id: str
    element_id: str | None = None
    level_id: str | None = None
    title: str = Field(min_length=1, max_length=200)
    defect_type: str = Field(default="Structural Crack", max_length=64)
    severity: str = Field(default="minor", pattern="^(critical|minor|missing|uncertain)$")
    bbox_x_pct: float = Field(ge=0.0, le=100.0)
    bbox_y_pct: float = Field(ge=0.0, le=100.0)
    bbox_w_pct: float = Field(gt=0.0, le=100.0)
    bbox_h_pct: float = Field(gt=0.0, le=100.0)
    metric_label: str = Field(default="", max_length=80)
    source: str = Field(default="manual", pattern="^(manual|opencv_experimental|gemini_vision)$")
    confidence: float = Field(default=0.75, ge=0.0, le=1.0)
    review_status: Literal["unreviewed", "confirmed", "rejected"] = "unreviewed"
    assigned_to: str | None = Field(default=None, max_length=120)
    notes: str = Field(default="", max_length=2000)


class DefectUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    resolution_status: Literal["open", "in_progress", "resolved"] | None = None
    review_status: Literal["unreviewed", "confirmed", "rejected"] | None = None
    severity: Literal["critical", "minor", "missing", "uncertain"] | None = None
    element_id: str | None = None
    level_id: str | None = None
    assigned_to: str | None = Field(default=None, max_length=120)
    notes: str | None = Field(default=None, max_length=2000)


class DefectOut(BaseModel):
    id: str
    project_id: str
    photo_id: str
    element_id: str | None = None
    level_id: str | None = None
    title: str
    defect_type: str
    severity: str
    bbox_x_pct: float
    bbox_y_pct: float
    bbox_w_pct: float
    bbox_h_pct: float
    metric_label: str
    source: str
    resolution_status: str = "open"
    confidence: float = 0.5
    review_status: str = "unreviewed"
    assigned_to: str | None = None
    notes: str
    created_at: datetime

    model_config = {"from_attributes": True}


def _photo_to_out(p: Photo) -> PhotoOut:
    return PhotoOut(
        id=p.id,
        project_id=p.project_id,
        element_id=p.element_id,
        title=p.title,
        location_label=p.location_label,
        width_px=p.width_px,
        height_px=p.height_px,
        image_url=f"/api/v1/photos/{p.id}/image",
        created_at=p.created_at,
    )


@router.get("/photos/project/{project_id}", response_model=list[PhotoOut])
def list_project_photos(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[PhotoOut]:
    _ = get_authorized_project(db, project_id, current_user)
    rows = list(db.scalars(select(Photo).where(Photo.project_id == project_id).order_by(Photo.created_at.desc())))
    return [_photo_to_out(r) for r in rows]


@router.post("/photos/upload/{project_id}", response_model=PhotoOut, status_code=status.HTTP_201_CREATED)
async def upload_inspection_photo(
    project_id: str,
    title: str = Form("Site Inspection Photo"),
    location_label: str = Form("Site Structural Zone"),
    element_id: str | None = Form(None),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> PhotoOut:
    _proj = get_authorized_project(db, project_id, current_user, allow_shared_template=False, require_write=True)
    if element_id is not None:
        el = db.get(Element, element_id)
        if el is None or el.project_id != project_id:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Element not found for project")

    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_IMAGE_EXTS:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Allowed image formats: PNG, JPG, WEBP")

    max_bytes = settings.PHOTO_MAX_UPLOAD_MB * 1024 * 1024
    raw = await read_upload_bounded(
        file,
        max_bytes=max_bytes,
        empty_detail="Invalid image file size",
        oversized_detail="Invalid image file size",
    )
    clean_raw, width_px, height_px, img_content_type = await run_in_threadpool(
        sanitize_and_validate_image_bytes, raw, ext
    )

    photo_id = str(uuid.uuid4())
    stored_ref = store_artifact_bytes(f"photos/insp_{photo_id}{ext}", clean_raw, content_type=img_content_type)

    photo = Photo(
        id=photo_id,
        project_id=project_id,
        element_id=element_id,
        title=title.strip(),
        location_label=location_label.strip(),
        file_path=stored_ref,
        width_px=width_px,
        height_px=height_px,
        uploaded_by=current_user.id,
    )
    db.add(photo)
    record_audit(
        db,
        action="photo.upload",
        entity_type="photo",
        entity_id=photo.id,
        project_id=project_id,
        user_id=current_user.id,
        details={"title": photo.title},
    )
    db.commit()
    db.refresh(photo)
    return _photo_to_out(photo)


@router.get("/photos/{photo_id}/image")
def get_photo_image(
    photo_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Response:
    photo = db.get(Photo, photo_id)
    if photo is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Photo not found")
    _ = get_authorized_project(db, photo.project_id, current_user)
    try:
        data = load_artifact_bytes(photo.file_path)
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Photo not found") from exc
    ext = Path(photo.file_path).suffix.lower()
    media = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}.get(
        ext, "image/jpeg"
    )
    return Response(content=data, media_type=media)


@router.get("/defects/photo/{photo_id}", response_model=list[DefectOut])
def list_photo_defects(
    photo_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[DefectOut]:
    photo = db.get(Photo, photo_id)
    if photo is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Photo not found")
    _ = get_authorized_project(db, photo.project_id, current_user)
    rows = list(db.scalars(select(Defect).where(Defect.photo_id == photo_id).order_by(Defect.created_at.desc())))
    return [DefectOut.model_validate(r) for r in rows]


@router.post("/defects", response_model=DefectOut, status_code=status.HTTP_201_CREATED)
def create_defect_box(
    payload: DefectCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> DefectOut:
    _ = get_authorized_project(db, payload.project_id, current_user, allow_shared_template=False, require_write=True)
    photo = db.get(Photo, payload.photo_id)
    if photo is None or photo.project_id != payload.project_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Photo not found for project")

    if payload.element_id:
        el = db.get(Element, payload.element_id)
        if el is None or el.project_id != payload.project_id:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Element not found for project")
    if payload.level_id:
        lv = db.get(Level, payload.level_id)
        if lv is None or lv.project_id != payload.project_id:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Level not found for project")

    df = Defect(
        project_id=payload.project_id,
        photo_id=payload.photo_id,
        element_id=payload.element_id,
        level_id=payload.level_id,
        title=payload.title.strip(),
        defect_type=payload.defect_type.strip(),
        severity=payload.severity,
        bbox_x_pct=payload.bbox_x_pct,
        bbox_y_pct=payload.bbox_y_pct,
        bbox_w_pct=payload.bbox_w_pct,
        bbox_h_pct=payload.bbox_h_pct,
        metric_label=payload.metric_label.strip(),
        source=payload.source,
        confidence=payload.confidence,
        review_status=payload.review_status,
        assigned_to=payload.assigned_to.strip() if payload.assigned_to else None,
        notes=payload.notes.strip(),
        created_by=current_user.id,
    )
    db.add(df)
    record_audit(
        db,
        action="defect.create",
        entity_type="defect",
        entity_id=df.id,
        project_id=payload.project_id,
        user_id=current_user.id,
        details={"photo_id": payload.photo_id, "type": df.defect_type, "source": df.source},
    )
    db.commit()
    db.refresh(df)
    clear_ai_cache(df.project_id)
    return DefectOut.model_validate(df)


@router.patch("/defects/{defect_id}", response_model=DefectOut)
def update_defect_box(
    defect_id: str,
    payload: DefectUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> DefectOut:
    """Update defect remediation tracking status, severity, or notes."""
    df = db.get(Defect, defect_id)
    if df is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Defect not found")
    _ = get_authorized_project(db, df.project_id, current_user, allow_shared_template=False, require_write=True)
    updates = payload.model_dump(exclude_unset=True)
    if updates.get("element_id"):
        el = db.get(Element, str(updates["element_id"]))
        if el is None or el.project_id != df.project_id:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Element not found for project")
    if updates.get("level_id"):
        lv = db.get(Level, str(updates["level_id"]))
        if lv is None or lv.project_id != df.project_id:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Level not found for project")
    for k, v in updates.items():
        if isinstance(v, str):
            v = v.strip()
        setattr(df, k, v)
    record_audit(
        db,
        action="defect.update",
        entity_type="defect",
        entity_id=df.id,
        project_id=df.project_id,
        user_id=current_user.id,
        details={"resolution_status": df.resolution_status, "review_status": df.review_status},
    )
    db.commit()
    db.refresh(df)
    clear_ai_cache(df.project_id)
    return DefectOut.model_validate(df)


@router.delete("/defects/{defect_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_defect_box(
    defect_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> None:
    df = db.get(Defect, defect_id)
    if df is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Defect not found")
    _ = get_authorized_project(db, df.project_id, current_user, allow_shared_template=False, require_write=True)
    pid = df.project_id
    record_audit(
        db,
        action="defect.delete",
        entity_type="defect",
        entity_id=df.id,
        project_id=pid,
        user_id=current_user.id,
    )
    db.delete(df)
    db.commit()
    clear_ai_cache(pid)


@router.post("/defects/suggest-cracks/{photo_id}", response_model=dict[str, Any])
async def suggest_cracks_opencv(
    photo_id: str,
    min_confidence: float = Query(default=0.40, ge=0.1, le=0.95),
    max_candidates: int = Query(default=5, ge=1, le=12),
    min_area_ratio: float | None = Query(default=None, ge=0.0005, le=0.2),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> dict[str, Any]:
    """Filtered OpenCV edge/contour candidate areas for human review."""
    photo = db.get(Photo, photo_id)
    if photo is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Photo not found")
    _ = get_authorized_project(db, photo.project_id, current_user)
    try:
        raw_bytes = load_artifact_bytes(photo.file_path)
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Photo not found") from exc

    def _detect_edges(payload_bytes: bytes) -> list[dict[str, Any]]:
        arr = np.frombuffer(payload_bytes, dtype=np.uint8)
        bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if bgr is None:
            raise ValueError("Unable to decode image")
        img = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
        if is_likely_ui_screenshot(bgr, img):
            raise ValueError("This looks like a screenshot, upload a real site photo")
        candidates = extract_surface_defect_candidates(
            img,
            max_candidates=max_candidates,
            confidence_threshold=min_confidence,
            min_area_ratio=min_area_ratio,
        )
        return [
            {
                "bbox_x_pct": c.bbox_x_pct,
                "bbox_y_pct": c.bbox_y_pct,
                "bbox_w_pct": c.bbox_w_pct,
                "bbox_h_pct": c.bbox_h_pct,
                "defect_type": c.defect_type,
                "confidence": c.confidence,
                "review_status": c.review_status,
                "severity": c.severity,
                "metric_label": c.metric_label,
                "label": f"Candidate area for human review · {c.metric_label}",
            }
            for c in candidates
        ]

    try:
        suggestions = await run_in_threadpool(_detect_edges, raw_bytes)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    return {
        "photo_id": photo_id,
        "experimental_warning": (
            "Experimental OpenCV candidate areas for human review — requires confirmation/rejection by an engineer."
        ),
        "suggestions": suggestions,
    }
