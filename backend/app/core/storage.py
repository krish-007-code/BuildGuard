from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Any

import boto3
from botocore.config import Config as BotoConfig
from botocore.exceptions import ClientError

from app.core.config import settings
from app.core.upload_utils import assert_path_within_storage


def normalize_storage_key(key: str) -> str:
    """Validate and normalize a relative object key without path traversal or backslashes."""
    clean = key.replace("\\", "/").lstrip("/")
    parts = [part for part in clean.split("/") if part]
    if not parts or any(part in {".", ".."} for part in parts):
        raise ValueError("Invalid storage key")
    return "/".join(parts)


class StorageBackend(ABC):
    """Abstract persistent object storage interface for uploaded assets and generated artifacts."""

    @abstractmethod
    def put_bytes(self, key: str, data: bytes, content_type: str = "application/octet-stream") -> str:
        """Persist raw bytes under key and return the stored reference string."""

    @abstractmethod
    def get_bytes(self, key: str) -> bytes:
        """Read bytes stored under key or raise FileNotFoundError."""

    @abstractmethod
    def exists(self, key: str) -> bool:
        """Return True if an object exists at key."""

    @abstractmethod
    def delete(self, key: str) -> None:
        """Delete key if present."""

    @abstractmethod
    def get_download_url(self, key: str, expires_in: int = 300) -> str | None:
        """Return a short-lived signed download URL when supported, or None."""


class LocalDiskStorage(StorageBackend):
    """Local filesystem StorageBackend used for local development and automated tests."""

    def __init__(self, root_dir: Path) -> None:
        self.root_dir = root_dir.resolve()
        self.root_dir.mkdir(parents=True, exist_ok=True)

    def _resolve(self, key: str) -> Path:
        norm = normalize_storage_key(key)
        target = (self.root_dir / norm).resolve()
        assert_path_within_storage(target, self.root_dir)
        return target

    def put_bytes(self, key: str, data: bytes, content_type: str = "application/octet-stream") -> str:
        _ = content_type
        target = self._resolve(key)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        return str(target)

    def get_bytes(self, key: str) -> bytes:
        p = Path(key)
        if p.is_absolute():
            safe = assert_path_within_storage(p, self.root_dir)
        else:
            safe = self._resolve(key)
        if not safe.is_file():
            raise FileNotFoundError(key)
        return safe.read_bytes()

    def exists(self, key: str) -> bool:
        try:
            p = Path(key)
            safe = assert_path_within_storage(p, self.root_dir) if p.is_absolute() else self._resolve(key)
            return safe.is_file()
        except Exception:
            return False

    def delete(self, key: str) -> None:
        try:
            p = Path(key)
            safe = assert_path_within_storage(p, self.root_dir) if p.is_absolute() else self._resolve(key)
            safe.unlink(missing_ok=True)
        except Exception:
            pass

    def get_download_url(self, key: str, expires_in: int = 300) -> str | None:
        _ = (key, expires_in)
        return None


