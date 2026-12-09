from __future__ import annotations

import logging
import math
import uuid
from pathlib import Path
from typing import Any

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_authorized_project, get_current_user, require_roles
from app.api.v1.ai import clear_ai_cache
from app.core.config import settings
from app.core.database import SessionLocal, get_db
from app.core.logging_utils import log_event
from app.core.upload_utils import assert_path_within_storage
from app.core.ws import ws_hub
from app.models.entities import AlignmentRun, BimModel, Element, Level, Project, Scan, User
from app.services.alignment_service import run_fpfh_ransac_icp, run_manual_3pt_alignment
from app.services.audit import record_audit
from app.services.scan_service import load_point_cloud

router = APIRouter(prefix="/alignment", tags=["Alignment"])
logger = logging.getLogger("buildguard.alignment")


class AutoAlignRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_id: str
    scan_id: str
    bim_model_id: str | None = None


class ManualAlignRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_id: str
    scan_id: str
    bim_model_id: str | None = None
    bim_points: list[list[float]] = Field(min_length=3, max_length=3)
    scan_points: list[list[float]] = Field(min_length=3, max_length=3)
    refine_icp: bool = True

    @field_validator("bim_points", "scan_points")
    @classmethod
    def _validate_finite_xyz(cls, pts: list[list[float]]) -> list[list[float]]:
        for pt in pts:
            if len(pt) != 3 or not all(isinstance(v, (int, float)) and math.isfinite(float(v)) for v in pt):
                raise ValueError("Each correspondence point must contain 3 finite numbers [x, y, z]")
        return pts


class AlignmentRunOut(BaseModel):
    id: str
    project_id: str
    bim_model_id: str | None
    scan_id: str
    method: str
    status: str
    progress_pct: int
    fitness: float | None
    inlier_rmse_m: float | None
    transform_matrix_json: list[list[float]]
    duration_ms: int | None
    error_message: str | None

    model_config = {"from_attributes": True}


def _execute_auto_alignment(run_id: str, project_id: str, scan_id: str) -> None:
    with SessionLocal() as db:
        run = db.get(AlignmentRun, run_id)
        scan = db.get(Scan, scan_id)
        if run is None or scan is None:
            return
        run.status = "running"
        db.commit()

        try:
            elements = list(db.scalars(select(Element).where(Element.project_id == project_id)))
            safe_scan_path = assert_path_within_storage(Path(scan.file_path), settings.storage_path)
            loaded = load_point_cloud(safe_scan_path)

            def on_progress(stage: str, pct: int) -> None:
                run.progress_pct = pct
                ws_hub.publish_sync(run_id, {"job_id": run_id, "stage": stage, "progress": pct})

            outcome = run_fpfh_ransac_icp(loaded.points, elements, progress_cb=on_progress)
            run.status = "completed"
            run.progress_pct = 100
            run.fitness = outcome.fitness
            run.inlier_rmse_m = outcome.inlier_rmse_m
            run.transform_matrix_json = outcome.transform_matrix
            run.duration_ms = outcome.duration_ms

            proj = db.get(Project, project_id)
            if proj is not None:
                proj.rms_error_mm = round(outcome.inlier_rmse_m * 1000.0, 2)

            db.commit()
            clear_ai_cache(project_id)
            ws_hub.publish_sync(
                run_id,
                {
                    "job_id": run_id,
                    "stage": "completed",
                    "progress": 100,
                    "fitness": outcome.fitness,
                    "inlier_rmse_m": outcome.inlier_rmse_m,
                },
            )
        except Exception as exc:
            log_event(
                logger,
                logging.ERROR,
                "alignment.auto_failed",
                project_id=project_id,
                run_id=run_id,
                error_type=type(exc).__name__,
            )
            safe_err = "Alignment failed during point-cloud registration."
            run.status = "failed"
            run.error_message = safe_err
            db.commit()
            clear_ai_cache(project_id)
            ws_hub.publish_sync(
                run_id,
                {"job_id": run_id, "stage": "failed", "progress": 0, "error": safe_err},
            )


