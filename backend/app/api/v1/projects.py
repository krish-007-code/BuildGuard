import shutil
import time
import uuid
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile, status
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.deps import get_authorized_project, get_current_user, require_roles
from app.api.v1.build_designs import _compute_rough_estimates, materialize_design_bim
from app.core.config import settings
from app.core.database import get_db
from app.core.guardrails import enforce_ai_access_and_quota, sanitize_and_validate_image_bytes
from app.core.storage import get_storage, load_artifact_bytes, store_artifact_bytes
from app.core.upload_utils import read_upload_bounded, sanitize_upload_filename
from app.models.entities import (
    AlignmentRun,
    BimModel,
    BuildDesign,
    Defect,
    Deviation,
    Element,
    Level,
    Photo,
    Project,
    ProjectMember,
    Report,
    Review,
    Scan,
    User,
)
from app.schemas.project import (
    BoqRatesUpdate,
    ElementOut,
    LevelOut,
    ProjectAssumptionsUpdate,
    ProjectCreate,
    ProjectMemberCreate,
    ProjectMemberOut,
    ProjectOut,
    ProjectTreeOut,
    ProjectUpdate,
)
from app.services.audit import record_audit
from app.services.photo_bim_service import (
    SURVEY_DISCLAIMER,
    PhotoBimAnalysis,
    analyze_building_photo,
    build_photo_floors_payload,
    compute_photo_boq_estimate,
    conceptual_estimate_label,
)

router = APIRouter(prefix="/projects", tags=["Projects"])

ALLOWED_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp"}


def _serialize_project_with_counts(
    project: Project,
    level_count: int,
    element_count: int,
    scan_count: int,
    bim_count: int,
) -> ProjectOut:
    return ProjectOut(
        id=project.id,
        name=project.name,
        category=project.category,
        type_tag=project.type_tag,
        location=project.location,
        client=project.client,
        footprint_shape=project.footprint_shape,
        foundation_type=project.foundation_type,
        structural_system=project.structural_system,
        plot_width=project.plot_width,
        plot_depth=project.plot_depth,
        show_crane=project.show_crane,
        is_demo=project.is_demo,
        is_sample=bool(project.is_sample or project.is_demo),
        reconstruction_confidence=project.reconstruction_confidence,
        accuracy_note=project.accuracy_note,
        photo_path=project.photo_path,
        health_score=project.health_score,
        progress_4d=project.progress_4d,
        rms_error_mm=project.rms_error_mm,
        telemetry_json=project.telemetry_json,
        trend_4d_json=project.trend_4d_json,
        boq_rates_json=project.boq_rates_json or {},
        created_at=project.created_at,
        updated_at=project.updated_at,
        level_count=int(level_count),
        element_count=int(element_count),
        scan_count=int(scan_count),
        bim_model_count=int(bim_count),
    )


def _serialize_project(db: Session, project: Project) -> ProjectOut:
    level_count = db.scalar(select(func.count(Level.id)).where(Level.project_id == project.id)) or 0
    element_count = db.scalar(select(func.count(Element.id)).where(Element.project_id == project.id)) or 0
    scan_count = db.scalar(select(func.count(Scan.id)).where(Scan.project_id == project.id)) or 0
    bim_count = db.scalar(select(func.count(BimModel.id)).where(BimModel.project_id == project.id)) or 0
    return _serialize_project_with_counts(project, level_count, element_count, scan_count, bim_count)


def _grouped_counts(db: Session, model: type[Any], project_ids: list[str]) -> dict[str, int]:
    if not project_ids:
        return {}
    rows = db.execute(
        select(model.project_id, func.count(model.id))
        .where(model.project_id.in_(project_ids))
        .group_by(model.project_id)
    ).all()
    return {str(row[0]): int(row[1]) for row in rows}


@router.get("", response_model=list[ProjectOut])
def list_projects(
    response: Response,
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=200, ge=1, le=500),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[ProjectOut]:
    base_stmt = select(Project)
    if current_user.role != "admin":
        member_pids = select(ProjectMember.project_id).where(ProjectMember.user_id == current_user.id)
        base_stmt = base_stmt.where(
            or_(
                Project.created_by == current_user.id,
                Project.is_demo.is_(True),
                Project.is_sample.is_(True),
                Project.id.in_(member_pids),
            )
        )
    total = int(db.scalar(select(func.count()).select_from(base_stmt.subquery())) or 0)
    response.headers["X-Total-Count"] = str(total)
    rows = list(db.scalars(base_stmt.order_by(Project.created_at.desc()).offset(skip).limit(limit)))
    pids = [r.id for r in rows]
    lvl_counts = _grouped_counts(db, Level, pids)
    el_counts = _grouped_counts(db, Element, pids)
    scan_counts = _grouped_counts(db, Scan, pids)
    bim_counts = _grouped_counts(db, BimModel, pids)
    return [
        _serialize_project_with_counts(
            row,
            lvl_counts.get(row.id, 0),
            el_counts.get(row.id, 0),
            scan_counts.get(row.id, 0),
            bim_counts.get(row.id, 0),
        )
        for row in rows
    ]


