import logging
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from sqlalchemy import text

from app.api.v1.router import api_v1_router
from app.core.config import ROOT_DIR, settings
from app.core.database import Base, SessionLocal, engine
from app.core.logging_utils import get_request_id, log_event
from app.core.security_middleware import RateLimitMiddleware, SecurityHeadersMiddleware
from app.services.seed import seed_initial_data

logger = logging.getLogger("buildguard.app")


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    settings.validate_runtime()
    if settings.SENTRY_DSN:
        try:
            import sentry_sdk

            sentry_sdk.init(dsn=settings.SENTRY_DSN, traces_sample_rate=0.1, environment=settings.APP_ENV)
        except ImportError:
            log_event(logger, logging.WARNING, "observability.sentry_not_installed")
    _ = settings.storage_path
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        seed_initial_data(db)
    yield


app = FastAPI(
    title=settings.APP_NAME,
    version="0.1.0",
    description="BuildGuard AI — BIM x LiDAR Deviation & Structural Inspection API",
    lifespan=lifespan,
    docs_url=None if settings.APP_ENV.lower() == "production" else "/docs",
    redoc_url=None if settings.APP_ENV.lower() == "production" else "/redoc",
    openapi_url=None if settings.APP_ENV.lower() == "production" else "/openapi.json",
)

app.add_middleware(SecurityHeadersMiddleware)
app.add_middleware(RateLimitMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=settings.cors_origin_list != ["*"],
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    """Return generic client errors while logging full trace server-side only."""
    log_event(
        logger,
        logging.ERROR,
        "http.unhandled_exception",
        method=request.method,
        path=request.url.path,
        error_type=type(exc).__name__,
    )
    return JSONResponse(
        status_code=500,
        content={"detail": "Internal server error", "request_id": get_request_id()},
    )


app.include_router(api_v1_router)


@app.get("/health", tags=["Health"])
def health_check() -> JSONResponse:
    try:
        with SessionLocal() as db:
            db.execute(text("SELECT 1"))
    except Exception:
        return JSONResponse(
            status_code=503,
            content={"status": "degraded", "app": settings.APP_NAME, "db": "unavailable"},
        )
    return JSONResponse(status_code=200, content={"status": "ok", "app": settings.APP_NAME, "db": "ok"})


@app.get("/health/ready", tags=["Health"])
def readiness_check() -> JSONResponse:
    """Deep readiness probe checking SQL database, object storage backend, and optional Redis."""
    checks: dict[str, str] = {"db": "ok", "storage": settings.STORAGE_BACKEND.lower(), "redis": "not_configured"}
    healthy = True
    try:
        with SessionLocal() as db:
            db.execute(text("SELECT 1"))
    except Exception:
        checks["db"] = "unavailable"
        healthy = False

    if settings.STORAGE_BACKEND.strip().lower() == "s3":
        try:
            from app.core.storage import get_storage

            _ = get_storage().exists("health-probe")
            checks["storage"] = "s3_ok"
        except Exception:
            checks["storage"] = "s3_unavailable"
            healthy = False

    if settings.REDIS_URL and settings.REDIS_URL.strip():
        try:
            import redis

            r = redis.from_url(settings.REDIS_URL, socket_connect_timeout=2)
            r.ping()
            checks["redis"] = "ok"
        except Exception:
            checks["redis"] = "unavailable"
            if settings.APP_ENV.lower() == "production":
                healthy = False

    return JSONResponse(
        status_code=200 if healthy else 503,
        content={"status": "ready" if healthy else "degraded", "app": settings.APP_NAME, **checks},
    )


def _resolve_frontend_dist() -> Path | None:
    env_dir = os.environ.get("FRONTEND_DIST_DIR")
    candidates = [
        Path(env_dir) if env_dir else None,
        Path("/app/frontend_dist"),
        ROOT_DIR / "frontend" / "dist",
    ]
    for c in candidates:
        if c and (c / "index.html").is_file():
            return c.resolve()
    return None


FRONTEND_DIST_DIR = _resolve_frontend_dist()


@app.get("/{full_path:path}", include_in_schema=False)
def serve_spa_frontend(full_path: str) -> FileResponse:
    if full_path.startswith("api/") or full_path == "api":
        raise HTTPException(status_code=404, detail="API endpoint not found")
    if settings.APP_ENV.lower() == "production":
        raise HTTPException(status_code=404, detail="Frontend not served by the API")
    if FRONTEND_DIST_DIR is None:
        raise HTTPException(status_code=404, detail="Frontend build directory not present")

    candidate = (FRONTEND_DIST_DIR / full_path).resolve()
    if full_path and FRONTEND_DIST_DIR in candidate.parents and candidate.is_file():
        return FileResponse(candidate)
    return FileResponse(FRONTEND_DIST_DIR / "index.html")
