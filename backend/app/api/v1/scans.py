from __future__ import annotations

import json
import logging
import uuid
from pathlib import Path
from typing import Any

import numpy as np
from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile, status
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_authorized_project, get_current_user, require_roles
from app.core.config import settings
from app.core.database import get_db
from app.core.logging_utils import log_event
from app.core.storage import store_artifact_file
from app.core.upload_utils import read_upload_bounded, sanitize_upload_filename
from app.models.entities import Scan, User
from app.services.audit import record_audit
from app.services.scan_service import (
    build_spatial_octree,
    load_point_cloud,
    read_octree_chunk,
    read_octree_manifest,
    read_octree_points,
)

logger = logging.getLogger("buildguard.scans")
router = APIRouter(prefix="/scans", tags=["Scans"])

ALLOWED_SCAN_EXTS = {".ply", ".pcd", ".las", ".laz", ".xyz"}


class ScanOut(BaseModel):
    id: str
    project_id: str
    name: str
    file_format: str
    file_size_bytes: int
    point_count: int
    bounds_json: dict[str, Any]
    noise_sigma_mm: float | None
    upload_status: str

    model_config = {"from_attributes": True}


@router.get("/project/{project_id}", response_model=list[ScanOut])
def list_project_scans(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[ScanOut]:
    _ = get_authorized_project(db, project_id, current_user, allow_shared_template=False, require_write=True)
    rows = list(db.scalars(select(Scan).where(Scan.project_id == project_id).order_by(Scan.created_at.desc())))
    return [ScanOut.model_validate(r) for r in rows]


@router.post("/upload/{project_id}", response_model=ScanOut, status_code=status.HTTP_201_CREATED)
async def upload_scan(
    project_id: str,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> ScanOut:
    _ = get_authorized_project(db, project_id, current_user, allow_shared_template=False, require_write=True)

    orig_name = sanitize_upload_filename(file.filename, "scan.ply")
    ext = Path(orig_name).suffix.lower()
    if ext not in ALLOWED_SCAN_EXTS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported scan format. Allowed: .ply, .pcd, .las, .laz, .xyz",
        )

    max_bytes = settings.MAX_UPLOAD_MB * 1024 * 1024
    size_detail = f"Scan file size must be between 1 byte and {settings.MAX_UPLOAD_MB} MB"
    raw = await read_upload_bounded(
        file,
        max_bytes=max_bytes,
        empty_detail=size_detail,
        oversized_detail=size_detail,
    )

    # Validate magic header bytes
    if ext == ".ply" and not raw.lstrip().startswith(b"ply"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid PLY header")
    if ext in {".las", ".laz"} and not raw.startswith(b"LASF"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid LAS/LAZ header")
    if ext == ".pcd" and (b"VERSION" not in raw[:512] or b"FIELDS" not in raw[:512]):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid PCD header")
    if ext == ".xyz":
        try:
            text = raw.decode("utf-8", errors="strict")
            non_empty_lines = [
                ln.strip()
                for ln in text.splitlines()
                if ln.strip() and not ln.strip().startswith("#") and not ln.strip().startswith("//")
            ]
            if not non_empty_lines:
                raise ValueError("Missing XYZ coordinates")
            if len(non_empty_lines) > settings.MAX_XYZ_POINTS:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"XYZ point cloud exceeds maximum point cap ({settings.MAX_XYZ_POINTS:,} points)",
                )
            parts = non_empty_lines[0].replace(",", " ").split()
            if len(parts) < 3:
                raise ValueError("Missing XYZ coordinates")
            _ = [float(v) for v in parts[:3]]
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid XYZ coordinate format"
            ) from exc

    scan_id = str(uuid.uuid4())
    dest = settings.storage_path / "scans" / f"{scan_id}_{orig_name}"
    dest.write_bytes(raw)
    octree_dir = settings.storage_path / "octrees" / scan_id

    try:
        loaded = await run_in_threadpool(load_point_cloud, dest)
        await run_in_threadpool(build_spatial_octree, loaded.points, loaded.colors, octree_dir)
    except Exception as exc:
        dest.unlink(missing_ok=True)
        log_event(
            logger,
            logging.WARNING,
            "scan.parse_failed",
            project_id=project_id,
            error_type=type(exc).__name__,
        )
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Failed to parse scan file. Ensure it is a valid PLY, PCD, LAS, LAZ, or XYZ point cloud.",
        ) from exc

    stored_scan_ref = store_artifact_file(f"scans/{scan_id}_{orig_name}", dest, content_type="application/octet-stream")
    scan = Scan(
        id=scan_id,
        project_id=project_id,
        name=orig_name,
        file_path=stored_scan_ref,
        file_format=ext.lstrip("."),
        file_size_bytes=len(raw),
        point_count=int(len(loaded.points)),
        octree_dir=str(octree_dir),
        bounds_json=loaded.bounds,
        noise_sigma_mm=loaded.noise_sigma_mm,
        upload_status="ready",
        created_by=current_user.id,
    )
    db.add(scan)
    record_audit(
        db,
        action="scan.upload",
        entity_type="scan",
        entity_id=scan.id,
        project_id=project_id,
        user_id=current_user.id,
        details={"filename": orig_name, "points": scan.point_count, "noise_sigma_mm": scan.noise_sigma_mm},
    )
    db.commit()
    db.refresh(scan)
    return ScanOut.model_validate(scan)


