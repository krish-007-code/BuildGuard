from __future__ import annotations

import hashlib
import hmac
import logging
import secrets
import smtplib
from abc import ABC, abstractmethod
from collections import deque
from datetime import UTC, datetime, timedelta
from email.message import EmailMessage
from typing import Any
from uuid import uuid4

import jwt

from app.core.config import settings
from app.core.logging_utils import log_event

logger = logging.getLogger("buildguard.email")

_DEV_OUTBOX: deque[dict[str, str]] = deque(maxlen=50)


class EmailSender(ABC):
    """Pluggable outbound email backend for OTP verification, login codes, and password resets."""

    @abstractmethod
    def send(self, *, to_email: str, subject: str, body_text: str) -> None:
        """Deliver a transactional email."""


class ConsoleEmailSender(EmailSender):
    """Development/test email sender writing structured logs and an inspectable in-memory outbox."""

    def send(self, *, to_email: str, subject: str, body_text: str) -> None:
        _DEV_OUTBOX.append(
            {
                "to": to_email,
                "subject": subject,
                "body": body_text,
                "sent_at": datetime.now(UTC).isoformat(),
            }
        )
        # Never dump OTP bodies into production logs
        if settings.APP_ENV.lower() == "production":
            log_event(logger, logging.INFO, "email.dispatched", subject=subject)
        else:
            log_event(logger, logging.INFO, "email.console_dev", to=to_email, subject=subject)


class SmtpEmailSender(EmailSender):
    """SMTP transactional email sender when SMTP_HOST is configured."""

    def send(self, *, to_email: str, subject: str, body_text: str) -> None:
        if not settings.SMTP_HOST:
            raise RuntimeError("SMTP_HOST is not configured")
        msg = EmailMessage()
        msg["Subject"] = subject
        msg["From"] = settings.SMTP_FROM
        msg["To"] = to_email
        msg.set_content(body_text)
        with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=10) as server:
            server.starttls()
            if settings.SMTP_USER and settings.SMTP_PASSWORD:
                server.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
            server.send_message(msg)


def get_email_sender() -> EmailSender:
    if settings.SMTP_HOST and settings.SMTP_HOST.strip():
        return SmtpEmailSender()
    return ConsoleEmailSender()


def get_dev_outbox() -> list[dict[str, str]]:
    """Return recent dev emails (available only in non-production environments)."""
    return list(_DEV_OUTBOX)


def generate_otp_code() -> str:
    """Return a cryptographically random 6-digit OTP code."""
    return f"{secrets.randbelow(1_000_000):06d}"


def hash_otp_code(email: str, purpose: str, code: str) -> str:
    """Compute keyed HMAC-SHA256 digest of a one-time code scoped to email and purpose."""
    msg = f"{email.strip().lower()}:{purpose}:{code.strip()}".encode()
    return hmac.new(settings.JWT_SECRET_KEY.encode("utf-8"), msg, hashlib.sha256).hexdigest()


def verify_otp_code(email: str, purpose: str, code: str, expected_hash: str) -> bool:
    """Constant-time OTP verification."""
    candidate = hash_otp_code(email, purpose, code)
    return hmac.compare_digest(candidate, expected_hash)


def create_password_reset_token(user_id: str, email: str, password_hash: str) -> str:
    """Issue a short-lived signed single-use password-reset JWT tied to the current password fingerprint."""
    now = datetime.now(UTC)
    payload: dict[str, Any] = {
        "sub": user_id,
        "email": email.strip().lower(),
        "type": "password_reset",
        "jti": uuid4().hex,
        "pwh": hashlib.sha256(password_hash.encode("utf-8")).hexdigest()[:16],
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=30)).timestamp()),
    }
    return jwt.encode(payload, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


def decode_password_reset_token(token: str) -> dict[str, Any]:
    decoded = jwt.decode(token, settings.JWT_SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])
    data = dict(decoded)
    if data.get("type") != "password_reset":
        raise jwt.InvalidTokenError("Expected a password reset token")
    return data
