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
    RATE_LIMIT_ENABLED: bool = True
    RATE_LIMIT_PER_MIN: int = 120
    TRUSTED_PROXIES: str = ""
    REDIS_URL: str | None = None
    SENTRY_DSN: str | None = None
    INITIAL_ADMIN_EMAIL: str | None = None
    INITIAL_ADMIN_PASSWORD: str | None = None
    DEMO_SEED_ENABLED: bool = True
    GEMINI_API_KEY: str = ""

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
        """Fail fast in production if default/weak dev JWT secret is still active."""
        if self.APP_ENV.lower() == "production":
            key = self.JWT_SECRET_KEY.strip()
            weak_keys = {_DEFAULT_DEV_SECRET, "changeme", "secret", "dev-secret", "password"}
            if key in weak_keys or len(key) < 32:
                raise RuntimeError(
                    "Invalid production configuration: JWT_SECRET_KEY must be a unique >= 32-char secret."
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
