"""Application settings loaded from environment variables."""

from functools import lru_cache
import os
from pathlib import Path
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime configuration for CodeMind X backend."""

    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "CodeMind X"
    app_version: str = "0.2.0-prod-ready"
    public_mode: bool = Field(default=False, alias="CODEMIND_PUBLIC_MODE")
    access_key: str = Field(default="", alias="CODEMIND_ACCESS_KEY")

    database_url_raw: str = Field(default="", alias="DATABASE_URL")
    codemind_db_path: str = Field(default="backend/codemind.db", alias="CODEMIND_DB_PATH")
    codemind_cors_origins: str = Field(
        default="http://localhost:5173,http://127.0.0.1:5173,http://[::1]:5173",
        alias="CODEMIND_CORS_ORIGINS",
    )

    openai_api_key: str = Field(default="", alias="OPENAI_API_KEY")
    openai_base_url: str = Field(default="https://api.openai.com/v1", alias="OPENAI_BASE_URL")
    openai_model: str = Field(default="gpt-4o-mini", alias="OPENAI_MODEL")

    gemini_api_key: str = Field(default="", alias="GEMINI_API_KEY")
    gemini_model: str = Field(default="gemini-2.5-flash", alias="GEMINI_MODEL")

    max_file_bytes: int = 1_000_000
    max_files_per_scan: int = 2_500
    max_upload_zip_bytes: int = 25_000_000
    max_upload_uncompressed_bytes: int = 50_000_000
    rate_limit_window_seconds: int = 900
    rate_limit_max_scans: int = 25
    rate_limit_max_asks: int = 60

    @property
    def cors_origins_list(self) -> list[str]:
        return [o.strip() for o in self.codemind_cors_origins.split(",") if o.strip()]

    @property
    def database_url(self) -> str:
        raw = self.database_url_raw.strip()
        if raw:
            if raw.startswith("postgres://"):
                return "postgresql+psycopg://" + raw[len("postgres://") :]
            if raw.startswith("postgresql://") and "+psycopg" not in raw:
                return "postgresql+psycopg://" + raw[len("postgresql://") :]
            return raw
        return self.sqlite_url

    @property
    def sqlite_url(self) -> str:
        if os.getenv("VERCEL") and not Path(self.codemind_db_path).is_absolute():
            db_path = Path("/tmp/codemind.db")
        else:
            db_path = Path(self.codemind_db_path)
            if not db_path.is_absolute():
                cwd = Path.cwd()
                if cwd.name == "backend" and self.codemind_db_path.startswith("backend/"):
                    db_path = cwd.parent / self.codemind_db_path
                else:
                    db_path = cwd / self.codemind_db_path
        db_path.parent.mkdir(parents=True, exist_ok=True)
        return f"sqlite:///{db_path.as_posix()}"

    @property
    def active_llm_mode(self) -> Literal["openai", "gemini", "offline_grounded"]:
        if self.openai_api_key.strip():
            return "openai"
        if self.gemini_api_key.strip():
            return "gemini"
        return "offline_grounded"


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
