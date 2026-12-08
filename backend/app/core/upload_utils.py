from __future__ import annotations

import re
from pathlib import Path

from fastapi import HTTPException, UploadFile, status

_UNSAFE_FILENAME_RE = re.compile(r"[^A-Za-z0-9._-]+")
_CHUNK_BYTES = 1024 * 1024


def sanitize_upload_filename(filename: str | None, fallback: str = "upload.bin", max_len: int = 120) -> str:
    """Return a normalized single-segment filename stripped of path separators and unsafe characters."""
    base = Path((filename or "").replace("\\", "/")).name.strip()
    if not base:
        base = fallback
    cleaned = _UNSAFE_FILENAME_RE.sub("_", base).lstrip(".")
    if not cleaned:
        cleaned = fallback
    if len(cleaned) <= max_len:
        return cleaned
    stem = Path(cleaned).stem[: max(8, max_len - len(Path(cleaned).suffix))]
    return f"{stem}{Path(cleaned).suffix}"[:max_len]


async def read_upload_bounded(
    file: UploadFile,
    *,
    max_bytes: int,
    empty_detail: str,
    oversized_detail: str,
) -> bytes:
    """Read an UploadFile incrementally up to max_bytes so oversized payloads fail without full buffering."""
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await file.read(_CHUNK_BYTES)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=oversized_detail)
        chunks.append(chunk)
    if total == 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=empty_detail)
    return b"".join(chunks)


def assert_path_within_storage(path: Path, storage_root: Path) -> Path:
    """Resolve path and verify it stays strictly within storage_root to block traversal outside storage."""
    root_resolved = storage_root.resolve()
    target_resolved = path.resolve()
    if root_resolved != target_resolved and root_resolved not in target_resolved.parents:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Stored artifact not found")
    return target_resolved
