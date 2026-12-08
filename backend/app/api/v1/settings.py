from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, require_roles
from app.api.v1.ai import clear_ai_cache
from app.core.database import get_db
from app.models.entities import Project, Setting, User
from app.schemas.settings import SettingsOut, SettingsUpdate
from app.services.audit import record_audit

router = APIRouter(prefix="/settings", tags=["Settings"])


@router.get("", response_model=SettingsOut)
def get_settings(
    project_id: str | None = None,
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
) -> SettingsOut:
    row = None
    if project_id:
        proj = db.get(Project, project_id)
        if proj is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
        row = db.scalar(select(Setting).where(Setting.project_id == project_id))
    if row is None:
        row = db.scalar(select(Setting).where(Setting.project_id.is_(None)))
    if row is None:
        row = Setting(project_id=None)
        db.add(row)
        db.commit()
        db.refresh(row)
    return SettingsOut.model_validate(row)


@router.patch("", response_model=SettingsOut)
def update_settings(
    payload: SettingsUpdate,
    project_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> SettingsOut:
    if project_id:
        proj = db.get(Project, project_id)
        if proj is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
        row = db.scalar(select(Setting).where(Setting.project_id == project_id))
        if row is None:
            row = Setting(project_id=project_id)
            db.add(row)
    else:
        if current_user.role != "admin":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only admins can update global tolerance defaults",
            )
        row = db.scalar(select(Setting).where(Setting.project_id.is_(None)))
        if row is None:
            row = Setting(project_id=None)
            db.add(row)

    updates = payload.model_dump(exclude_unset=True)
    next_match = updates.get("match_threshold_mm", row.match_threshold_mm)
    next_minor = updates.get("minor_threshold_mm", row.minor_threshold_mm)
    if next_minor <= next_match:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="minor_threshold_mm must be greater than match_threshold_mm",
        )

    for k, v in updates.items():
        setattr(row, k, v)
    row.updated_by = current_user.id

    record_audit(
        db,
        action="settings.update",
        entity_type="settings",
        entity_id=row.id,
        project_id=project_id,
        user_id=current_user.id,
        details=updates,
    )
    db.commit()
    db.refresh(row)
    clear_ai_cache(project_id)
    return SettingsOut.model_validate(row)