@router.post("", response_model=ProjectOut, status_code=status.HTTP_201_CREATED)
def create_project(
    payload: ProjectCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> ProjectOut:
    project = Project(
        name=payload.name.strip(),
        category=payload.category.strip(),
        type_tag=payload.type_tag.strip(),
        location=payload.location.strip(),
        client=payload.client.strip(),
        footprint_shape=payload.footprint_shape,
        foundation_type=payload.foundation_type,
        structural_system=payload.structural_system,
        plot_width=payload.plot_width,
        plot_depth=payload.plot_depth,
        show_crane=payload.show_crane,
        is_demo=False,
        is_sample=False,
        health_score=100.0,
        progress_4d=0.0,
        rms_error_mm=None,
        telemetry_json={"note": "No live sensor telemetry connected"},
        trend_4d_json=[],
        created_by=current_user.id,
    )
    db.add(project)
    db.flush()

    for idx in range(payload.initial_floors):
        floor_num = idx + 1
        lvl = Level(
            project_id=project.id,
            floor_number=floor_num,
            name=f"Level {floor_num}",
            elevation_m=round(idx * 3.4, 2),
            height_m=3.4,
            scale=1.0,
            stage="planned",
        )
        db.add(lvl)

    record_audit(
        db,
        action="project.create",
        entity_type="project",
        entity_id=project.id,
        project_id=project.id,
        user_id=current_user.id,
        details={"name": project.name, "initial_floors": payload.initial_floors},
    )
    db.commit()
    db.refresh(project)
    return _serialize_project(db, project)


def persist_photo_bim_result(
    *,
    db: Session,
    current_user: User,
    analysis: PhotoBimAnalysis,
    clean_raw: bytes,
    ext: str,
    img_content_type: str,
    project_id: str | None = None,
    location: str | None = None,
) -> dict[str, Any]:
    """Persist photo reconstruction into Project, Levels, BIM Elements (with 3D level/element links for defects)."""
    if project_id:
        project = get_authorized_project(db, project_id, current_user, allow_shared_template=False, require_write=True)
        project.footprint_shape = analysis.footprint_shape
        project.foundation_type = analysis.foundation_type
        project.structural_system = analysis.structural_system
        project.plot_width = analysis.plot_width_m
        project.plot_depth = analysis.plot_depth_m
        project.reconstruction_confidence = analysis.confidence
        project.accuracy_note = analysis.accuracy_note
    else:
        project = Project(
            name=analysis.building_name,
            category="Photo BIM Reconstruction",
            type_tag="PhotoBIM",
            location=(location or "").strip() or "Field Site Photo",
            client=current_user.full_name,
            footprint_shape=analysis.footprint_shape,
            foundation_type=analysis.foundation_type,
            structural_system=analysis.structural_system,
            plot_width=analysis.plot_width_m,
            plot_depth=analysis.plot_depth_m,
            show_crane=True,
            is_demo=False,
            is_sample=False,
            reconstruction_confidence=analysis.confidence,
            accuracy_note=analysis.accuracy_note,
            health_score=max(65.0, round(96.0 - len(analysis.defects) * 6.0, 1)),
            progress_4d=45.0,
            rms_error_mm=None,
            telemetry_json={
                "source": analysis.analysis_mode,
                "scale_status": analysis.scale_status,
                "floor_height_m": analysis.floor_height_m,
                "wall_material": "Brick / AAC Block",
            },
            trend_4d_json=[],
            boq_rates_json={},
            created_by=current_user.id,
        )
        db.add(project)
        db.flush()

    storage = get_storage()
    for old_ext in ALLOWED_IMAGE_EXTS:
        storage.delete(f"photos/project_{project.id}{old_ext}")
    _ = store_artifact_bytes(f"photos/project_{project.id}{ext}", clean_raw, content_type=img_content_type)
    project.photo_path = f"/api/v1/projects/{project.id}/photo?v={int(time.time())}"

    floors_payload = build_photo_floors_payload(
        floors=analysis.floors,
        floor_height_m=analysis.floor_height_m,
        pillars_per_floor=analysis.pillars_per_floor,
        footprint_shape=analysis.footprint_shape,
    )
    concrete, steel, gfa = _compute_rough_estimates(
        analysis.plot_width_m, analysis.plot_depth_m, floors_payload, analysis.footprint_shape
    )
    design = BuildDesign(
        project_id=project.id,
        name=analysis.building_name,
        footprint_shape=analysis.footprint_shape,
        foundation_type=analysis.foundation_type,
        structural_system=analysis.structural_system,
        plot_width=analysis.plot_width_m,
        plot_depth=analysis.plot_depth_m,
        floors_json=floors_payload,
        rough_concrete_m3=concrete,
        rough_steel_tons=steel,
        gross_floor_area_m2=gfa,
        created_by=current_user.id,
    )
    db.add(design)
    db.flush()

    bim_info = materialize_design_bim(design, db, current_user, generate_scan=False)

    created_levels = list(
        db.scalars(select(Level).where(Level.project_id == project.id).order_by(Level.floor_number.asc()))
    )
    created_elements = list(db.scalars(select(Element).where(Element.project_id == project.id)))

    insp_photo_id = str(uuid.uuid4())
    insp_stored = store_artifact_bytes(f"photos/insp_{insp_photo_id}{ext}", clean_raw, content_type=img_content_type)
    photo_row = Photo(
        id=insp_photo_id,
        project_id=project.id,
        element_id=created_elements[0].id if created_elements else None,
        title=f"{analysis.building_name} — Source Photo",
        location_label=(location or "").strip() or "Uploaded Building Photo",
        file_path=insp_stored,
        width_px=analysis.width_px,
        height_px=analysis.height_px,
        uploaded_by=current_user.id,
    )
    db.add(photo_row)
    db.flush()

    defect_source = "gemini_vision" if analysis.analysis_mode == "gemini_vision" else "opencv_experimental"
    saved_defects: list[dict[str, Any]] = []
    for d in analysis.defects:
        # Link candidate defect to matching vertical floor level & wall/column element by bbox Y center
        linked_level_id: str | None = None
        linked_element_id: str | None = None
        if created_levels:
            cy_frac = max(0.0, min(0.999, (d.bbox_y_pct + d.bbox_h_pct * 0.5) / 100.0))
            lvl_idx = int((1.0 - cy_frac) * len(created_levels))
            lvl_idx = max(0, min(len(created_levels) - 1, lvl_idx))
            linked_level_id = created_levels[lvl_idx].id
            lvl_els = [el for el in created_elements if el.level_id == linked_level_id]
            pref = next((el for el in lvl_els if "wall" in el.category.lower() or "col" in el.category.lower()), None)
            chosen_el = pref if pref is not None else (lvl_els[0] if lvl_els else None)
            linked_element_id = chosen_el.id if chosen_el is not None else None

        df = Defect(
            project_id=project.id,
            photo_id=photo_row.id,
            element_id=linked_element_id,
            level_id=linked_level_id,
            title=d.title,
            defect_type=d.defect_type,
            severity=d.severity,
            bbox_x_pct=d.bbox_x_pct,
            bbox_y_pct=d.bbox_y_pct,
            bbox_w_pct=d.bbox_w_pct,
            bbox_h_pct=d.bbox_h_pct,
            metric_label=d.metric_label,
            source=defect_source,
            confidence=d.confidence,
            review_status=d.review_status,
            notes=d.notes,
            created_by=current_user.id,
        )
        db.add(df)
        db.flush()
        saved_defects.append(
            {
                "id": df.id,
                "element_id": df.element_id,
                "level_id": df.level_id,
                "title": df.title,
                "defect_type": df.defect_type,
                "severity": df.severity,
                "metric_label": df.metric_label,
                "bbox_x_pct": df.bbox_x_pct,
                "bbox_y_pct": df.bbox_y_pct,
                "bbox_w_pct": df.bbox_w_pct,
                "bbox_h_pct": df.bbox_h_pct,
                "confidence": df.confidence,
                "review_status": df.review_status,
                "assigned_to": df.assigned_to,
                "notes": df.notes,
                "source": df.source,
            }
        )

    record_audit(
        db,
        action="project.from_photo",
        entity_type="project",
        entity_id=project.id,
        project_id=project.id,
        user_id=current_user.id,
        details={
            "analysis_mode": analysis.analysis_mode,
            "scale_status": analysis.scale_status,
            "confidence": analysis.confidence,
            "floors": analysis.floors,
            "shape": analysis.footprint_shape,
            "candidates": len(saved_defects),
        },
    )
    db.commit()
    db.refresh(project)

    return {
        "project": _serialize_project(db, project).model_dump(mode="json"),
        "bim_model_id": bim_info["bim_model_id"],
        "photo_id": photo_row.id,
        "analysis_mode": analysis.analysis_mode,
        "summary": analysis.summary,
        "floors": analysis.floors,
        "floor_height_m": analysis.floor_height_m,
        "footprint_shape": analysis.footprint_shape,
        "structural_system": analysis.structural_system,
        "scaled": analysis.scaled,
        "scale_status": analysis.scale_status,
        "confidence": analysis.confidence,
        "accuracy_note": analysis.accuracy_note,
        "cost_label": analysis.cost_label,
        "uncertainty_pct": analysis.uncertainty_pct,
        "concrete_m3": analysis.concrete_m3,
        "steel_tonnes": analysis.steel_tonnes,
        "glazing_m2": analysis.glazing_m2,
        "gross_floor_area_m2": analysis.gross_floor_area_m2,
        "estimated_cost_inr": analysis.estimated_cost_inr,
        "estimated_cost_inr_low": analysis.estimated_cost_inr_low,
        "estimated_cost_inr_high": analysis.estimated_cost_inr_high,
        "estimated_cost_usd": analysis.estimated_cost_usd,
        "estimated_cost_usd_low": analysis.estimated_cost_usd_low,
        "estimated_cost_usd_high": analysis.estimated_cost_usd_high,
        "defects": saved_defects,
        "disclaimer": f"{analysis.cost_label}. {SURVEY_DISCLAIMER}",
    }


@router.post("/from-photo", response_model=dict[str, Any], status_code=status.HTTP_201_CREATED)
async def reconstruct_bim_from_building_photo(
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
) -> dict[str, Any]:
    """
    Analyze a building photo into a calibrated/unscaled 3D BIM model (with IFC4 export),
    conceptual screening BOQ (+/-30%), and surface candidate areas for human review.
    """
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
    raw = await read_upload_bounded(
        file,
        max_bytes=max_bytes,
        empty_detail=size_detail,
        oversized_detail=size_detail,
    )
    clean_raw, _, _, img_content_type = await run_in_threadpool(sanitize_and_validate_image_bytes, raw, ext)
    use_gemini = bool(external_ai_consent or current_user.external_ai_consent)

    try:
        analysis = await run_in_threadpool(
            analyze_building_photo,
            clean_raw,
            ext=ext,
            gemini_api_key=settings.GEMINI_API_KEY if use_gemini else "",
            custom_name=project_name,
            known_height_m=known_height_m,
            known_floor_height_m=known_floor_height_m,
            known_width_m=known_width_m,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    return persist_photo_bim_result(
        db=db,
        current_user=current_user,
        analysis=analysis,
        clean_raw=clean_raw,
        ext=ext,
        img_content_type=img_content_type,
        project_id=project_id,
        location=location,
    )


@router.patch("/{project_id}/assumptions", response_model=dict[str, Any])
def update_project_assumptions(
    project_id: str,
    payload: ProjectAssumptionsUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> dict[str, Any]:
    """Update photo/conceptual BIM geometry assumptions (floors, footprint, width, depth) and rebuild 3D BIM."""
    project = get_authorized_project(db, project_id, current_user, allow_shared_template=False, require_write=True)
    project.footprint_shape = payload.footprint_shape
    project.structural_system = payload.structural_system
    project.foundation_type = payload.foundation_type
    project.plot_width = payload.plot_width
    project.plot_depth = payload.plot_depth
    telemetry = dict(project.telemetry_json or {})
    telemetry.update(
        {
            "floor_height_m": payload.floor_height_m,
            "wall_material": payload.wall_material.strip(),
            "scale_status": "calibrated",
        }
    )
    project.telemetry_json = telemetry

    floors_payload = build_photo_floors_payload(
        floors=payload.floors,
        floor_height_m=payload.floor_height_m,
        pillars_per_floor=6 if payload.plot_width >= 16.0 else 4,
        footprint_shape=payload.footprint_shape,
    )
    concrete, steel, gfa = _compute_rough_estimates(
        payload.plot_width, payload.plot_depth, floors_payload, payload.footprint_shape
    )
    design = BuildDesign(
        project_id=project.id,
        name=f"{project.name} Calibrated",
        footprint_shape=payload.footprint_shape,
        foundation_type=payload.foundation_type,
        structural_system=payload.structural_system,
        plot_width=payload.plot_width,
        plot_depth=payload.plot_depth,
        floors_json=floors_payload,
        rough_concrete_m3=concrete,
        rough_steel_tons=steel,
        gross_floor_area_m2=gfa,
        created_by=current_user.id,
    )
    db.add(design)
    db.flush()
    bim_info = materialize_design_bim(design, db, current_user, generate_scan=False)

    pillars_per_fl = 6 if payload.plot_width >= 16.0 else 4
    c_m3, st_t, gl_m2, gfa_m2, cost_inr, cost_usd = compute_photo_boq_estimate(
        plot_width_m=payload.plot_width,
        plot_depth_m=payload.plot_depth,
        floors=payload.floors,
        footprint_shape=payload.footprint_shape,
        structural_system=payload.structural_system,
        foundation_type=payload.foundation_type,
        pillars_per_floor=pillars_per_fl,
        rate_overrides=project.boq_rates_json or None,
    )
    record_audit(
        db,
        action="project.assumptions_updated",
        entity_type="project",
        entity_id=project.id,
        project_id=project.id,
        user_id=current_user.id,
        details=payload.model_dump(),
    )
    db.commit()
    db.refresh(project)
    return {
        "project": _serialize_project(db, project).model_dump(mode="json"),
        "bim_model_id": bim_info["bim_model_id"],
        "estimated_cost_inr": cost_inr,
        "estimated_cost_inr_low": round(cost_inr * 0.7),
        "estimated_cost_inr_high": round(cost_inr * 1.3),
        "estimated_cost_usd": cost_usd,
        "concrete_m3": c_m3,
        "steel_tonnes": st_t,
        "glazing_m2": gl_m2,
        "gross_floor_area_m2": gfa_m2,
        "cost_label": conceptual_estimate_label(),
    }


@router.patch("/{project_id}/boq-rates", response_model=ProjectOut)
def update_project_boq_rates(
    project_id: str,
    payload: BoqRatesUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> ProjectOut:
    """Persist editable unit cost rates for BOQ computation on the active project."""
    project = get_authorized_project(db, project_id, current_user, allow_shared_template=False, require_write=True)
    project.boq_rates_json = payload.model_dump()
    record_audit(
        db,
        action="project.boq_rates_updated",
        entity_type="project",
        entity_id=project.id,
        project_id=project.id,
        user_id=current_user.id,
        details=project.boq_rates_json,
    )
    db.commit()
    db.refresh(project)
    return _serialize_project(db, project)


@router.get("/{project_id}", response_model=ProjectOut)
def get_project(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> ProjectOut:
    project = get_authorized_project(db, project_id, current_user)
    return _serialize_project(db, project)


@router.patch("/{project_id}", response_model=ProjectOut)
def update_project(
    project_id: str,
    payload: ProjectUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> ProjectOut:
    project = get_authorized_project(db, project_id, current_user, allow_shared_template=False, require_write=True)

    updates = payload.model_dump(exclude_unset=True)
    for key, val in updates.items():
        setattr(project, key, val)

    record_audit(
        db,
        action="project.update",
        entity_type="project",
        entity_id=project.id,
        project_id=project.id,
        user_id=current_user.id,
        details={"fields": sorted(updates.keys())},
    )
    db.commit()
    db.refresh(project)
    return _serialize_project(db, project)


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> None:
    project = get_authorized_project(db, project_id, current_user, allow_shared_template=False)

    file_paths: list[Path] = []
    dir_paths: list[Path] = []
    for bm in db.scalars(select(BimModel).where(BimModel.project_id == project.id)):
        if bm.file_path:
            file_paths.append(Path(bm.file_path))
    for sc in db.scalars(select(Scan).where(Scan.project_id == project.id)):
        if sc.file_path:
            file_paths.append(Path(sc.file_path))
        if sc.octree_dir:
            dir_paths.append(Path(sc.octree_dir))
    for ph in db.scalars(select(Photo).where(Photo.project_id == project.id)):
        if ph.file_path:
            file_paths.append(Path(ph.file_path))
    for rp in db.scalars(select(Report).where(Report.project_id == project.id)):
        if rp.file_path:
            file_paths.append(Path(rp.file_path))
    dir_paths.append(settings.storage_path / "demo_benchmark" / project.id)
    for ext in ALLOWED_IMAGE_EXTS:
        file_paths.append(settings.storage_path / "photos" / f"project_{project.id}{ext}")

    record_audit(
        db,
        action="project.delete",
        entity_type="project",
        entity_id=project.id,
        project_id=None,
        user_id=current_user.id,
        details={"deleted_project_id": project.id, "name": project.name},
    )
    db.delete(project)
    db.commit()

    storage_root = settings.storage_path.resolve()
    for fp in file_paths:
        if str(fp).startswith("s3://"):
            get_storage().delete(str(fp))
            continue
        try:
            resolved = fp.resolve()
            if storage_root in resolved.parents and resolved.is_file():
                resolved.unlink(missing_ok=True)
        except OSError:
            pass
    for dp in dir_paths:
        try:
            resolved = dp.resolve()
            if storage_root in resolved.parents and resolved.is_dir():
                shutil.rmtree(resolved, ignore_errors=True)
        except OSError:
            pass


@router.post("/{project_id}/clone", response_model=ProjectOut, status_code=status.HTTP_201_CREATED)
def clone_project_to_workspace(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> ProjectOut:
    """Create an editable copy-on-write clone of any accessible starter or owned project."""
    source = get_authorized_project(db, project_id, current_user, allow_shared_template=True, require_write=False)
    cloned = Project(
        name=f"{source.name} (Copy)",
        category=source.category,
        type_tag=source.type_tag,
        location=source.location,
        client=current_user.full_name,
        footprint_shape=source.footprint_shape,
        foundation_type=source.foundation_type,
        structural_system=source.structural_system,
        plot_width=source.plot_width,
        plot_depth=source.plot_depth,
        show_crane=source.show_crane,
        is_demo=False,
        is_sample=False,
        health_score=100.0,
        progress_4d=0.0,
        rms_error_mm=None,
        telemetry_json={"cloned_from": source.id},
        trend_4d_json=[],
        created_by=current_user.id,
    )
    db.add(cloned)
    db.flush()

    level_map: dict[str, str] = {}
    for lvl in db.scalars(select(Level).where(Level.project_id == source.id).order_by(Level.floor_number.asc())):
        nl = Level(
            project_id=cloned.id,
            floor_number=lvl.floor_number,
            name=lvl.name,
            elevation_m=lvl.elevation_m,
            height_m=lvl.height_m,
            scale=lvl.scale,
            stage=lvl.stage,
        )
        db.add(nl)
        db.flush()
        level_map[lvl.id] = nl.id

    for el in db.scalars(select(Element).where(Element.project_id == source.id)):
        db.add(
            Element(
                project_id=cloned.id,
                level_id=level_map.get(el.level_id or ""),
                ifc_type=el.ifc_type,
                category=el.category,
                name=el.name,
                planned_x=el.planned_x,
                planned_y=el.planned_y,
                planned_z=el.planned_z,
                dim_x=el.dim_x,
                dim_y=el.dim_y,
                dim_z=el.dim_z,
                bbox_json=el.bbox_json,
                properties_json=el.properties_json,
            )
        )

    record_audit(
        db,
        action="project.clone",
        entity_type="project",
        entity_id=cloned.id,
        project_id=cloned.id,
        user_id=current_user.id,
        details={"source_project_id": source.id},
    )
    db.commit()
    db.refresh(cloned)
    return _serialize_project(db, cloned)


@router.get("/{project_id}/members", response_model=list[ProjectMemberOut])
def list_project_members(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[ProjectMemberOut]:
    _ = get_authorized_project(db, project_id, current_user)
    rows = list(db.scalars(select(ProjectMember).where(ProjectMember.project_id == project_id)))
    out: list[ProjectMemberOut] = []
    for row in rows:
        u = db.get(User, row.user_id)
        item = ProjectMemberOut.model_validate(row)
        item.user_email = u.email if u else ""
        item.user_full_name = u.full_name if u else ""
        out.append(item)
    return out


@router.post("/{project_id}/members", response_model=ProjectMemberOut, status_code=status.HTTP_201_CREATED)
def invite_project_member(
    project_id: str,
    payload: ProjectMemberCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> ProjectMemberOut:
    project = get_authorized_project(db, project_id, current_user, allow_shared_template=False, require_write=True)
    if current_user.role != "admin" and project.created_by != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Only project owners or admins can invite members"
        )
    target = db.scalar(select(User).where(User.email == payload.email.strip().lower()))
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User with that email not found")

    existing = db.scalar(
        select(ProjectMember).where(ProjectMember.project_id == project_id, ProjectMember.user_id == target.id)
    )
    if existing is not None:
        existing.role = payload.role
        row = existing
    else:
        row = ProjectMember(project_id=project_id, user_id=target.id, role=payload.role, invited_by=current_user.id)
        db.add(row)
    record_audit(
        db,
        action="project.member_upsert",
        entity_type="project_member",
        entity_id=target.id,
        project_id=project_id,
        user_id=current_user.id,
        details={"email": target.email, "role": payload.role},
    )
    db.commit()
    db.refresh(row)
    item = ProjectMemberOut.model_validate(row)
    item.user_email = target.email
    item.user_full_name = target.full_name
    return item


@router.delete("/{project_id}/members/{member_user_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_project_member(
    project_id: str,
    member_user_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> None:
    project = get_authorized_project(db, project_id, current_user, allow_shared_template=False, require_write=True)
    if current_user.role != "admin" and project.created_by != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Only project owners or admins can remove members"
        )
    row = db.scalar(
        select(ProjectMember).where(ProjectMember.project_id == project_id, ProjectMember.user_id == member_user_id)
    )
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Member not found")
    db.delete(row)
    db.commit()


@router.post("/{project_id}/photo", response_model=ProjectOut)
async def upload_project_photo(
    project_id: str,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> ProjectOut:
    project = get_authorized_project(db, project_id, current_user, allow_shared_template=False, require_write=True)

    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_IMAGE_EXTS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported image format. Allowed: .png, .jpg, .jpeg, .webp",
        )

    max_bytes = settings.PHOTO_MAX_UPLOAD_MB * 1024 * 1024
    size_detail = f"Image size must be between 1 byte and {settings.PHOTO_MAX_UPLOAD_MB} MB"
    raw = await read_upload_bounded(
        file,
        max_bytes=max_bytes,
        empty_detail=size_detail,
        oversized_detail=size_detail,
    )
    clean_raw, _, _, img_content_type = await run_in_threadpool(sanitize_and_validate_image_bytes, raw, ext)

    storage = get_storage()
    for old_ext in ALLOWED_IMAGE_EXTS:
        storage.delete(f"photos/project_{project.id}{old_ext}")
    _ = store_artifact_bytes(f"photos/project_{project.id}{ext}", clean_raw, content_type=img_content_type)
    project.photo_path = f"/api/v1/projects/{project.id}/photo?v={int(time.time())}"

    record_audit(
        db,
        action="project.photo_upload",
        entity_type="project",
        entity_id=project.id,
        project_id=project.id,
        user_id=current_user.id,
        details={
            "filename": sanitize_upload_filename(file.filename, f"project_{project.id}{ext}"),
            "bytes": len(clean_raw),
        },
    )
    db.commit()
    db.refresh(project)
    return _serialize_project(db, project)


@router.delete("/{project_id}/photo", response_model=ProjectOut)
def delete_project_photo(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> ProjectOut:
    project = get_authorized_project(db, project_id, current_user, allow_shared_template=False, require_write=True)

    storage = get_storage()
    for old_ext in ALLOWED_IMAGE_EXTS:
        storage.delete(f"photos/project_{project_id}{old_ext}")
        (settings.storage_path / "photos" / f"project_{project_id}{old_ext}").unlink(missing_ok=True)

    project.photo_path = None
    record_audit(
        db,
        action="project.photo_delete",
        entity_type="project",
        entity_id=project.id,
        project_id=project.id,
        user_id=current_user.id,
        details={"project_id": project.id},
    )
    db.commit()
    db.refresh(project)
    return _serialize_project(db, project)


@router.get("/{project_id}/photo")
def get_project_photo(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Response:
    project = get_authorized_project(db, project_id, current_user)
    media_map = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}
    for ext in ALLOWED_IMAGE_EXTS:
        key = f"photos/project_{project.id}{ext}"
        try:
            raw = load_artifact_bytes(key)
            return Response(content=raw, media_type=media_map.get(ext, "image/jpeg"))
        except FileNotFoundError:
            pass
    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project photo not found")


@router.get("/{project_id}/tree", response_model=ProjectTreeOut)
def get_project_browser_tree(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> ProjectTreeOut:
    project = get_authorized_project(db, project_id, current_user)

    levels = list(db.scalars(select(Level).where(Level.project_id == project_id).order_by(Level.floor_number.asc())))
    bim_models = list(
        db.scalars(select(BimModel).where(BimModel.project_id == project_id).order_by(BimModel.created_at.desc()))
    )
    scans = list(db.scalars(select(Scan).where(Scan.project_id == project_id).order_by(Scan.created_at.desc())))
    reports = list(db.scalars(select(Report).where(Report.project_id == project_id).order_by(Report.created_at.desc())))

    def _model_summary(m: BimModel) -> dict[str, Any]:
        return {
            "id": m.id,
            "name": m.name,
            "file_format": m.file_format,
            "parse_status": m.parse_status,
            "element_count": m.element_count,
            "level_count": m.level_count,
        }

    def _scan_summary(s: Scan) -> dict[str, Any]:
        return {
            "id": s.id,
            "name": s.name,
            "file_format": s.file_format,
            "point_count": s.point_count,
            "upload_status": s.upload_status,
        }

    def _report_summary(r: Report) -> dict[str, Any]:
        return {
            "id": r.id,
            "title": r.title,
            "reviewer_name": r.reviewer_name,
            "created_at": r.created_at.isoformat(),
        }

    return ProjectTreeOut(
        project=_serialize_project(db, project),
        levels=[LevelOut.model_validate(lvl) for lvl in levels],
        bim_models=[_model_summary(m) for m in bim_models],
        scans=[_scan_summary(s) for s in scans],
        reports=[_report_summary(r) for r in reports],
    )


@router.get("/{project_id}/elements", response_model=list[ElementOut])
def list_project_elements(
    project_id: str,
    response: Response,
    level_id: str | None = None,
    category: str | None = None,
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=2000, ge=1, le=5000),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[ElementOut]:
    _ = get_authorized_project(db, project_id, current_user)
    stmt = select(Element).where(Element.project_id == project_id)
    if level_id:
        stmt = stmt.where(Element.level_id == level_id)
    if category:
        stmt = stmt.where(Element.category == category)
    total = int(db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
    response.headers["X-Total-Count"] = str(total)
    rows = list(db.scalars(stmt.order_by(Element.name.asc()).offset(skip).limit(limit)))
    return [ElementOut.model_validate(row) for row in rows]


@router.get("/{project_id}/dashboard", response_model=dict[str, Any])
def get_project_dashboard(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    project = get_authorized_project(db, project_id, current_user)

    levels = list(db.scalars(select(Level).where(Level.project_id == project_id).order_by(Level.floor_number.asc())))
    elements = list(db.scalars(select(Element).where(Element.project_id == project_id)))
    latest_run = db.scalar(
        select(AlignmentRun)
        .where(AlignmentRun.project_id == project_id, AlignmentRun.status == "completed")
        .order_by(AlignmentRun.created_at.desc())
    )
    deviations = (
        list(db.scalars(select(Deviation).where(Deviation.alignment_run_id == latest_run.id))) if latest_run else []
    )
    dev_by_el = {d.element_id: d for d in deviations}

    status_counts: dict[str, int] = {
        "match": 0,
        "minor": 0,
        "critical": 0,
        "missing": 0,
        "uncertain": 0,
        "uncompared": 0,
    }
    for el in elements:
        d = dev_by_el.get(el.id)
        if d is None:
            status_counts["uncompared"] += 1
        else:
            status_counts[d.status] = status_counts.get(d.status, 0) + 1

    level_progress: list[dict[str, Any]] = []
    for lvl in levels:
        lvl_els = [e for e in elements if e.level_id == lvl.id]
        lvl_matches = sum(1 for e in lvl_els if (dev_by_el.get(e.id) and dev_by_el[e.id].status == "match"))
        lvl_flagged = sum(
            1 for e in lvl_els if (dev_by_el.get(e.id) and dev_by_el[e.id].status in {"minor", "critical", "missing"})
        )
        level_progress.append(
            {
                "level_id": lvl.id,
                "name": lvl.name,
                "elevation_m": lvl.elevation_m,
                "stage": lvl.stage,
                "element_count": len(lvl_els),
                "match_count": lvl_matches,
                "flagged_count": lvl_flagged,
            }
        )

    recent_reviews = list(
        db.scalars(select(Review).where(Review.project_id == project_id).order_by(Review.updated_at.desc()).limit(10))
    )
    el_name_map = {e.id: e.name for e in elements}
    user_map = {u.id: u.full_name for u in db.scalars(select(User))}

    return {
        "project_id": project.id,
        "is_demo": project.is_demo,
        "status_counts": status_counts,
        "level_progress": level_progress,
        "latest_alignment": {
            "id": latest_run.id,
            "method": latest_run.method,
            "fitness": latest_run.fitness,
            "rmse_mm": round(latest_run.inlier_rmse_m * 1000.0, 2) if latest_run.inlier_rmse_m is not None else None,
        }
        if latest_run
        else None,
        "recent_reviews": [
            {
                "id": rv.id,
                "element_id": rv.element_id,
                "element_name": el_name_map.get(rv.element_id, ""),
                "reviewer_name": user_map.get(rv.reviewer_id or "", "System"),
                "status": rv.status,
                "comment": rv.comment,
                "updated_at": rv.updated_at.isoformat(),
            }
            for rv in recent_reviews
        ],
    }
