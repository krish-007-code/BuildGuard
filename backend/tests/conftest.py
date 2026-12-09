from __future__ import annotations

import os
from pathlib import Path

import pytest

_TEST_DB_PATH = Path(__file__).resolve().parents[1] / ".pytest_buildguard.db"

# Isolate pytest SQLite state from storage/buildguard.db so Alembic dev runs stay clean.
os.environ.setdefault("DATABASE_URL", f"sqlite:///{_TEST_DB_PATH.as_posix()}")


@pytest.fixture(scope="session", autouse=True)
def _cleanup_test_db() -> object:
    for suffix in ("", "-wal", "-shm"):
        Path(f"{_TEST_DB_PATH}{suffix}").unlink(missing_ok=True)
    yield
    from app.core.database import engine

    engine.dispose()
    for suffix in ("", "-wal", "-shm"):
        Path(f"{_TEST_DB_PATH}{suffix}").unlink(missing_ok=True)


@pytest.fixture(scope="function", autouse=True)
def _reset_rate_limit_buckets() -> object:
    from app.core.security_middleware import RateLimitMiddleware

    RateLimitMiddleware.clear_local_buckets()
    yield
    RateLimitMiddleware.clear_local_buckets()
