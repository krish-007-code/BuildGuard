from __future__ import annotations

import ipaddress
import logging
import re
import threading
import time
import uuid
import weakref
from collections import OrderedDict, deque
from collections.abc import Awaitable, Callable
from typing import Any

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
        if settings.APP_ENV.lower() == "production":
            response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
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


_MAX_BUCKETS = 4096

_RATE_LIMIT_PREFIXES: tuple[tuple[str, str, int], ...] = (
    ("/api/v1/auth/", "auth", 30),
    ("/api/v1/ai/", "ai", 60),
    ("/api/v1/models/upload", "upload", 30),
    ("/api/v1/scans/upload", "upload", 30),
    ("/api/v1/photos/upload", "upload", 45),
    ("/api/v1/reports/generate", "report", 45),
    ("/api/v1/build-designs", "build", 60),
)

_ALIGNMENT_COMPUTE_PREFIXES: tuple[str, ...] = (
    "/api/v1/alignment/run",
    "/api/v1/alignment/manual",
    "/api/v1/alignment/demo-benchmark",
)


def _resolve_client_ip(request: Request) -> str:
    peer_ip = request.client.host if request.client else "unknown"
    trusted_raw = [item.strip() for item in settings.TRUSTED_PROXIES.split(",") if item.strip()]
    if not trusted_raw or peer_ip == "unknown":
        return peer_ip
    try:
        peer_addr = ipaddress.ip_address(peer_ip)
        is_trusted = any(
            (peer_addr in ipaddress.ip_network(cidr, strict=False))
            if "/" in cidr
            else (peer_addr == ipaddress.ip_address(cidr))
            for cidr in trusted_raw
        )
    except ValueError:
        is_trusted = peer_ip in trusted_raw
    if not is_trusted:
        return peer_ip
    xff = request.headers.get("x-forwarded-for", "")
    if not xff:
        return peer_ip
    parts = [p.strip() for p in xff.split(",") if p.strip()]
    return parts[0] if parts else peer_ip


class RateLimitMiddleware(BaseHTTPMiddleware):
    """Sliding-window rate limiter with trusted-proxy resolution, optional Redis, and bounded LRU."""

    _instances: weakref.WeakSet[RateLimitMiddleware] = weakref.WeakSet()

    def __init__(self, app: ASGIApp) -> None:
        super().__init__(app)
        self._lock = threading.Lock()
        self._buckets: OrderedDict[str, deque[float]] = OrderedDict()
        RateLimitMiddleware._instances.add(self)
        self._redis: Any = None
        if settings.REDIS_URL:
            try:
                import redis

                self._redis = redis.from_url(settings.REDIS_URL, decode_responses=True)
            except Exception as exc:
                log_event(
                    logger,
                    logging.WARNING,
                    "rate_limit.redis_unavailable",
                    error_type=type(exc).__name__,
                )

    @classmethod
    def clear_local_buckets(cls) -> None:
        """Reset in-memory and Redis test sliding-window buckets between tests."""
        for inst in list(cls._instances):
            with inst._lock:
                inst._buckets.clear()
            if inst._redis is not None:
                try:
                    keys = list(inst._redis.scan_iter("bg:rl:*"))
                    if keys:
                        inst._redis.delete(*keys)
                except Exception:
                    pass

    def _classify_route(self, path: str, method: str = "GET") -> tuple[str, int] | None:
        if path.startswith("/api/v1/alignment/"):
            if method.upper() != "GET" or path.startswith(_ALIGNMENT_COMPUTE_PREFIXES):
                return "align", min(45, settings.RATE_LIMIT_PER_MIN)
            return "align_poll", max(180, settings.RATE_LIMIT_PER_MIN * 2)
        for prefix, tag, cap in _RATE_LIMIT_PREFIXES:
            if path.startswith(prefix):
                return tag, min(cap, settings.RATE_LIMIT_PER_MIN)
        return None

    async def dispatch(self, request: Request, call_next: Callable[[Request], Awaitable[Response]]) -> Response:
        if not settings.RATE_LIMIT_ENABLED:
            return await call_next(request)

        path = request.url.path
        route_info = self._classify_route(path, request.method)
        if route_info is None:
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

        tag, limit = route_info
        client_ip = _resolve_client_ip(request)
        bucket_key = f"{client_ip}:{tag}"

        if self._redis is not None:
            try:
                now_ms = int(time.time() * 1000)
                win_start = now_ms - 60_000
                rkey = f"bg:rl:{bucket_key}"
                pipe = self._redis.pipeline()
                pipe.zremrangebyscore(rkey, 0, win_start)
                pipe.zcard(rkey)
                pipe.zadd(rkey, {f"{now_ms}:{uuid.uuid4().hex[:6]}": now_ms})
                pipe.expire(rkey, 70)
                _, current_count, _, _ = pipe.execute()
                if int(current_count) >= limit:
                    return JSONResponse(
                        status_code=429,
                        content={"detail": "Rate limit exceeded. Try again shortly."},
                        headers={"Retry-After": "60"},
                    )
                return await call_next(request)
            except Exception:
                # Fall back gracefully to bounded local limiter if Redis transiently fails
                pass

        now = time.monotonic()
        window = 60.0
        with self._lock:
            q = self._buckets.get(bucket_key)
            if q is None:
                if len(self._buckets) >= _MAX_BUCKETS:
                    self._buckets.popitem(last=False)
                q = deque()
            else:
                self._buckets.move_to_end(bucket_key)
            self._buckets[bucket_key] = q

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
