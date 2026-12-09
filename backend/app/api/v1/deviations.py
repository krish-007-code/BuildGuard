from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.api.deps import get_authorized_project, get_current_user, require_roles
from app.api.v1.ai import clear_ai_cache
from app.core.database import get_db
from app.core.storage import materialize_artifact_temp_path
from app.models.entities import AlignmentRun, Deviation, Element, Scan, Setting, User
from app.services.alignment_service import compute_element_deviations
from app.services.audit import record_audit
from app.services.scan_service import load_point_cloud

router = APIRouter(prefix="/deviations", tags=["Deviations"])


class DeviationOut(BaseModel):
    id: str
    project_id: str
    element_id: str
    scan_id: str
    alignment_run_id: str
    signed_offset_mm: float | None
    abs_offset_mm: float | None
    scanned_x: float | None
    scanned_y: float | None
    scanned_z: float | None
    scan_noise_mm: float | None
    coverage_ratio: float
    point_count_near: int
    status: str
    computed_at: datetime
    element_name: str = ""
    element_category: str = ""

    model_config = {"from_attributes": True}


@router.post("/compute/{alignment_run_id}", response_model=list[DeviationOut])
def compute_deviations_for_run(
    alignment_run_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> list[DeviationOut]:
    run = db.get(AlignmentRun, alignment_run_id)
    if run is None or run.status != "completed":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Completed alignment run not found",
        )
    _ = get_authorized_project(db, run.project_id, current_user, allow_shared_template=False, require_write=True)
    scan = db.get(Scan, run.scan_id)
    if scan is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Scan not found")

    elements = list(db.scalars(select(Element).where(Element.project_id == run.project_id)))
    el_map = {e.id: e for e in elements}

    settings_row = db.scalar(select(Setting).where(Setting.project_id == run.project_id))
    if settings_row is None:
        settings_row = db.scalar(select(Setting).where(Setting.project_id.is_(None)))
    if settings_row is None:
        settings_row = Setting(project_id=None)
        db.add(settings_row)
        db.flush()

    with materialize_artifact_temp_path(scan.file_path, suffix=f".{scan.file_format}") as safe_scan_path:
        loaded = load_point_cloud(safe_scan_path)
    outcomes = compute_element_deviations(
        loaded.points,
        run.transform_matrix_json,
        elements,
        settings_row,
    )

    # Remove older deviations for this specific alignment run if recomputed
    db.execute(delete(Deviation).where(Deviation.alignment_run_id == run.id))
    db.flush()

    created: list[Deviation] = []
    for oc in outcomes:
        row = Deviation(
            project_id=run.project_id,
            element_id=oc.element_id,
            scan_id=scan.id,
            alignment_run_id=run.id,
            signed_offset_mm=oc.signed_offset_mm,
            abs_offset_mm=oc.abs_offset_mm,
            scanned_x=oc.scanned_x,
            scanned_y=oc.scanned_y,
            scanned_z=oc.scanned_z,
            scan_noise_mm=oc.scan_noise_mm,
            coverage_ratio=oc.coverage_ratio,
            point_count_near=oc.point_count_near,
            status=oc.status,
        )
        db.add(row)
        created.append(row)

    record_audit(
        db,
        action="deviations.compute",
        entity_type="alignment_run",
        entity_id=run.id,
        project_id=run.project_id,
        user_id=current_user.id,
        details={"count": len(created), "scan_id": scan.id},
    )
    db.commit()
    clear_ai_cache(run.project_id)

    out: list[DeviationOut] = []
    for row in created:
        db.refresh(row)
        el = el_map.get(row.element_id)
        item = DeviationOut.model_validate(row)
        item.element_name = el.name if el else ""
        item.element_category = el.category if el else ""
        out.append(item)
    return out


@router.get("/project/{project_id}", response_model=list[DeviationOut])
def list_latest_project_deviations(
    project_id: str,
    alignment_run_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[DeviationOut]:
    _ = get_authorized_project(db, project_id, current_user)
    run_id = alignment_run_id
    if run_id:
        scoped_run = db.scalar(
            select(AlignmentRun).where(AlignmentRun.id == run_id, AlignmentRun.project_id == project_id)
        )
        if scoped_run is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Alignment run not found for project")
    else:
        latest_run = db.scalar(
            select(AlignmentRun)
            .where(AlignmentRun.project_id == project_id, AlignmentRun.status == "completed")
            .order_by(AlignmentRun.created_at.desc())
        )
        if latest_run is None:
            return []
        run_id = latest_run.id

    rows = list(db.scalars(select(Deviation).where(Deviation.alignment_run_id == run_id)))
    el_map = {e.id: e for e in db.scalars(select(Element).where(Element.project_id == project_id))}
    out: list[DeviationOut] = []
    for row in rows:
        el = el_map.get(row.element_id)
        item = DeviationOut.model_validate(row)
        item.element_name = el.name if el else ""
        item.element_category = el.category if el else ""
        out.append(item)
    return out
