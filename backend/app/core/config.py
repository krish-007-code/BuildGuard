from pathlib import Path

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_DIR = Path(__file__).resolve().parents[3]
_DEFAULT_DEV_SECRET = "dev-only-change-before-production-buildguard-ai"


class Settings(BaseSettings):
    """Typed application settings loaded from environment / .env with startup checks."""

    model_config = SettingsConfigDict(
        env_file=str(ROOT_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_NAME: str = "BuildGuard AI"
    APP_ENV: str = "development"
    DATABASE_URL: str = f"sqlite:///{(ROOT_DIR / 'storage' / 'buildguard.db').as_posix()}"
    STORAGE_DIR: str = str(ROOT_DIR / "storage")
    JWT_SECRET_KEY: str = _DEFAULT_DEV_SECRET
    JWT_ALGORITHM: str = "HS256"
    JWT_EXPIRE_MINUTES: int = 720
    REFRESH_TOKEN_EXPIRE_MINUTES: int = 10080
    CORS_ORIGINS: str = "http://localhost:5173,http://127.0.0.1:5173"
    MAX_UPLOAD_MB: int = 250
    PHOTO_MAX_UPLOAD_MB: int = 20
    MAX_XYZ_POINTS: int = 2_000_000
    MAX_IMAGE_PIXELS: int = 40_000_000
    RATE_LIMIT_ENABLED: bool = True
    RATE_LIMIT_PER_MIN: int = 120
    TRUSTED_PROXIES: str = ""
    REDIS_URL: str | None = None
    STORAGE_BACKEND: str = "local"
    S3_ENDPOINT_URL: str | None = None
    S3_BUCKET: str = ""
    S3_ACCESS_KEY_ID: str | None = None
    S3_SECRET_ACCESS_KEY: str | None = None
    S3_REGION: str = "auto"
    SENTRY_DSN: str | None = None
    INITIAL_ADMIN_EMAIL: str | None = None
    INITIAL_ADMIN_PASSWORD: str | None = None
    DEMO_SEED_ENABLED: bool = True
    GEMINI_API_KEY: str = ""
    DAILY_AI_QUOTA: int = 50
    REQUIRE_VERIFIED_EMAIL_FOR_AI: bool = True
    COST_UNCERTAINTY_PCT: int = 30
    DEFECT_MIN_AREA_RATIO: float = 0.0018
    DEFECT_MAX_AREA_RATIO: float = 0.24
    DEFECT_MIN_LENGTH_PX: int = 20
    DEFECT_MIN_EDGE_DENSITY: float = 0.018
    SMTP_HOST: str | None = None
    SMTP_PORT: int = 587
    SMTP_USER: str | None = None
    SMTP_PASSWORD: str | None = None
    SMTP_FROM: str = "noreply@buildguard.ai"

    @field_validator("JWT_EXPIRE_MINUTES")
    @classmethod
    def _validate_expire(cls, value: int) -> int:
        if value < 5 or value > 43200:
            raise ValueError("JWT_EXPIRE_MINUTES must be between 5 and 43200")
        return value

    @field_validator("JWT_SECRET_KEY")
    @classmethod
    def _validate_secret_len(cls, value: str) -> str:
        if len(value.strip()) < 16:
            raise ValueError("JWT_SECRET_KEY must be at least 16 characters")
        return value.strip()

    def validate_runtime(self) -> None:
        """Fail fast in production if insecure defaults or ephemeral/in-memory stores are active."""
        if self.APP_ENV.lower() == "production":
            key = self.JWT_SECRET_KEY.strip()
            weak_keys = {_DEFAULT_DEV_SECRET, "changeme", "secret", "dev-secret", "password"}
            if key in weak_keys or len(key) < 32:
                raise RuntimeError(
                    "Invalid production configuration: JWT_SECRET_KEY must be a unique >= 32-char secret."
                )
            if not self.DATABASE_URL.strip():
                raise RuntimeError(
                    "Invalid production configuration: DATABASE_URL is required."
                )
            if self.DATABASE_URL.startswith("sqlite"):
                raise RuntimeError(
                    "Invalid production configuration: DATABASE_URL must point to Postgres in production."
                )
            storage_backend = self.STORAGE_BACKEND.strip().lower()
            if storage_backend not in {"s3", "local"}:
                raise RuntimeError(
                    "Invalid production configuration: STORAGE_BACKEND must be 's3' or 'local'."
                )
            if storage_backend == "s3" and not self.S3_BUCKET.strip():
                raise RuntimeError(
                    "Invalid production configuration: S3_BUCKET is required when STORAGE_BACKEND='s3'."
                )
            if not (self.REDIS_URL and self.REDIS_URL.strip()):
                raise RuntimeError(
                    "Invalid production configuration: REDIS_URL is required in production for rate limiting."
                )

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]

    @property
    def storage_path(self) -> Path:
        p = Path(self.STORAGE_DIR)
        p.mkdir(parents=True, exist_ok=True)
        for sub in ("ifc", "scans", "photos", "reports", "thumbnails", "octrees"):
            (p / sub).mkdir(parents=True, exist_ok=True)
        return p


settings = Settings()
