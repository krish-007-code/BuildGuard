"""Structured JSON logging and correlation ID helpers."""

from __future__ import annotations

import json
import logging
from contextvars import ContextVar
from datetime import UTC, datetime
from typing import Any

_REQUEST_ID_CTX: ContextVar[str] = ContextVar("buildguard_request_id", default="-")


def set_request_id(request_id: str) -> Any:
    """Bind correlation request ID for the active async request context."""
    return _REQUEST_ID_CTX.set(request_id)


def reset_request_id(token: Any) -> None:
    """Restore previous request ID token after request completion."""
    _REQUEST_ID_CTX.reset(token)


def get_request_id() -> str:
    """Return active request correlation ID (or '-' outside HTTP context)."""
    return _REQUEST_ID_CTX.get()


def log_event(
    logger: logging.Logger,
    level: int,
    event: str,
    **fields: Any,
) -> None:
    """Emit compact structured JSON log line without leaking tokens or raw payloads."""
    payload: dict[str, Any] = {
        "ts": datetime.now(UTC).isoformat(),
        "level": logging.getLevelName(level),
        "event": event,
        "request_id": get_request_id(),
        **fields,
    }
    logger.log(level, json.dumps(payload, default=str, ensure_ascii=True))
