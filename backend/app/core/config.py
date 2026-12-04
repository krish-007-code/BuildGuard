from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_DIR = Path(__file__).resolve().parents[3]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(ROOT_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_NAME: str = "BuildGuard AI"
    APP_ENV: str = "development"
    DATABASE_URL: str = f"sqlite:///{(ROOT_DIR / 'storage' / 'buildguard.db').as_posix()}"
    STORAGE_DIR: str = str(ROOT_DIR / "storage")
    JWT_SECRET_KEY: str = "dev-only-change-before-production-buildguard-ai"
    JWT_ALGORITHM: str = "HS256"
    JWT_EXPIRE_MINUTES: int = 720
    CORS_ORIGINS: str = "http://localhost:5173,http://127.0.0.1:5173"
    MAX_UPLOAD_MB: int = 250
    GEMINI_API_KEY: str = ""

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
