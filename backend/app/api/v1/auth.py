import secrets
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, require_roles
from app.core.config import settings
from app.core.database import get_db
from app.core.security import (
    create_access_token,
    create_refresh_token,
    decode_refresh_token,
    hash_password,
    verify_password,
)
from app.models.entities import RevokedToken, User
from app.schemas.auth import LoginRequest, LogoutRequest, RefreshRequest, RegisterRequest, TokenResponse, UserOut
from app.services.audit import record_audit

router = APIRouter(prefix="/auth", tags=["Auth"])


@router.post("/login", response_model=TokenResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)) -> TokenResponse:
    user = db.scalar(select(User).where(User.email == payload.email.strip().lower()))
    if user is None or not verify_password(payload.password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )
    if not user.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Account disabled")

    token = create_access_token(subject=user.id, role=user.role)
    refresh = create_refresh_token(subject=user.id, role=user.role)
    record_audit(db, action="user.login", entity_type="user", entity_id=user.id, user_id=user.id)
    db.commit()
    return TokenResponse(access_token=token, refresh_token=refresh, user=UserOut.model_validate(user))


@router.post("/demo-session", response_model=TokenResponse)
def demo_workspace_session(db: Session = Depends(get_db)) -> TokenResponse:
    """Issue a scoped non-admin demo engineer session when DEMO_SEED_ENABLED is active."""
    if not settings.DEMO_SEED_ENABLED:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Demo workspace access is disabled")

    demo_email = "demo@buildguard.local"
    user = db.scalar(select(User).where(User.email == demo_email))
    if user is None:
        user = User(
            email=demo_email,
            full_name="Hackathon Demo Engineer",
            role="engineer",
            hashed_password=hash_password(secrets.token_urlsafe(32)),
            is_active=True,
        )
        db.add(user)
        db.flush()
    elif user.role == "admin" or not user.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Demo account unavailable")

    token = create_access_token(subject=user.id, role=user.role)
    refresh = create_refresh_token(subject=user.id, role=user.role)
    record_audit(db, action="user.demo_session", entity_type="user", entity_id=user.id, user_id=user.id)
    db.commit()
    return TokenResponse(access_token=token, refresh_token=refresh, user=UserOut.model_validate(user))


def _revoke_refresh_jti(db: Session, claims: dict[str, object], user_id: str | None) -> bool:
    jti = claims.get("jti")
    if not isinstance(jti, str) or not jti:
        return True
    if db.get(RevokedToken, jti) is not None:
        return False
    exp_ts = claims.get("exp")
    expires_at = datetime.fromtimestamp(int(exp_ts), tz=UTC) if isinstance(exp_ts, (int, float)) else datetime.now(UTC)
    db.execute(delete(RevokedToken).where(RevokedToken.expires_at < datetime.now(UTC)))
    db.add(RevokedToken(jti=jti, user_id=user_id, expires_at=expires_at))
    return True


@router.post("/refresh", response_model=TokenResponse)
def refresh_access_token(payload: RefreshRequest, db: Session = Depends(get_db)) -> TokenResponse:
    """Exchange a valid refresh token for a rotated access/refresh token pair and revoke the consumed JTI."""
    import jwt as pyjwt

    try:
        claims = decode_refresh_token(payload.refresh_token)
    except pyjwt.PyJWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired refresh token",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    user_id = claims.get("sub")
    user = db.get(User, user_id) if isinstance(user_id, str) else None
    if user is None or not user.is_active:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found or inactive")

    if not _revoke_refresh_jti(db, claims, user.id):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token has already been revoked",
            headers={"WWW-Authenticate": "Bearer"},
        )

    token = create_access_token(subject=user.id, role=user.role)
    refresh = create_refresh_token(subject=user.id, role=user.role)
    record_audit(db, action="user.refresh", entity_type="user", entity_id=user.id, user_id=user.id)
    db.commit()
    return TokenResponse(access_token=token, refresh_token=refresh, user=UserOut.model_validate(user))


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout_session(
    payload: LogoutRequest | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> None:
    """Revoke the caller's refresh token JTI cleanly upon sign out."""
    import jwt as pyjwt

    if payload and payload.refresh_token:
        try:
            claims = decode_refresh_token(payload.refresh_token)
            if claims.get("sub") == current_user.id:
                _revoke_refresh_jti(db, claims, current_user.id)
        except pyjwt.PyJWTError:
            pass
    record_audit(db, action="user.logout", entity_type="user", entity_id=current_user.id, user_id=current_user.id)
    db.commit()


@router.post("/register", response_model=UserOut, status_code=status.HTTP_201_CREATED)
def register_user(
    payload: RegisterRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin")),
) -> UserOut:
    email_norm = payload.email.strip().lower()
    existing = db.scalar(select(User).where(User.email == email_norm))
    if existing is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email already registered")

    user = User(
        email=email_norm,
        full_name=payload.full_name.strip(),
        role=payload.role,
        hashed_password=hash_password(payload.password),
        is_active=True,
    )
    db.add(user)
    db.flush()
    record_audit(
        db,
        action="user.create",
        entity_type="user",
        entity_id=user.id,
        user_id=current_user.id,
        details={"role": user.role},
    )
    db.commit()
    db.refresh(user)
    return UserOut.model_validate(user)


@router.get("/me", response_model=UserOut)
def get_me(current_user: User = Depends(get_current_user)) -> UserOut:
    return UserOut.model_validate(current_user)