@router.get("/project/{project_id}", response_model=list[AlignmentRunOut])
def list_alignment_runs(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[AlignmentRunOut]:
    _ = get_authorized_project(db, project_id, current_user)
    rows = list(
        db.scalars(
            select(AlignmentRun).where(AlignmentRun.project_id == project_id).order_by(AlignmentRun.created_at.desc())
        )
    )
    return [AlignmentRunOut.model_validate(r) for r in rows]


@router.get("/{run_id}", response_model=AlignmentRunOut)
def get_alignment_run(
    run_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> AlignmentRunOut:
    run = db.get(AlignmentRun, run_id)
    if run is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Alignment run not found")
    _ = get_authorized_project(db, run.project_id, current_user)
    return AlignmentRunOut.model_validate(run)


@router.post("/run", response_model=AlignmentRunOut, status_code=status.HTTP_202_ACCEPTED)
def start_auto_alignment(
    payload: AutoAlignRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> AlignmentRunOut:
    _ = get_authorized_project(db, payload.project_id, current_user, allow_shared_template=False, require_write=True)
    scan = db.get(Scan, payload.scan_id)
    if scan is None or scan.project_id != payload.project_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Scan not found for project")

    bim_id = payload.bim_model_id
    if bim_id:
        explicit_bim = db.get(BimModel, bim_id)
        if explicit_bim is None or explicit_bim.project_id != payload.project_id:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="BIM model not found for project")
    else:
        latest_bim = db.scalar(
            select(BimModel).where(BimModel.project_id == payload.project_id).order_by(BimModel.created_at.desc())
        )
        bim_id = latest_bim.id if latest_bim else None

    run = AlignmentRun(
        id=str(uuid.uuid4()),
        project_id=payload.project_id,
        bim_model_id=bim_id,
        scan_id=scan.id,
        method="auto_fpfh_ransac_icp",
        status="queued",
        progress_pct=0,
        created_by=current_user.id,
    )
    db.add(run)
    record_audit(
        db,
        action="alignment.start",
        entity_type="alignment_run",
        entity_id=run.id,
        project_id=payload.project_id,
        user_id=current_user.id,
        details={"method": "auto_fpfh_ransac_icp", "scan_id": scan.id},
    )
    db.commit()
    db.refresh(run)

    background_tasks.add_task(_execute_auto_alignment, run.id, payload.project_id, scan.id)
    return AlignmentRunOut.model_validate(run)


@router.post("/manual", response_model=AlignmentRunOut, status_code=status.HTTP_201_CREATED)
def run_manual_alignment(
    payload: ManualAlignRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> AlignmentRunOut:
    _ = get_authorized_project(db, payload.project_id, current_user, allow_shared_template=False, require_write=True)
    scan = db.get(Scan, payload.scan_id)
    if scan is None or scan.project_id != payload.project_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Scan not found for project")

    if payload.bim_model_id:
        explicit_bim = db.get(BimModel, payload.bim_model_id)
        if explicit_bim is None or explicit_bim.project_id != payload.project_id:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="BIM model not found for project")

    elements = list(db.scalars(select(Element).where(Element.project_id == payload.project_id)))
    safe_scan_path = assert_path_within_storage(Path(scan.file_path), settings.storage_path)
    loaded = load_point_cloud(safe_scan_path)
    outcome = run_manual_3pt_alignment(
        loaded.points,
        elements,
        payload.bim_points,
        payload.scan_points,
        refine_icp=payload.refine_icp,
    )

    run = AlignmentRun(
        id=str(uuid.uuid4()),
        project_id=payload.project_id,
        bim_model_id=payload.bim_model_id,
        scan_id=scan.id,
        method="manual_3pt_icp" if payload.refine_icp else "manual_3pt_svd",
        status="completed",
        progress_pct=100,
        fitness=outcome.fitness,
        inlier_rmse_m=outcome.inlier_rmse_m,
        transform_matrix_json=outcome.transform_matrix,
        manual_points_json={"bim": payload.bim_points, "scan": payload.scan_points},
        duration_ms=outcome.duration_ms,
        created_by=current_user.id,
    )
    db.add(run)
    proj = db.get(Project, payload.project_id)
    if proj is not None:
        proj.rms_error_mm = round(outcome.inlier_rmse_m * 1000.0, 2)

    record_audit(
        db,
        action="alignment.manual",
        entity_type="alignment_run",
        entity_id=run.id,
        project_id=payload.project_id,
        user_id=current_user.id,
        details={"fitness": outcome.fitness, "rmse_m": outcome.inlier_rmse_m},
    )
    db.commit()
    db.refresh(run)
    clear_ai_cache(payload.project_id)
    return AlignmentRunOut.model_validate(run)


@router.post("/demo-benchmark/{project_id}", response_model=dict[str, Any])
def load_demo_benchmark_into_project(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> dict[str, Any]:
    """Generate & attach the verified 5-floor IFC + noisy PLY benchmark dataset to a project."""
    from app.core.config import settings
    from app.services.demo_generator import generate_benchmark_building
    from app.services.ifc_parser import parse_ifc_file
    from app.services.scan_service import build_spatial_octree

    project = get_authorized_project(db, project_id, current_user, allow_shared_template=False, require_write=True)

    bench_dir = settings.storage_path / "demo_benchmark" / project_id
    bench = generate_benchmark_building(bench_dir)
    parsed = parse_ifc_file(bench.ifc_path)

    for el in db.scalars(select(Element).where(Element.project_id == project_id)):
        db.delete(el)
    for lv in db.scalars(select(Level).where(Level.project_id == project_id)):
        db.delete(lv)
    db.flush()

    bim_model = BimModel(
        project_id=project_id,
        name=bench.ifc_path.name,
        file_path=str(bench.ifc_path),
        file_format="ifc",
        file_size_bytes=bench.ifc_path.stat().st_size,
        schema_version=parsed.schema_version,
        level_count=len(parsed.levels),
        element_count=len(parsed.elements),
        parse_status="ready",
        created_by=current_user.id,
    )
    db.add(bim_model)
    db.flush()

    gid_map: dict[str, str] = {}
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
            stage="cured",
        )
        db.add(lvl)
        db.flush()
        if pl.ifc_global_id:
            gid_map[pl.ifc_global_id] = lvl.id

    fallback_lvl = next(iter(gid_map.values()), None)
    for pe in parsed.elements:
        db.add(
            Element(
                project_id=project_id,
                bim_model_id=bim_model.id,
                level_id=gid_map.get(pe.level_global_id or "", fallback_lvl),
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

    loaded = load_point_cloud(bench.ply_path)
    scan_id = str(uuid.uuid4())
    octree_dir = settings.storage_path / "octrees" / scan_id
    build_spatial_octree(loaded.points, loaded.colors, octree_dir)
    scan = Scan(
        id=scan_id,
        project_id=project_id,
        name=bench.ply_path.name,
        file_path=str(bench.ply_path),
        file_format="ply",
        file_size_bytes=bench.ply_path.stat().st_size,
        point_count=int(len(loaded.points)),
        octree_dir=str(octree_dir),
        bounds_json=loaded.bounds,
        noise_sigma_mm=loaded.noise_sigma_mm,
        upload_status="ready",
        created_by=current_user.id,
    )
    db.add(scan)
    project.is_demo = True
    db.commit()

    return {
        "bim_model_id": bim_model.id,
        "scan_id": scan.id,
        "truth_summary": bench.truth_summary,
    }
