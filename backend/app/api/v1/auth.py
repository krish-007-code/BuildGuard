from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.api.deps import (
    ACCESS_COOKIE_NAME,
    REFRESH_COOKIE_NAME,
    get_current_user,
    require_roles,
    token_issued_before_revocation,
)
from app.core.config import settings
from app.core.database import get_db
from app.core.security import (
    create_access_token,
    create_refresh_token,
    decode_refresh_token,
    hash_password,
    verify_password,
)
from app.models.entities import AuditLog, Defect, Project, Report, Review, RevokedToken, User
from app.schemas.auth import (
    AdminCreateUserRequest,
    AdminUpdateUserRequest,
    DeleteAccountRequest,
    LoginRequest,
    LogoutRequest,
    OtpRequestPayload,
    OtpVerifyPayload,
    PasswordResetConfirmPayload,
    PasswordResetRequestPayload,
    PrivacyConsentUpdate,
    RefreshRequest,
    RegisterRequest,
    TokenResponse,
    UserOut,
)
from app.services.audit import record_audit
from app.services.email_service import (
    create_password_reset_token,
    decode_password_reset_token,
    generate_otp_code,
    get_email_sender,
    hash_otp_code,
    verify_otp_code,
)

router = APIRouter(prefix="/auth", tags=["Auth"])

_COMMON_WEAK_PASSWORDS = {
    "password",
    "password123",
    "password123!",
    "1234567890",
    "qwertyuiop",
    "buildguard",
    "buildguard123",
    "admin12345",
    "letmein1234",
    "welcome1234",
}
_OTP_TTL_MINUTES = 10
_LOCKOUT_THRESHOLD = 5


def _as_utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)


def validate_password_strength(password: str, email: str | None = None) -> None:
    """Enforce baseline password complexity and block common or email-derived passwords."""
    pw = password.strip()
    if len(pw) < 10:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Password must be at least 10 characters long",
        )
    if pw.lower() in _COMMON_WEAK_PASSWORDS or pw.isdigit():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Choose a stronger, non-common password",
        )
    if email:
        local = email.strip().lower().split("@", 1)[0]
        if len(local) >= 4 and local in pw.lower():
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Password must not contain your email username",
            )


def _issue_otp_for_user(user: User, purpose: str) -> str:
    code = generate_otp_code()
    user.otp_code_hash = hash_otp_code(user.email, purpose, code)
    user.otp_expires_at = datetime.now(UTC) + timedelta(minutes=_OTP_TTL_MINUTES)
    user.otp_purpose = purpose
    sender = get_email_sender()
    subject = (
        "BuildGuard AI Email Verification Code"
        if purpose == "verify_email"
        else "BuildGuard AI Sign-In One-Time Passcode"
    )
    sender.send(
        to_email=user.email,
        subject=subject,
        body_text=f"Your BuildGuard AI verification code is: {code} (valid for {_OTP_TTL_MINUTES} minutes).",
    )
    return code


def _set_auth_cookies(response: Response, access_token: str, refresh_token: str | None) -> None:
    secure_cookie = settings.APP_ENV.lower() == "production"
    response.set_cookie(
        key=ACCESS_COOKIE_NAME,
        value=access_token,
        httponly=True,
        secure=secure_cookie,
        samesite="lax",
        max_age=settings.JWT_EXPIRE_MINUTES * 60,
        path="/",
    )
    if refresh_token:
        response.set_cookie(
            key=REFRESH_COOKIE_NAME,
            value=refresh_token,
            httponly=True,
            secure=secure_cookie,
            samesite="lax",
            max_age=settings.REFRESH_TOKEN_EXPIRE_MINUTES * 60,
            path="/api/v1/auth",
        )


def _clear_auth_cookies(response: Response) -> None:
    response.delete_cookie(key=ACCESS_COOKIE_NAME, path="/")
    response.delete_cookie(key=REFRESH_COOKIE_NAME, path="/api/v1/auth")


def _issue_session_tokens(user: User, db: Session, action: str, response: Response | None = None) -> TokenResponse:
    token = create_access_token(subject=user.id, role=user.role)
    refresh = create_refresh_token(subject=user.id, role=user.role)
    if response is not None:
        _set_auth_cookies(response, token, refresh)
    record_audit(db, action=action, entity_type="user", entity_id=user.id, user_id=user.id)
    db.commit()
    return TokenResponse(access_token=token, refresh_token=refresh, user=UserOut.model_validate(user))


