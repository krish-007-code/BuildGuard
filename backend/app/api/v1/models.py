from __future__ import annotations

import logging
import uuid
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile, status
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_authorized_project, get_current_user, require_roles
from app.core.config import settings
from app.core.database import get_db
from app.core.logging_utils import log_event
from app.core.storage import load_artifact_bytes, store_artifact_file
from app.core.upload_utils import read_upload_bounded, sanitize_upload_filename
from app.core.ws import ws_hub
from app.models.entities import BimModel, Element, Level, User
from app.services.audit import record_audit
from app.services.ifc_parser import parse_ifc_file

logger = logging.getLogger("buildguard.models")
router = APIRouter(tags=["BIM Models & Elements"])


class BimModelOut(BaseModel):
    id: str
    project_id: str
    name: str
    file_format: str
    file_size_bytes: int
    schema_version: str | None
    element_count: int
    level_count: int
    parse_status: str
    parse_error: str | None

    model_config = {"from_attributes": True}


class ElementUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=200)
    category: str | None = Field(default=None, min_length=1, max_length=64)
    properties_json: dict[str, Any] | None = None


@router.get("/models/project/{project_id}", response_model=list[BimModelOut])
def list_project_models(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[BimModelOut]:
    _ = get_authorized_project(db, project_id, current_user, allow_shared_template=False, require_write=True)
    rows = list(
        db.scalars(select(BimModel).where(BimModel.project_id == project_id).order_by(BimModel.created_at.desc()))
    )
    return [BimModelOut.model_validate(r) for r in rows]


@router.post("/models/upload/{project_id}", response_model=BimModelOut, status_code=status.HTTP_201_CREATED)
async def upload_ifc_model(
    project_id: str,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> BimModelOut:
    _ = get_authorized_project(db, project_id, current_user, allow_shared_template=False, require_write=True)

    orig_name = sanitize_upload_filename(file.filename, "model.ifc")
    if Path(orig_name).suffix.lower() != ".ifc":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only .ifc files are supported")

    max_bytes = settings.MAX_UPLOAD_MB * 1024 * 1024
    size_detail = f"IFC size must be between 1 byte and {settings.MAX_UPLOAD_MB} MB"
    raw = await read_upload_bounded(
        file,
        max_bytes=max_bytes,
        empty_detail=size_detail,
        oversized_detail=size_detail,
    )

    if not raw.lstrip().startswith(b"ISO-10303-21;"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid IFC STEP header")

    model_id = str(uuid.uuid4())
    dest = settings.storage_path / "ifc" / f"{model_id}_{orig_name}"
    dest.write_bytes(raw)
    stored_ref = store_artifact_file(f"ifc/{model_id}_{orig_name}", dest, content_type="application/octet-stream")

    bim_model = BimModel(
        id=model_id,
        project_id=project_id,
        name=orig_name,
        file_path=stored_ref,
        file_format="ifc",
        file_size_bytes=len(raw),
        parse_status="parsing",
        created_by=current_user.id,
    )
    db.add(bim_model)
    db.commit()

    await ws_hub.publish(model_id, {"job_id": model_id, "stage": "parsing_ifc", "progress": 25})

    try:
        parsed = await run_in_threadpool(parse_ifc_file, dest)
    except Exception as exc:
        bim_model.parse_status = "failed"
        bim_model.parse_error = type(exc).__name__
        db.commit()
        log_event(
            logger,
            logging.WARNING,
            "ifc.parse_failed",
            project_id=project_id,
            error_type=type(exc).__name__,
        )
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Failed to parse IFC file. Ensure it is a valid IFC STEP document.",
        ) from exc

    # Clear prior seeded/placeholder levels & elements when a real IFC is imported
    existing_levels = list(db.scalars(select(Level).where(Level.project_id == project_id)))
    existing_elements = list(db.scalars(select(Element).where(Element.project_id == project_id)))
    for el in existing_elements:
        db.delete(el)
    for lv in existing_levels:
        db.delete(lv)
    db.flush()

    gid_to_level_id: dict[str, str] = {}
    for pl in parsed.levels:
        lvl = Level(
            project_id=project_id,
            bim_model_id=bim_model.id,
            ifc_global_id=pl.ifc_global_id,
            floor_number=pl.floor_number,
            name=pl.name,
            elevation_m=pl.elevation_m,
            height_m=pl.height_m,
            scale=1.0,
            stage="planned",
        )
        db.add(lvl)
        db.flush()
        if pl.ifc_global_id:
            gid_to_level_id[pl.ifc_global_id] = lvl.id

    fallback_level_id = next(iter(gid_to_level_id.values()), None)
    for pe in parsed.elements:
        lvl_id = gid_to_level_id.get(pe.level_global_id or "", fallback_level_id)
        db.add(
            Element(
                project_id=project_id,
                bim_model_id=bim_model.id,
                level_id=lvl_id,
                ifc_global_id=pe.ifc_global_id,
                ifc_type=pe.ifc_type,
                category=pe.category,
                name=pe.name,
                planned_x=pe.planned_x,
                planned_y=pe.planned_y,
                planned_z=pe.planned_z,
                dim_x=pe.dim_x,
                dim_y=pe.dim_y,
                dim_z=pe.dim_z,
                bbox_json=pe.bbox,
                properties_json=pe.properties,
            )
        )

    bim_model.schema_version = parsed.schema_version
    bim_model.level_count = len(parsed.levels)
    bim_model.element_count = len(parsed.elements)
    bim_model.parse_status = "ready"

    record_audit(
        db,
        action="bim_model.import",
        entity_type="bim_model",
        entity_id=bim_model.id,
        project_id=project_id,
        user_id=current_user.id,
        details={"elements": len(parsed.elements), "levels": len(parsed.levels), "schema": parsed.schema_version},
    )
    db.commit()
    db.refresh(bim_model)
    await ws_hub.publish(model_id, {"job_id": model_id, "stage": "ready", "progress": 100})
    return BimModelOut.model_validate(bim_model)


@router.get("/models/{model_id}/file")
def download_ifc_file(
    model_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Response:
    bim_model = db.get(BimModel, model_id)
    if bim_model is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="IFC file not found")
    _ = get_authorized_project(db, bim_model.project_id, current_user)
    try:
        data = load_artifact_bytes(bim_model.file_path)
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="IFC file not found") from exc
    safe_name = sanitize_upload_filename(bim_model.name, "model.ifc")
    return Response(
        content=data,
        media_type="application/octet-stream",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}"'},
    )


@router.patch("/elements/{element_id}", response_model=dict[str, Any])
def update_element(
    element_id: str,
    payload: ElementUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> dict[str, Any]:
    el = db.get(Element, element_id)
    if el is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Element not found")
    _ = get_authorized_project(db, el.project_id, current_user, allow_shared_template=False, require_write=True)
    updates = payload.model_dump(exclude_unset=True)
    for k, v in updates.items():
        setattr(el, k, v)
    record_audit(
        db,
        action="element.update",
        entity_type="element",
        entity_id=el.id,
        project_id=el.project_id,
        user_id=current_user.id,
        details=updates,
    )
    db.commit()
    return {"id": el.id, "name": el.name, "category": el.category}
