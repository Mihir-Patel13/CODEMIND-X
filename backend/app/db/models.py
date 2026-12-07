"""SQLAlchemy ORM models for CodeMind X repository scans and intelligence outputs."""

from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.database import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _uuid() -> str:
    return str(uuid4())


class RepositoryScan(Base):
    __tablename__ = "repository_scans"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    repo_name: Mapped[str] = mapped_column(String(255), nullable=False)
    root_path: Mapped[str] = mapped_column(Text, nullable=False)
    source_type: Mapped[str] = mapped_column(String(16), default="local")  # local | github
    source_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    branch: Mapped[str | None] = mapped_column(String(128), nullable=True)
    commit_sha: Mapped[str | None] = mapped_column(String(64), nullable=True)
    total_files_seen: Mapped[int] = mapped_column(Integer, default=0)
    python_files_count: Mapped[int] = mapped_column(Integer, default=0)
    parse_error_count: Mapped[int] = mapped_column(Integer, default=0)
    total_sloc: Mapped[int] = mapped_column(Integer, default=0)
    total_functions: Mapped[int] = mapped_column(Integer, default=0)
    total_classes: Mapped[int] = mapped_column(Integer, default=0)
    avg_complexity: Mapped[float] = mapped_column(Float, default=0.0)
    max_complexity: Mapped[int] = mapped_column(Integer, default=0)
    language_stats_json: Mapped[str] = mapped_column(Text, default="{}")
    complexity_dist_json: Mapped[str] = mapped_column(Text, default="[]")
    cycles_json: Mapped[str] = mapped_column(Text, default="[]")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    files: Mapped[list["ScannedFile"]] = relationship(
        back_populates="scan", cascade="all, delete-orphan"
    )
    edges: Mapped[list["DependencyEdge"]] = relationship(
        back_populates="scan", cascade="all, delete-orphan"
    )
    findings: Mapped[list["QualityFinding"]] = relationship(
        back_populates="scan", cascade="all, delete-orphan"
    )
    qa_entries: Mapped[list["QAHistory"]] = relationship(
        back_populates="scan", cascade="all, delete-orphan"
    )


class ScannedFile(Base):
    __tablename__ = "scanned_files"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    scan_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("repository_scans.id", ondelete="CASCADE"), index=True
    )
    relative_path: Mapped[str] = mapped_column(Text, nullable=False)
    module_name: Mapped[str] = mapped_column(Text, nullable=False)
    loc: Mapped[int] = mapped_column(Integer, default=0)
    sloc: Mapped[int] = mapped_column(Integer, default=0)
    comments: Mapped[int] = mapped_column(Integer, default=0)
    blanks: Mapped[int] = mapped_column(Integer, default=0)
    maintainability_index: Mapped[float] = mapped_column(Float, default=100.0)
    avg_complexity: Mapped[float] = mapped_column(Float, default=0.0)
    max_complexity: Mapped[int] = mapped_column(Integer, default=0)
    function_count: Mapped[int] = mapped_column(Integer, default=0)
    class_count: Mapped[int] = mapped_column(Integer, default=0)
    import_count: Mapped[int] = mapped_column(Integer, default=0)
    in_degree: Mapped[int] = mapped_column(Integer, default=0)
    out_degree: Mapped[int] = mapped_column(Integer, default=0)
    pagerank: Mapped[float] = mapped_column(Float, default=0.0)
    risk_score: Mapped[float] = mapped_column(Float, default=0.0)
    risk_tier: Mapped[str] = mapped_column(String(16), default="low")
    risk_breakdown_json: Mapped[str] = mapped_column(Text, default="[]")
    risk_reasons_json: Mapped[str] = mapped_column(Text, default="[]")
    parse_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    content: Mapped[str] = mapped_column(Text, default="")
    imports_json: Mapped[str] = mapped_column(Text, default="[]")

    scan: Mapped["RepositoryScan"] = relationship(back_populates="files")
    symbols: Mapped[list["SymbolRecord"]] = relationship(
        back_populates="file", cascade="all, delete-orphan"
    )
    findings: Mapped[list["QualityFinding"]] = relationship(
        back_populates="file", cascade="all, delete-orphan"
    )


class SymbolRecord(Base):
    __tablename__ = "symbol_records"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    scan_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("repository_scans.id", ondelete="CASCADE"), index=True
    )
    file_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("scanned_files.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    qualified_name: Mapped[str] = mapped_column(Text, nullable=False)
    symbol_type: Mapped[str] = mapped_column(String(32), nullable=False)
    start_line: Mapped[int] = mapped_column(Integer, nullable=False)
    end_line: Mapped[int] = mapped_column(Integer, nullable=False)
    line_count: Mapped[int] = mapped_column(Integer, nullable=False)
    arg_count: Mapped[int] = mapped_column(Integer, default=0)
    complexity: Mapped[int] = mapped_column(Integer, default=1)
    signature: Mapped[str] = mapped_column(Text, default="")
    docstring: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_async: Mapped[bool] = mapped_column(Boolean, default=False)

    file: Mapped["ScannedFile"] = relationship(back_populates="symbols")


class DependencyEdge(Base):
    __tablename__ = "dependency_edges"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    scan_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("repository_scans.id", ondelete="CASCADE"), index=True
    )
    source_path: Mapped[str] = mapped_column(Text, nullable=False)
    target_path: Mapped[str] = mapped_column(Text, nullable=False)
    target_kind: Mapped[str] = mapped_column(String(24), default="internal")
    import_statement: Mapped[str] = mapped_column(Text, default="")
    line_number: Mapped[int] = mapped_column(Integer, default=1)

    scan: Mapped["RepositoryScan"] = relationship(back_populates="edges")


class QualityFinding(Base):
    __tablename__ = "quality_findings"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    scan_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("repository_scans.id", ondelete="CASCADE"), index=True
    )
    file_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("scanned_files.id", ondelete="CASCADE"), index=True
    )
    relative_path: Mapped[str] = mapped_column(Text, nullable=False)
    rule_id: Mapped[str] = mapped_column(String(64), nullable=False)
    category: Mapped[str] = mapped_column(String(32), nullable=False)
    severity: Mapped[str] = mapped_column(String(16), nullable=False)
    finding_kind: Mapped[str] = mapped_column(String(32), default="heuristic_finding")
    message: Mapped[str] = mapped_column(Text, nullable=False)
    recommendation: Mapped[str] = mapped_column(Text, default="")
    start_line: Mapped[int] = mapped_column(Integer, nullable=False)
    end_line: Mapped[int] = mapped_column(Integer, nullable=False)
    symbol_name: Mapped[str | None] = mapped_column(String(255), nullable=True)

    scan: Mapped["RepositoryScan"] = relationship(back_populates="findings")
    file: Mapped["ScannedFile"] = relationship(back_populates="findings")


class QAHistory(Base):
    __tablename__ = "qa_history"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    scan_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("repository_scans.id", ondelete="CASCADE"), index=True
    )
    question: Mapped[str] = mapped_column(Text, nullable=False)
    answer: Mapped[str] = mapped_column(Text, nullable=False)
    mode_used: Mapped[str] = mapped_column(String(32), nullable=False)
    citations_json: Mapped[str] = mapped_column(Text, default="[]")
    retrieved_snippets_json: Mapped[str] = mapped_column(Text, default="[]")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    scan: Mapped["RepositoryScan"] = relationship(back_populates="qa_entries")
