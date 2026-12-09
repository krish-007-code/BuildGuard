from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import get_authorized_project, get_current_user, require_roles
from app.api.v1.ai import clear_ai_cache
from app.core.database import get_db
from app.models.entities import AuditLog, Deviation, Element, Review, User
from app.services.audit import record_audit

router = APIRouter(prefix="/reviews", tags=["Reviews & Audit"])

ReviewStatus = Literal["Pending", "Flagged", "Verified"]


class ReviewCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_id: str = Field(min_length=1, max_length=64)
    element_id: str = Field(min_length=1, max_length=64)
    deviation_id: str | None = Field(default=None, max_length=64)
    status: ReviewStatus
    comment: str = Field(default="", max_length=2000)


class ReviewOut(BaseModel):
    id: str
    project_id: str
    element_id: str
    deviation_id: str | None
    reviewer_id: str | None
    reviewer_name: str = ""
    element_name: str = ""
    status: str
    comment: str
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class AuditEntryOut(BaseModel):
    id: str
    action: str
    entity_type: str
    entity_id: str | None
    user_name: str
    details_json: dict[str, Any]
    created_at: datetime


@router.get("/project/{project_id}", response_model=list[ReviewOut])
def list_project_reviews(
    project_id: str,
    response: Response,
    element_id: str | None = None,
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=500, ge=1, le=2000),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[ReviewOut]:
    _ = get_authorized_project(db, project_id, current_user)
    stmt = select(Review).where(Review.project_id == project_id)
    if element_id:
        stmt = stmt.where(Review.element_id == element_id)
    total = int(db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
    response.headers["X-Total-Count"] = str(total)
    rows = list(db.scalars(stmt.order_by(Review.updated_at.desc()).offset(skip).limit(limit)))

    user_map = {u.id: u.full_name for u in db.scalars(select(User))}
    el_map = {e.id: e.name for e in db.scalars(select(Element).where(Element.project_id == project_id))}

    out: list[ReviewOut] = []
    for r in rows:
        item = ReviewOut.model_validate(r)
        item.reviewer_name = user_map.get(r.reviewer_id or "", "System")
        item.element_name = el_map.get(r.element_id, "")
        out.append(item)
    return out


@router.post("", response_model=ReviewOut, status_code=status.HTTP_201_CREATED)
def submit_review(
    payload: ReviewCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "engineer")),
) -> ReviewOut:
    proj = get_authorized_project(db, payload.project_id, current_user, allow_shared_template=False, require_write=True)
    el = db.get(Element, payload.element_id)
    if el is None or el.project_id != proj.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Element or project not found")

    dev_id = payload.deviation_id
    if dev_id is not None:
        dev = db.get(Deviation, dev_id)
        if dev is None or dev.element_id != el.id:
            dev_id = None

    review = Review(
        project_id=proj.id,
        element_id=el.id,
        deviation_id=dev_id,
        reviewer_id=current_user.id,
        status=payload.status,
        comment=payload.comment.strip(),
    )
    db.add(review)
    db.flush()

    record_audit(
        db,
        action="review.submit",
        entity_type="element",
        entity_id=el.id,
        project_id=proj.id,
        user_id=current_user.id,
        details={"review_id": review.id, "status": review.status, "comment": review.comment},
    )
    db.commit()
    db.refresh(review)
    clear_ai_cache(proj.id)

    item = ReviewOut.model_validate(review)
    item.reviewer_name = current_user.full_name
    item.element_name = el.name
    return item


@router.get("/audit/{project_id}", response_model=list[AuditEntryOut])
def list_project_audit(
    project_id: str,
    entity_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[AuditEntryOut]:
    _ = get_authorized_project(db, project_id, current_user)
    stmt = select(AuditLog).where(AuditLog.project_id == project_id)
    if entity_id:
        stmt = stmt.where(AuditLog.entity_id == entity_id)
    rows = list(db.scalars(stmt.order_by(AuditLog.created_at.desc()).limit(100)))
    user_map = {u.id: u.full_name for u in db.scalars(select(User))}
    return [
        AuditEntryOut(
            id=row.id,
            action=row.action,
            entity_type=row.entity_type,
            entity_id=row.entity_id,
            user_name=user_map.get(row.user_id or "", "System"),
            details_json=row.details_json,
            created_at=row.created_at,
        )
        for row in rows
    ]
