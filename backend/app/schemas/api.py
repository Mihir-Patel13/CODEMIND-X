"""Strict Pydantic v2 request and response schemas for CodeMind X."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class HealthResponse(BaseModel):
    status: Literal["ok"] = "ok"
    app_name: str
    version: str
    llm_mode: Literal["openai", "gemini", "offline_grounded"]
    database_connected: bool
    database_backend: Literal["sqlite", "postgresql"] = "sqlite"
    public_mode: bool = False
    auth_required: bool = False
    execution_isolation: Literal["static_non_executing"] = "static_non_executing"


class UploadedFilePayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    relative_path: str = Field(..., min_length=1, max_length=512)
    content: str = Field(..., max_length=1_000_000)


class FolderUploadScanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    repo_name: str = Field(..., min_length=1, max_length=128)
    files: list[UploadedFilePayload] = Field(..., min_length=1, max_length=1500)


class ScanCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    directory_path: str = Field(..., min_length=1, max_length=1024)


class GitHubScanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    repo_url: str = Field(..., min_length=10, max_length=512)
    branch: str | None = Field(default=None, max_length=128)


class AskQuestionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: str = Field(..., min_length=2, max_length=2000)
    prefer_offline: bool = False


class LanguageStat(BaseModel):
    language: str
    extension: str
    file_count: int
    percentage: float


class ComplexityBucket(BaseModel):
    bucket: str
    rank: str
    count: int


class RiskFactorBreakdown(BaseModel):
    factor: str
    points: float
    max_points: float
    detail: str


class SymbolSummary(BaseModel):
    id: str
    name: str
    qualified_name: str
    symbol_type: str
    start_line: int
    end_line: int
    line_count: int
    arg_count: int
    complexity: int
    signature: str
    docstring: str | None = None
    is_async: bool


class FindingSummary(BaseModel):
    id: str
    relative_path: str
    rule_id: str
    category: str
    severity: Literal["info", "warning", "high"]
    finding_kind: Literal["heuristic_finding", "parse_error"]
    message: str
    recommendation: str
    start_line: int
    end_line: int
    symbol_name: str | None = None


class FileOverview(BaseModel):
    id: str
    relative_path: str
    module_name: str
    loc: int
    sloc: int
    comments: int
    maintainability_index: float
    avg_complexity: float
    max_complexity: int
    function_count: int
    class_count: int
    import_count: int
    in_degree: int
    out_degree: int
    pagerank: float
    risk_score: float
    risk_tier: Literal["low", "medium", "high"]
    score_kind: Literal["heuristic_risk_score"] = "heuristic_risk_score"
    risk_breakdown: list[RiskFactorBreakdown]
    risk_reasons: list[str]
    parse_error: str | None = None
    finding_count: int = 0


class FileDetailResponse(FileOverview):
    content: str
    imports: list[str]
    symbols: list[SymbolSummary]
    findings: list[FindingSummary]


class ScanSummary(BaseModel):
    id: str
    repo_name: str
    root_path: str
    source_type: Literal["local", "github", "upload"] = "local"
    source_url: str | None = None
    branch: str | None = None
    commit_sha: str | None = None
    total_files_seen: int
    python_files_count: int
    parse_error_count: int
    total_sloc: int
    total_functions: int
    total_classes: int
    avg_complexity: float
    max_complexity: int
    findings_count: int = 0
    high_findings_count: int = 0
    created_at: datetime


class ScanOverviewResponse(ScanSummary):
    language_stats: list[LanguageStat]
    complexity_distribution: list[ComplexityBucket]
    circular_dependencies: list[list[str]]
    top_risk_files: list[FileOverview]
    recent_findings: list[FindingSummary]
    disclaimers: list[str]


class GraphNode(BaseModel):
    id: str
    label: str
    node_kind: Literal["internal", "external"]
    risk_score: float = 0.0
    risk_tier: Literal["low", "medium", "high"] = "low"
    sloc: int = 0
    max_complexity: int = 0
    in_degree: int = 0
    out_degree: int = 0
    pagerank: float = 0.0
    file_id: str | None = None


class GraphEdge(BaseModel):
    id: str
    source: str
    target: str
    target_kind: Literal["internal", "external"]
    import_statement: str
    line_number: int
    is_cycle_edge: bool = False


class DependencyGraphResponse(BaseModel):
    scan_id: str
    nodes: list[GraphNode]
    edges: list[GraphEdge]
    circular_dependencies: list[list[str]]
    most_coupled_modules: list[str]


class VerifiedCitation(BaseModel):
    file_path: str
    start_line: int
    end_line: int
    symbol_name: str | None = None
    verified: bool = True


class RetrievedSnippet(BaseModel):
    file_path: str
    start_line: int
    end_line: int
    score: float
    reason: str
    snippet: str


class AskQuestionResponse(BaseModel):
    id: str
    question: str
    answer: str
    mode_used: Literal["openai", "gemini", "offline_grounded"]
    grounding_status: Literal["grounded", "insufficient_evidence"]
    intent_detected: str = "general"
    citations: list[VerifiedCitation]
    retrieved_snippets: list[RetrievedSnippet]
    follow_ups: list[str] = Field(default_factory=list)
    unverified_citations_stripped: int = 0
    created_at: datetime


class QuickLocation(BaseModel):
    label: str
    path: str


class DirectoryBrowseResponse(BaseModel):
    current_path: str
    parent_path: str | None
    directories: list[str]
    quick_locations: list[QuickLocation]
    drives: list[str]


class FixFindingRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    finding_id: str


class FixFindingResponse(BaseModel):
    finding_id: str
    rule_id: str
    file_path: str
    start_line: int
    end_line: int
    original_snippet: str
    fixed_snippet: str
    fixed_full_content: str
    explanation: str
    fix_mode: Literal["deterministic_ast", "llm_assisted"]
    can_apply_to_disk: bool = False


class ApplyFixRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    fixed_full_content: str


class ApplyFixResponse(BaseModel):
    applied: bool
    file_path: str
    message: str