@router.post("/start-construction", response_model=TokenResponse)
def start_construction_session(response: Response, db: Session = Depends(get_db)) -> TokenResponse:
    """Issue a verified engineer workspace session immediately without email OTP friction."""
    email_norm = "workspace@buildguard.local"
    user = db.scalar(select(User).where(User.email == email_norm))
    if user is None:
        user = User(
            email=email_norm,
            full_name="Lead Structural Engineer",
            role="engineer",
            hashed_password=hash_password("WorkspaceInit#2026!"),
            is_active=True,
            email_verified=True,
            external_ai_consent=True,
        )
        db.add(user)
        db.flush()
    else:
        user.is_active = True
        user.email_verified = True
        user.external_ai_consent = True
    return _issue_session_tokens(user, db, "user.start_construction", response)


@router.post("/login", response_model=TokenResponse)
def login(payload: LoginRequest, response: Response, db: Session = Depends(get_db)) -> TokenResponse:
    now = datetime.now(UTC)
    email_norm = payload.email.strip().lower()
    user = db.scalar(select(User).where(User.email == email_norm))

    if user is not None and user.locked_until is not None:
        locked_until = _as_utc(user.locked_until)
        if locked_until > now:
            retry_sec = max(1, int((locked_until - now).total_seconds()))
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"Account temporarily locked after failed attempts. Retry in {retry_sec}s.",
                headers={"Retry-After": str(retry_sec)},
            )

    if user is None or not verify_password(payload.password, user.hashed_password):
        if user is not None:
            user.failed_login_attempts = int(user.failed_login_attempts or 0) + 1
            if user.failed_login_attempts >= _LOCKOUT_THRESHOLD:
                delay_sec = min(300, 15 * (2 ** (user.failed_login_attempts - _LOCKOUT_THRESHOLD)))
                user.locked_until = now + timedelta(seconds=delay_sec)
            db.commit()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )
    if not user.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Account disabled")

    user.failed_login_attempts = 0
    user.locked_until = None
    return _issue_session_tokens(user, db, "user.login", response)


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
def refresh_access_token(
    request: Request,
    response: Response,
    payload: RefreshRequest | None = None,
    db: Session = Depends(get_db),
) -> TokenResponse:
    """Exchange a valid refresh token (body or httpOnly cookie) for a rotated pair with reuse detection."""
    import jwt as pyjwt

    raw_refresh = (payload.refresh_token if payload and payload.refresh_token else None) or request.cookies.get(
        REFRESH_COOKIE_NAME
    )
    if not raw_refresh:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token required",
            headers={"WWW-Authenticate": "Bearer"},
        )

    try:
        claims = decode_refresh_token(raw_refresh)
    except pyjwt.PyJWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired refresh token",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    user_id = claims.get("sub")
    user = db.get(User, user_id) if isinstance(user_id, str) else None
    if user is None or not user.is_active or token_issued_before_revocation(claims, user):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session revoked or user inactive",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if not _revoke_refresh_jti(db, claims, user.id):
        # Refresh token reuse detected -> invalidate all active sessions for safety
        user.token_valid_after = datetime.now(UTC) + timedelta(milliseconds=1)
        record_audit(db, action="user.refresh_reuse_detected", entity_type="user", entity_id=user.id, user_id=user.id)
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token replay detected; all sessions signed out.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    return _issue_session_tokens(user, db, "user.refresh", response)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout_session(
    request: Request,
    response: Response,
    payload: LogoutRequest | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> None:
    """Revoke the caller's refresh token JTI and clear session cookies cleanly upon sign out."""
    import jwt as pyjwt

    raw_refresh = (payload.refresh_token if payload and payload.refresh_token else None) or request.cookies.get(
        REFRESH_COOKIE_NAME
    )
    if raw_refresh:
        try:
            claims = decode_refresh_token(raw_refresh)
            if claims.get("sub") == current_user.id:
                _revoke_refresh_jti(db, claims, current_user.id)
        except pyjwt.PyJWTError:
            pass
    _clear_auth_cookies(response)
    record_audit(db, action="user.logout", entity_type="user", entity_id=current_user.id, user_id=current_user.id)
    db.commit()


@router.post("/logout-all", status_code=status.HTTP_200_OK)
def logout_all_devices(
    response: Response,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, str]:
    """Invalidate every previously issued access and refresh token across all devices."""
    current_user.token_valid_after = datetime.now(UTC) + timedelta(milliseconds=1)
    _clear_auth_cookies(response)
    record_audit(
        db,
        action="user.logout_all",
        entity_type="user",
        entity_id=current_user.id,
        user_id=current_user.id,
    )
    db.commit()
    return {"status": "All active sessions revoked"}


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
def register_user(
    payload: RegisterRequest,
    response: Response,
    db: Session = Depends(get_db),
) -> TokenResponse:
    """Register a standard non-admin BuildGuard account and email an OTP verification code."""
    email_norm = payload.email.strip().lower()
    validate_password_strength(payload.password, email=email_norm)
    existing = db.scalar(select(User).where(User.email == email_norm))
    if existing is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email already registered")

    # Security rule: public self-registration can never grant admin privileges.
    safe_role = payload.role if payload.role in ("engineer", "viewer") else "engineer"
    user = User(
        email=email_norm,
        full_name=payload.full_name.strip(),
        role=safe_role,
        hashed_password=hash_password(payload.password),
        is_active=True,
        email_verified=False,
    )
    otp_code = _issue_otp_for_user(user, "verify_email")
    db.add(user)
    db.flush()
    token = create_access_token(subject=user.id, role=user.role)
    refresh = create_refresh_token(subject=user.id, role=user.role)
    record_audit(
        db,
        action="user.create",
        entity_type="user",
        entity_id=user.id,
        user_id=user.id,
        details={"role": user.role},
    )
    db.commit()
    db.refresh(user)
    _set_auth_cookies(response, token, refresh)
    is_prod = settings.APP_ENV.lower() == "production"
    return TokenResponse(
        access_token=token,
        refresh_token=refresh,
        user=UserOut.model_validate(user),
        dev_verification_otp=None if is_prod else otp_code,
    )


@router.post("/admin/users", response_model=UserOut, status_code=status.HTTP_201_CREATED)
def admin_create_user(
    payload: AdminCreateUserRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin")),
) -> UserOut:
    """Admin-only endpoint to provision accounts including elevated roles."""
    email_norm = payload.email.strip().lower()
    validate_password_strength(payload.password, email=email_norm)
    if db.scalar(select(User).where(User.email == email_norm)) is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email already registered")

    user = User(
        email=email_norm,
        full_name=payload.full_name.strip(),
        role=payload.role,
        hashed_password=hash_password(payload.password),
        is_active=True,
        email_verified=payload.email_verified,
    )
    db.add(user)
    db.flush()
    record_audit(
        db,
        action="user.admin_create",
        entity_type="user",
        entity_id=user.id,
        user_id=current_user.id,
        details={"created_role": user.role},
    )
    db.commit()
    db.refresh(user)
    return UserOut.model_validate(user)


@router.get("/admin/users", response_model=list[UserOut])
def admin_list_users(
    db: Session = Depends(get_db),
    _current_user: User = Depends(require_roles("admin")),
) -> list[UserOut]:
    """Admin-only user directory for role and active-status administration."""
    rows = list(db.scalars(select(User).order_by(User.created_at.desc())))
    return [UserOut.model_validate(u) for u in rows]


@router.patch("/admin/users/{user_id}", response_model=UserOut)
def admin_update_user(
    user_id: str,
    payload: AdminUpdateUserRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin")),
) -> UserOut:
    """Admin-only role and activation management (blocks self-deactivation)."""
    target = db.get(User, user_id)
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    if target.id == current_user.id and payload.is_active is False:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot deactivate own admin account")
    if target.id == current_user.id and payload.role is not None and payload.role != "admin":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot downgrade own admin role")
    if payload.role is not None:
        target.role = payload.role
    if payload.is_active is not None:
        target.is_active = payload.is_active
    record_audit(
        db,
        action="user.admin_update",
        entity_type="user",
        entity_id=target.id,
        user_id=current_user.id,
        details={"role": target.role, "is_active": target.is_active},
    )
    db.commit()
    db.refresh(target)
    return UserOut.model_validate(target)


@router.post("/otp/request", status_code=status.HTTP_200_OK)
def request_email_otp(payload: OtpRequestPayload, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Send a single-use 6-digit email OTP for passwordless sign-in or email verification."""
    email_norm = payload.email.strip().lower()
    user = db.scalar(select(User).where(User.email == email_norm))
    is_prod = settings.APP_ENV.lower() == "production"
    if user is None or not user.is_active:
        return {"message": "If an account exists for that email, a verification code has been dispatched."}
    code = _issue_otp_for_user(user, payload.purpose)
    record_audit(db, action="user.otp_requested", entity_type="user", entity_id=user.id, user_id=user.id)
    db.commit()
    resp: dict[str, Any] = {
        "message": "One-time verification code sent to your email.",
        "expires_in_sec": _OTP_TTL_MINUTES * 60,
    }
    if not is_prod:
        resp["dev_otp"] = code
    return resp


@router.post("/verify-email", response_model=UserOut)
def verify_user_email(payload: OtpVerifyPayload, db: Session = Depends(get_db)) -> UserOut:
    """Verify email ownership using a valid 6-digit OTP code."""
    email_norm = payload.email.strip().lower()
    user = db.scalar(select(User).where(User.email == email_norm))
    if (
        user is None
        or not user.otp_code_hash
        or user.otp_purpose != "verify_email"
        or user.otp_expires_at is None
        or _as_utc(user.otp_expires_at) < datetime.now(UTC)
        or not verify_otp_code(email_norm, "verify_email", payload.code, user.otp_code_hash)
    ):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid or expired verification code")

    user.email_verified = True
    user.otp_code_hash = None
    user.otp_expires_at = None
    user.otp_purpose = None
    record_audit(db, action="user.email_verified", entity_type="user", entity_id=user.id, user_id=user.id)
    db.commit()
    db.refresh(user)
    return UserOut.model_validate(user)


@router.post("/otp/login", response_model=TokenResponse)
def login_with_email_otp(payload: OtpVerifyPayload, db: Session = Depends(get_db)) -> TokenResponse:
    """Authenticate an existing account using email + single-use 6-digit OTP."""
    now = datetime.now(UTC)
    email_norm = payload.email.strip().lower()
    user = db.scalar(select(User).where(User.email == email_norm))
    if user is not None and user.locked_until is not None and _as_utc(user.locked_until) > now:
        retry_sec = max(1, int((_as_utc(user.locked_until) - now).total_seconds()))
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Account temporarily locked. Retry in {retry_sec}s.",
            headers={"Retry-After": str(retry_sec)},
        )

    if (
        user is None
        or not user.is_active
        or not user.otp_code_hash
        or user.otp_purpose != "login"
        or user.otp_expires_at is None
        or _as_utc(user.otp_expires_at) < now
        or not verify_otp_code(email_norm, "login", payload.code, user.otp_code_hash)
    ):
        if user is not None:
            user.failed_login_attempts = int(user.failed_login_attempts or 0) + 1
            if user.failed_login_attempts >= _LOCKOUT_THRESHOLD:
                delay_sec = min(300, 15 * (2 ** (user.failed_login_attempts - _LOCKOUT_THRESHOLD)))
                user.locked_until = now + timedelta(seconds=delay_sec)
            db.commit()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired OTP code")

    user.email_verified = True
    user.failed_login_attempts = 0
    user.locked_until = None
    user.otp_code_hash = None
    user.otp_expires_at = None
    user.otp_purpose = None
    return _issue_session_tokens(user, db, "user.otp_login")


@router.post("/password-reset/request", status_code=status.HTTP_200_OK)
def request_password_reset(payload: PasswordResetRequestPayload, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Email a signed, single-use 30-minute password-reset token (or log dev reset link if SMTP is unconfigured)."""
    email_norm = payload.email.strip().lower()
    user = db.scalar(select(User).where(User.email == email_norm))
    is_prod = settings.APP_ENV.lower() == "production"
    smtp_configured = bool(settings.SMTP_HOST and settings.SMTP_HOST.strip())
    if user is None or not user.is_active:
        return {
            "message": "If an account exists for that email, password reset instructions have been processed.",
            "smtp_configured": smtp_configured,
        }
    reset_token = create_password_reset_token(user.id, user.email, user.hashed_password)
    get_email_sender().send(
        to_email=user.email,
        subject="BuildGuard AI Password Reset",
        body_text=(
            "Reset your BuildGuard AI password with this single-use token (expires in 30 minutes):\n"
            f"/?reset_token={reset_token}\nToken: {reset_token}"
        ),
    )
    record_audit(db, action="user.password_reset_requested", entity_type="user", entity_id=user.id, user_id=user.id)
    db.commit()
    resp: dict[str, Any] = {
        "message": (
            "Password reset instructions sent via email."
            if smtp_configured
            else (
                "SMTP email server is not configured on this server; dev reset token logged locally."
                if not is_prod
                else "SMTP email server is not configured on this server; contact your administrator."
            )
        ),
        "smtp_configured": smtp_configured,
    }
    if not is_prod:
        resp["dev_reset_token"] = reset_token
    return resp


@router.post("/password-reset/confirm", status_code=status.HTTP_200_OK)
def confirm_password_reset(payload: PasswordResetConfirmPayload, db: Session = Depends(get_db)) -> dict[str, str]:
    """Validate single-use reset token, enforce password policy, and revoke prior sessions."""
    import hashlib

    import jwt as pyjwt

    try:
        claims = decode_password_reset_token(payload.token)
    except pyjwt.PyJWTError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid or expired reset token") from exc

    user_id = claims.get("sub")
    user = db.get(User, user_id) if isinstance(user_id, str) else None
    if user is None or not user.is_active:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid reset token")

    expected_pwh = hashlib.sha256(user.hashed_password.encode("utf-8")).hexdigest()[:16]
    if claims.get("pwh") != expected_pwh:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Reset token already consumed")
    if not _revoke_refresh_jti(db, claims, user.id):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Reset token already consumed")

    validate_password_strength(payload.new_password, email=user.email)
    user.hashed_password = hash_password(payload.new_password)
    user.failed_login_attempts = 0
    user.locked_until = None
    user.token_valid_after = datetime.now(UTC) + timedelta(milliseconds=1)
    record_audit(db, action="user.password_reset", entity_type="user", entity_id=user.id, user_id=user.id)
    db.commit()
    return {"status": "Password updated and prior sessions invalidated"}


@router.get("/me", response_model=UserOut)
def get_me(current_user: User = Depends(get_current_user)) -> UserOut:
    return UserOut.model_validate(current_user)


@router.patch("/privacy", response_model=UserOut)
def update_privacy_settings(
    payload: PrivacyConsentUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> UserOut:
    """Persist user opt-in consent for sending construction images/data to external Gemini API."""
    current_user.external_ai_consent = payload.external_ai_consent
    record_audit(
        db,
        action="user.privacy_consent",
        entity_type="user",
        entity_id=current_user.id,
        user_id=current_user.id,
        details={"external_ai_consent": payload.external_ai_consent},
    )
    db.commit()
    db.refresh(current_user)
    return UserOut.model_validate(current_user)


@router.get("/me/export")
def export_account_data(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    """Export personal profile, owned projects, reviews, defect annotations, reports, and audit entries."""
    owned_projects = list(db.scalars(select(Project).where(Project.created_by == current_user.id)))
    reviews = list(db.scalars(select(Review).where(Review.reviewer_id == current_user.id)))
    defects = list(db.scalars(select(Defect).where(Defect.created_by == current_user.id)))
    reports = list(db.scalars(select(Report).where(Report.created_by == current_user.id)))
    audits = list(
        db.scalars(
            select(AuditLog).where(AuditLog.user_id == current_user.id).order_by(AuditLog.created_at.desc()).limit(200)
        )
    )
    return {
        "exported_at": datetime.now(UTC).isoformat(),
        "user": UserOut.model_validate(current_user).model_dump(mode="json"),
        "projects": [
            {"id": p.id, "name": p.name, "location": p.location, "created_at": p.created_at.isoformat()}
            for p in owned_projects
        ],
        "reviews": [
            {"id": r.id, "project_id": r.project_id, "status": r.status, "comment": r.comment} for r in reviews
        ],
        "defects": [
            {"id": d.id, "project_id": d.project_id, "title": d.title, "review_status": d.review_status}
            for d in defects
        ],
        "reports": [{"id": rp.id, "project_id": rp.project_id, "title": rp.title} for rp in reports],
        "audit_log": [
            {"action": a.action, "entity_type": a.entity_type, "created_at": a.created_at.isoformat()} for a in audits
        ],
    }


@router.delete("/me", status_code=status.HTTP_204_NO_CONTENT)
def delete_own_account(
    payload: DeleteAccountRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Response:
    """Verify current password, delete owned non-sample user projects, and erase personal account data."""
    if not verify_password(payload.password, current_user.hashed_password):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Incorrect password")
    owned = list(db.scalars(select(Project).where(Project.created_by == current_user.id, Project.is_sample.is_(False))))
    for proj in owned:
        db.delete(proj)
    db.flush()
    db.delete(current_user)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
