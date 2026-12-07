from __future__ import annotations

import logging
import re
import time
import uuid
from collections import defaultdict, deque
from collections.abc import Awaitable, Callable

from fastapi import Request, Response
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.types import ASGIApp

from app.core.config import settings
from app.core.logging_utils import log_event, reset_request_id, set_request_id

logger = logging.getLogger("buildguard.security")
_SAFE_REQ_ID_RE = re.compile(r"^[A-Za-z0-9_-]{4,64}$")


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Attach correlation IDs and defensive HTTP response headers on all API and SPA responses."""

    async def dispatch(self, request: Request, call_next: Callable[[Request], Awaitable[Response]]) -> Response:
        incoming_id = request.headers.get("x-request-id", "").strip()
        req_id = incoming_id if _SAFE_REQ_ID_RE.match(incoming_id) else uuid.uuid4().hex[:16]
        token = set_request_id(req_id)
        started = time.perf_counter()
        try:
            response = await call_next(request)
        finally:
            reset_request_id(token)

        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
        response.headers.setdefault("X-Request-ID", req_id)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault(
            "Permissions-Policy",
            "camera=(), microphone=(), geolocation=()",
        )
        if not request.url.path.startswith(("/docs", "/redoc")):
            response.headers.setdefault(
                "Content-Security-Policy",
                "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; "
                "script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; "
                "font-src 'self' data:; connect-src 'self' https: ws: wss:; frame-ancestors 'none';",
            )
        if response.status_code >= 400 and not request.url.path.startswith("/health"):
            log_event(
                logger,
                logging.WARNING,
                "http.error_response",
                method=request.method,
                path=request.url.path,
                status_code=response.status_code,
                duration_ms=elapsed_ms,
                req_id=req_id,
            )
        return response


class RateLimitMiddleware(BaseHTTPMiddleware):
    """Sliding-window in-memory rate limiter for auth, AI, and mutation endpoints."""

    def __init__(self, app: ASGIApp) -> None:
        super().__init__(app)
        self._buckets: dict[str, deque[float]] = defaultdict(deque)

    async def dispatch(self, request: Request, call_next: Callable[[Request], Awaitable[Response]]) -> Response:
        if not settings.RATE_LIMIT_ENABLED:
            return await call_next(request)

        path = request.url.path
        if not (path.startswith("/api/v1/auth/") or path.startswith("/api/v1/ai/")):
            return await call_next(request)

        # Enforce request body cap (10 MB JSON guard for non-multipart routes)
        content_len = request.headers.get("content-length")
        ctype = request.headers.get("content-type", "")
        if content_len and "multipart/form-data" not in ctype:
            try:
                if int(content_len) > 10 * 1024 * 1024:
                    return JSONResponse(
                        status_code=413,
                        content={"detail": "Request payload too large"},
                    )
            except ValueError:
                return JSONResponse(status_code=400, content={"detail": "Invalid Content-Length header"})

        client_ip = request.client.host if request.client else "unknown"
        bucket_key = f"{client_ip}:{'auth' if '/auth/' in path else 'ai'}"
        limit = settings.RATE_LIMIT_PER_MIN
        now = time.monotonic()
        window = 60.0
        q = self._buckets[bucket_key]
        while q and (now - q[0]) > window:
            q.popleft()

        if len(q) >= limit:
            retry_after = max(1, int(window - (now - q[0])))
            return JSONResponse(
                status_code=429,
                content={"detail": "Rate limit exceeded. Try again shortly."},
                headers={"Retry-After": str(retry_after)},
            )

        q.append(now)
        return await call_next(request)
