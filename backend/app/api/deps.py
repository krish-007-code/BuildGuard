from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

import jwt
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import decode_access_token
from app.models.entities import Project, ProjectMember, User

bearer_scheme = HTTPBearer(auto_error=False)
ACCESS_COOKIE_NAME = "bg_access_token"
REFRESH_COOKIE_NAME = "bg_refresh_token"


def _as_utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)


def token_issued_before_revocation(claims: dict[str, Any], user: User) -> bool:
    """Return True if a token was issued before the user's token_valid_after cutoff."""
    if user.token_valid_after is None:
        return False
    valid_after = _as_utc(user.token_valid_after)
    cutoff_ms = int(valid_after.timestamp() * 1000)
    iat_ms = claims.get("iat_ms")
    if isinstance(iat_ms, (int, float)):
        return int(iat_ms) < cutoff_ms
    iat = claims.get("iat")
    if isinstance(iat, (int, float)):
        return int(iat) < int(valid_after.timestamp())
    return True


def get_current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    raw_token = credentials.credentials if credentials is not None else request.cookies.get(ACCESS_COOKIE_NAME)
    if not raw_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    try:
        payload = decode_access_token(raw_token)
    except jwt.PyJWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired token",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    user_id = payload.get("sub")
    if not isinstance(user_id, str):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token subject")

    user = db.get(User, user_id)
    if user is None or not user.is_active:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found or inactive")
    if token_issued_before_revocation(payload, user):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session invalidated; sign in again",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user


def require_roles(*allowed_roles: str) -> Callable[[User], User]:
    def _guard(current_user: User = Depends(get_current_user)) -> User:
        if current_user.role not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Requires one of roles: {', '.join(allowed_roles)}",
            )
        return current_user

    return _guard


def get_authorized_project(
    db: Session,
    project_id: str,
    current_user: User,
    *,
    allow_shared_template: bool = True,
    require_write: bool = False,
) -> Project:
    """Enforce per-user project ownership, member collaboration roles, and read-only sample protection."""
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    if current_user.role == "admin":
        return project
    if project.created_by == current_user.id:
        return project

    member = db.scalar(
        select(ProjectMember).where(
            ProjectMember.project_id == project_id,
            ProjectMember.user_id == current_user.id,
        )
    )
    if member is not None:
        if not require_write or member.role in {"editor", "admin"}:
            return project
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Project member has read-only viewer access",
        )

    is_starter_sample = bool(project.is_sample or project.is_demo)
    if is_starter_sample:
        if allow_shared_template and not require_write:
            return project
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Sample starter buildings are read-only templates. Clone to your workspace to edit or upload.",
        )

    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Not authorized to access this project",
    )