class S3StorageBackend(StorageBackend):
    """S3-compatible StorageBackend supporting AWS S3, Cloudflare R2, Supabase Storage, and MinIO."""

    def __init__(
        self,
        *,
        bucket: str,
        endpoint_url: str | None = None,
        access_key_id: str | None = None,
        secret_access_key: str | None = None,
        region_name: str = "auto",
        client: Any = None,
    ) -> None:
        if not bucket.strip():
            raise ValueError("S3_BUCKET must not be empty")
        self.bucket = bucket.strip()
        self.client = client or boto3.client(
            "s3",
            endpoint_url=(endpoint_url or None),
            aws_access_key_id=(access_key_id or None),
            aws_secret_access_key=(secret_access_key or None),
            region_name=(region_name or "us-east-1"),
            config=BotoConfig(signature_version="s3v4"),
        )

    @staticmethod
    def _extract_key(key_or_uri: str, bucket: str) -> str:
        prefix = f"s3://{bucket}/"
        if key_or_uri.startswith(prefix):
            return normalize_storage_key(key_or_uri[len(prefix) :])
        if key_or_uri.startswith("s3://"):
            parts = key_or_uri[5:].split("/", 1)
            return normalize_storage_key(parts[1] if len(parts) > 1 else parts[0])
        return normalize_storage_key(key_or_uri)

    def put_bytes(self, key: str, data: bytes, content_type: str = "application/octet-stream") -> str:
        norm = self._extract_key(key, self.bucket)
        self.client.put_object(Bucket=self.bucket, Key=norm, Body=data, ContentType=content_type)
        return f"s3://{self.bucket}/{norm}"

    def get_bytes(self, key: str) -> bytes:
        norm = self._extract_key(key, self.bucket)
        try:
            obj = self.client.get_object(Bucket=self.bucket, Key=norm)
            return bytes(obj["Body"].read())
        except ClientError as exc:
            code = str(exc.response.get("Error", {}).get("Code", ""))
            if code in {"NoSuchKey", "404"}:
                raise FileNotFoundError(key) from exc
            raise

    def exists(self, key: str) -> bool:
        norm = self._extract_key(key, self.bucket)
        try:
            self.client.head_object(Bucket=self.bucket, Key=norm)
            return True
        except ClientError:
            return False

    def delete(self, key: str) -> None:
        norm = self._extract_key(key, self.bucket)
        try:
            self.client.delete_object(Bucket=self.bucket, Key=norm)
        except ClientError:
            pass

    def get_download_url(self, key: str, expires_in: int = 300) -> str | None:
        norm = self._extract_key(key, self.bucket)
        return str(
            self.client.generate_presigned_url(
                "get_object",
                Params={"Bucket": self.bucket, "Key": norm},
                ExpiresIn=max(30, min(expires_in, 3600)),
            )
        )


def get_storage() -> StorageBackend:
    """Instantiate the configured StorageBackend from settings."""
    if settings.STORAGE_BACKEND.strip().lower() == "s3":
        return S3StorageBackend(
            bucket=settings.S3_BUCKET,
            endpoint_url=settings.S3_ENDPOINT_URL,
            access_key_id=settings.S3_ACCESS_KEY_ID,
            secret_access_key=settings.S3_SECRET_ACCESS_KEY,
            region_name=settings.S3_REGION or "us-east-1",
        )
    return LocalDiskStorage(settings.storage_path)


def store_artifact_bytes(key: str, data: bytes, content_type: str = "application/octet-stream") -> str:
    """Persist bytes using the configured StorageBackend (and mirror locally if local disk)."""
    return get_storage().put_bytes(key, data, content_type=content_type)


def store_artifact_file(key: str, local_file: Path, content_type: str = "application/octet-stream") -> str:
    """Sync a locally written file to the configured StorageBackend and return stored reference."""
    if settings.STORAGE_BACKEND.strip().lower() != "s3":
        return str(assert_path_within_storage(local_file, settings.storage_path))
    data = local_file.read_bytes()
    return get_storage().put_bytes(key, data, content_type=content_type)


def load_artifact_bytes(stored_ref: str) -> bytes:
    """Load bytes from S3 or legacy local storage path."""
    if stored_ref.startswith("s3://"):
        return get_storage().get_bytes(stored_ref)
    p = Path(stored_ref)
    if p.is_absolute():
        safe = assert_path_within_storage(p, settings.storage_path)
        if safe.is_file():
            return safe.read_bytes()
    return get_storage().get_bytes(stored_ref)


@contextmanager
def materialize_artifact_temp_path(stored_ref: str, suffix: str = ".bin") -> Iterator[Path]:
    """Yield a readable local Path for native parsers (Open3D / IfcOpenShell), downloading from S3 if needed."""
    if not stored_ref.startswith("s3://"):
        p = Path(stored_ref)
        if p.is_absolute():
            safe = assert_path_within_storage(p, settings.storage_path)
            if safe.is_file():
                yield safe
                return
    raw = load_artifact_bytes(stored_ref)
    tmp = NamedTemporaryFile(delete=False, suffix=suffix)
    try:
        tmp.write(raw)
        tmp.close()
        yield Path(tmp.name)
    finally:
        Path(tmp.name).unlink(missing_ok=True)
