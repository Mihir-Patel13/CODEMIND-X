"""Database engine and session management supporting SQLite (dev) and PostgreSQL (prod)."""

from collections.abc import Generator
import os

from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.exc import IntegrityError, ProgrammingError
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.core.config import get_settings


class Base(DeclarativeBase):
    """Declarative base for CodeMind X ORM models."""


def normalize_database_url(raw_url: str) -> str:
    """Normalize PostgreSQL URLs for psycopg and route Vercel default SQLite to writable /tmp."""
    url = raw_url.strip()
    if url.startswith("postgres://"):
        url = "postgresql+psycopg://" + url[len("postgres://") :]
    elif url.startswith("postgresql://"):
        url = "postgresql+psycopg://" + url[len("postgresql://") :]
    elif url == "sqlite:///./codemind.db" and os.getenv("VERCEL"):
        url = "sqlite:////tmp/codemind.db"
    return url


def _configure_sqlite_pragmas(dbapi_connection, _connection_record) -> None:
    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA foreign_keys=ON;")
    cursor.execute("PRAGMA journal_mode=WAL;")
    cursor.close()


def create_db_engine(db_url: str | None = None):
    url = normalize_database_url(db_url or get_settings().database_url)
    is_sqlite = url.startswith("sqlite")
    kwargs: dict = {"future": True, "pool_pre_ping": not is_sqlite}
    if is_sqlite:
        kwargs["connect_args"] = {"check_same_thread": False}
    engine = create_engine(url, **kwargs)
    if is_sqlite:
        event.listen(engine, "connect", _configure_sqlite_pragmas)
    return engine


engine = create_db_engine()
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


def _ensure_sqlite_columns(target_engine) -> None:
    """Apply additive column migrations safely for existing local SQLite databases."""
    if not str(target_engine.url).startswith("sqlite"):
        return
    expected = {
        "source_type": "VARCHAR(16) DEFAULT 'local'",
        "source_url": "TEXT",
        "branch": "VARCHAR(128)",
        "commit_sha": "VARCHAR(64)",
    }
    with target_engine.begin() as conn:
        cols = {
            row[1]
            for row in conn.execute(text("PRAGMA table_info(repository_scans)")).fetchall()
        }
        for col_name, col_ddl in expected.items():
            if col_name not in cols:
                conn.execute(text(f"ALTER TABLE repository_scans ADD COLUMN {col_name} {col_ddl}"))


_INITIALIZED = False


def init_db(target_engine=None) -> None:
    """Create database tables safely across concurrent serverless cold starts."""
    global _INITIALIZED
    from app.db import models  # noqa: F401

    eng = target_engine or engine
    if not inspect(eng).has_table("repository_scans"):
        try:
            Base.metadata.create_all(bind=eng)
        except (IntegrityError, ProgrammingError):
            if not inspect(eng).has_table("repository_scans"):
                raise
    _ensure_sqlite_columns(eng)
    if target_engine is None:
        _INITIALIZED = True


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency providing a scoped SQLAlchemy session."""
    if not _INITIALIZED:
        init_db()
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