@router.get("/{scan_id}/points", response_model=dict[str, Any])
def get_scan_points_lod(
    scan_id: str,
    max_points: int = 120000,
    transform: str | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    scan = db.get(Scan, scan_id)
    if scan is None or not scan.octree_dir:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Scan not found")
    _ = get_authorized_project(db, scan.project_id, current_user)

    pts, cols = read_octree_points(Path(scan.octree_dir), max_points=min(500000, max(1000, max_points)))
    if transform:
        try:
            mat = np.asarray(json.loads(transform), dtype=np.float64)
            if mat.shape == (4, 4):
                pts_h = np.hstack([pts.astype(np.float64), np.ones((len(pts), 1))])
                pts = ((pts_h @ mat.T)[:, :3]).astype(np.float32)
        except Exception:
            pass

    return {
        "scan_id": scan.id,
        "total_points": scan.point_count,
        "returned_points": int(len(pts)),
        "positions": np.round(pts, 4).ravel().tolist(),
        "colors": np.round(cols, 3).ravel().tolist(),
    }


@router.get("/{scan_id}/octree-manifest", response_model=dict[str, Any])
def get_scan_octree_manifest(
    scan_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    scan = db.get(Scan, scan_id)
    if scan is None or not scan.octree_dir:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Scan not found")
    _ = get_authorized_project(db, scan.project_id, current_user)
    manifest = read_octree_manifest(Path(scan.octree_dir))
    return {"scan_id": scan.id, **manifest}


@router.get("/{scan_id}/octree-chunk/{octant}")
def get_scan_octree_chunk(
    scan_id: str,
    octant: int,
    transform: str | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Response:
    if octant < 0 or octant > 7:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Octant must be between 0 and 7")
    scan = db.get(Scan, scan_id)
    if scan is not None:
        _ = get_authorized_project(db, scan.project_id, current_user)
    if scan is None or not scan.octree_dir:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Scan not found")

    pts, cols = read_octree_chunk(Path(scan.octree_dir), octant)
    if transform and len(pts) > 0:
        try:
            mat = np.asarray(json.loads(transform), dtype=np.float64)
            if mat.shape == (4, 4):
                pts_h = np.hstack([pts.astype(np.float64), np.ones((len(pts), 1))])
                pts = ((pts_h @ mat.T)[:, :3]).astype(np.float32)
        except Exception:
            pass

    payload = pts.astype("<f4").tobytes() + cols.astype("<f4").tobytes()
    return Response(
        content=payload,
        media_type="application/octet-stream",
        headers={"X-Point-Count": str(len(pts))},
    )
