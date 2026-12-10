from __future__ import annotations

from datetime import UTC, datetime
from io import BytesIO
from typing import Any

from fastapi import HTTPException, status
from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.entities import User

_ALLOWED_IMAGE_FORMATS: dict[str, tuple[str, str]] = {
    "PNG": ("PNG", "image/png"),
    "JPEG": ("JPEG", "image/jpeg"),
    "WEBP": ("WEBP", "image/webp"),
}


def sanitize_and_validate_image_bytes(raw: bytes, ext: str) -> tuple[bytes, int, int, str]:
    """
    Validate an image against decompression bombs and spoofed MIME content, normalize orientation,
    and strip EXIF/GPS/IPTC/ICC metadata before saving or external processing.
    Returns (clean_bytes, width_px, height_px, content_type).
    """
    _ = ext
    prev_limit = Image.MAX_IMAGE_PIXELS
    Image.MAX_IMAGE_PIXELS = settings.MAX_IMAGE_PIXELS
    try:
        try:
            with Image.open(BytesIO(raw)) as probe:
                fmt = (probe.format or "").upper()
                if fmt not in _ALLOWED_IMAGE_FORMATS:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Image content does not match allowed PNG, JPEG, or WEBP format",
                    )
                probe.verify()
        except Image.DecompressionBombError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Image dimensions exceed maximum allowed pixel limit",
            ) from exc
        except HTTPException:
            raise
        except (UnidentifiedImageError, OSError, SyntaxError, ValueError) as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Uploaded file is not a valid PNG/JPG/WEBP image",
            ) from exc

        try:
            with Image.open(BytesIO(raw)) as src:
                img_fmt, content_type = _ALLOWED_IMAGE_FORMATS[fmt]
                transposed = ImageOps.exif_transpose(src)
                if transposed is None:
                    transposed = src
                width_px, height_px = transposed.size
                if width_px <= 0 or height_px <= 0 or (width_px * height_px) > settings.MAX_IMAGE_PIXELS:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Image dimensions exceed maximum allowed pixel limit",
                    )
                if img_fmt == "JPEG" and transposed.mode not in {"RGB", "L"}:
                    clean_img = transposed.convert("RGB")
                elif transposed.mode not in {"RGB", "RGBA", "L"}:
                    clean_img = transposed.convert("RGBA")
                else:
                    clean_img = transposed.copy()

                # Re-encode pixels without copying EXIF/GPS/IPTC/comment metadata chunks
                out = BytesIO()
                clean_img.info.clear()
                save_kwargs: dict[str, Any] = {}
                if img_fmt == "JPEG":
                    save_kwargs["quality"] = 92
                elif img_fmt == "WEBP":
                    save_kwargs["quality"] = 90
                clean_img.save(out, format=img_fmt, **save_kwargs)
                return out.getvalue(), int(width_px), int(height_px), content_type
        except HTTPException:
            raise
        except Image.DecompressionBombError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Image dimensions exceed maximum allowed pixel limit",
            ) from exc
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Unable to sanitize uploaded image",
            ) from exc
    finally:
        Image.MAX_IMAGE_PIXELS = prev_limit


def enforce_ai_access_and_quota(
    db: Session,
    user: User,
    *,
    consume: bool = True,
) -> None:
    """Enforce verified email gate and per-user daily quota for AI / Photo-to-BIM calls."""
    if settings.REQUIRE_VERIFIED_EMAIL_FOR_AI and not user.email_verified and user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Verify your email address before running AI inspection or Photo-to-BIM analysis.",
        )

    today_key = datetime.now(UTC).strftime("%Y-%m-%d")
    if user.daily_ai_date != today_key:
        user.daily_ai_date = today_key
        user.daily_ai_count = 0

    if user.role != "admin" and int(user.daily_ai_count or 0) >= settings.DAILY_AI_QUOTA:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Daily AI and Photo-to-BIM quota ({settings.DAILY_AI_QUOTA}/day) reached. Try again tomorrow.",
            headers={"Retry-After": "3600"},
        )

    if consume:
        user.daily_ai_count = int(user.daily_ai_count or 0) + 1
        db.flush()
