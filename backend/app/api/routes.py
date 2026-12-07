"""FastAPI REST endpoints for CodeMind X repository intelligence dashboard."""

from __future__ import annotations

import json
import logging
import os
from pathlib import Path
import string
from typing import Literal

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from sqlalchemy import desc, func, select, text
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import (
    enforce_ask_rate_limit,
    enforce_scan_rate_limit,
    is_public_deployment,
    require_access_key,
    require_local_filesystem_mode,
)
from app.db.database import get_db
from app.db.models import (
    DependencyEdge,
    QAHistory,
    QualityFinding,
    RepositoryScan,
    ScannedFile,
    SymbolRecord,
)
from app.schemas.api import (
    ApplyFixRequest,
    ApplyFixResponse,
    AskQuestionRequest,
    AskQuestionResponse,
    ComplexityBucket,
    DependencyGraphResponse,
    DirectoryBrowseResponse,
    FileDetailResponse,
    FileOverview,
    FindingSummary,
    FixFindingRequest,
    FixFindingResponse,
    FolderUploadScanRequest,
    GitHubScanRequest,
    GraphEdge,
    GraphNode,
    HealthResponse,
    LanguageStat,
    QuickLocation,
    RetrievedSnippet,
    RiskFactorBreakdown,
    ScanCreateRequest,
    ScanOverviewResponse,
    ScanSummary,
    SymbolSummary,
    VerifiedCitation,
)
from app.services.analyst import AnalysisContext, AnalystResult, answer_repository_question
from app.services.fixer import generate_finding_fix
from app.services.github_cloner import GitHubCloneError, cloned_github_repository
from app.services.scan_service import ScanSourceMetadata, execute_repository_scan
from app.services.upload_scanner import UploadValidationError, staged_uploaded_files, staged_zip_repository

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api", tags=["codemind"])


def _to_file_overview(f: ScannedFile, finding_count: int = 0) -> FileOverview:
    return FileOverview(
        id=f.id,
        relative_path=f.relative_path,
        module_name=f.module_name,
        loc=f.loc,
        sloc=f.sloc,
        comments=f.comments,
        maintainability_index=f.maintainability_index,
        avg_complexity=f.avg_complexity,
        max_complexity=f.max_complexity,
        function_count=f.function_count,
        class_count=f.class_count,
        import_count=f.import_count,
        in_degree=f.in_degree,
        out_degree=f.out_degree,
        pagerank=f.pagerank,
        risk_score=f.risk_score,
        risk_tier=f.risk_tier,  # type: ignore[arg-type]
        risk_breakdown=[RiskFactorBreakdown(**b) for b in json.loads(f.risk_breakdown_json or "[]")],
        risk_reasons=json.loads(f.risk_reasons_json or "[]"),
        parse_error=f.parse_error,
        finding_count=finding_count,
    )


def _to_finding_summary(fnd: QualityFinding) -> FindingSummary:
    return FindingSummary(
        id=fnd.id,
        relative_path=fnd.relative_path,
        rule_id=fnd.rule_id,
        category=fnd.category,
        severity=fnd.severity,  # type: ignore[arg-type]
        finding_kind=fnd.finding_kind,  # type: ignore[arg-type]
        message=fnd.message,
        recommendation=fnd.recommendation,
        start_line=fnd.start_line,
        end_line=fnd.end_line,
        symbol_name=fnd.symbol_name,
    )


def _get_scan_or_404(db: Session, scan_id: str) -> RepositoryScan:
    scan = db.get(RepositoryScan, scan_id)
    if scan is None:
        raise HTTPException(status_code=404, detail=f"Scan '{scan_id}' not found.")
    return scan


def _list_available_drives() -> list[str]:
    if os.name == "nt":
        return [f"{letter}:\\" for letter in string.ascii_uppercase if os.path.exists(f"{letter}:\\")]
    return ["/"]


def _add_if_valid_dir(label: str, path: Path, seen_paths: set[str], out: list[QuickLocation]) -> None:
    try:
        resolved = str(path.resolve())
        if path.is_dir() and resolved not in seen_paths:
            seen_paths.add(resolved)
            out.append(QuickLocation(label=label, path=resolved))
    except OSError as exc:
        logger.debug("Skipped quick path %s: %s", path, exc)


def _collect_quick_locations() -> list[QuickLocation]:
    project_root = Path(__file__).resolve().parents[3]
    backend_root = Path(__file__).resolve().parents[2]
    home = Path.home()
    candidates = [
        ("CodeMind Backend (Demo)", backend_root),
        ("Home Folder", home),
        ("Desktop", home / "Desktop"),
        ("OneDrive Desktop", home / "OneDrive" / "Desktop"),
        ("Documents", home / "Documents"),
        ("Downloads", home / "Downloads"),
        ("CodeMind Workspace", project_root),
    ]
    quick_locations: list[QuickLocation] = []
    seen_paths: set[str] = set()
    for label, p in candidates:
        _add_if_valid_dir(label, p, seen_paths, quick_locations)
    return quick_locations


def _is_browsable_subdir(entry: Path) -> bool:
    ignored = {"node_modules", "__pycache__", "venv", "$Recycle.Bin", "System Volume Information"}
    return entry.is_dir() and not entry.name.startswith(".") and entry.name not in ignored


def _list_subdirectories(target: Path) -> list[str]:
    try:
        entries = sorted(target.iterdir(), key=lambda p: p.name.lower())
    except PermissionError as exc:
        logger.warning("Permission denied browsing %s: %s", target, exc)
        return []
    return [str(e) for e in entries if _is_browsable_subdir(e)][:80]


@router.get("/health", response_model=HealthResponse)
def health_check(db: Session = Depends(get_db)) -> HealthResponse:
    settings = get_settings()
    db_ok = True
    try:
        db.execute(text("SELECT 1"))
    except Exception:
        db_ok = False
    db_backend: Literal["sqlite", "postgresql"] = "sqlite" if settings.database_url.startswith("sqlite") else "postgresql"
    return HealthResponse(
        app_name=settings.app_name,
        version=settings.app_version,
        llm_mode=settings.active_llm_mode,
        database_connected=db_ok,
        database_backend=db_backend,
        public_mode=is_public_deployment(),
        auth_required=bool(settings.access_key.strip()),
    )


@router.get(
    "/browse-dirs",
    response_model=DirectoryBrowseResponse,
    dependencies=[Depends(require_access_key), Depends(require_local_filesystem_mode)],
)
def browse_directories(path: str | None = Query(default=None)) -> DirectoryBrowseResponse:
    """List drives, user quick locations, and subdirectories across the local machine."""
    target = Path(path).expanduser().resolve() if path else Path.home()
    if not target.exists() or not target.is_dir():
        raise HTTPException(status_code=400, detail=f"Invalid directory: {target}")

    parent = str(target.parent) if target.parent != target else None
    return DirectoryBrowseResponse(
        current_path=str(target),
        parent_path=parent,
        directories=_list_subdirectories(target),
        quick_locations=_collect_quick_locations(),
        drives=_list_available_drives(),
    )


@router.post(
    "/scans",
    response_model=ScanOverviewResponse,
    status_code=201,
    dependencies=[Depends(require_access_key), Depends(require_local_filesystem_mode)],
)
def create_scan(payload: ScanCreateRequest, db: Session = Depends(get_db)) -> ScanOverviewResponse:
    try:
        scan = execute_repository_scan(db, payload.directory_path, ScanSourceMetadata(source_type="local"))
    except FileNotFoundError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return get_scan_overview(scan.id, db)


@router.post(
    "/scans/github",
    response_model=ScanOverviewResponse,
    status_code=201,
    dependencies=[Depends(require_access_key), Depends(enforce_scan_rate_limit)],
)
def create_github_scan(payload: GitHubScanRequest, db: Session = Depends(get_db)) -> ScanOverviewResponse:
    """Safely shallow-clone a public GitHub repository and run full CodeMind X analysis."""
    try:
        with cloned_github_repository(payload.repo_url, payload.branch) as cloned:
            meta = ScanSourceMetadata(
                source_type="github",
                source_url=cloned.normalized_url,
                branch=cloned.branch,
                commit_sha=cloned.commit_sha,
                repo_name_override=cloned.repo_name,
                root_path_display=cloned.normalized_url,
            )
            scan = execute_repository_scan(db, str(cloned.local_path), meta)
    except GitHubCloneError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return get_scan_overview(scan.id, db)


@router.post(
    "/scans/upload-zip",
    response_model=ScanOverviewResponse,
    status_code=201,
    dependencies=[Depends(require_access_key), Depends(enforce_scan_rate_limit)],
)
async def create_zip_upload_scan(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
) -> ScanOverviewResponse:
    """Scan an uploaded .zip repository archive safely without relying on server filesystem."""
    zip_bytes = await file.read()
    repo_label = (file.filename or "uploaded-repo").removesuffix(".zip")
    try:
        with staged_zip_repository(zip_bytes) as staged_dir:
            meta = ScanSourceMetadata(
                source_type="upload",
                repo_name_override=repo_label,
                root_path_display=f"upload://{file.filename or 'archive.zip'}",
            )
            scan = execute_repository_scan(db, str(staged_dir), meta)
    except UploadValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return get_scan_overview(scan.id, db)


@router.post(
    "/scans/upload-files",
    response_model=ScanOverviewResponse,
    status_code=201,
    dependencies=[Depends(require_access_key), Depends(enforce_scan_rate_limit)],
)
def create_folder_upload_scan(
    payload: FolderUploadScanRequest,
    db: Session = Depends(get_db),
) -> ScanOverviewResponse:
    """Scan a set of browser-selected folder files safely in an isolated temporary directory."""
    try:
        with staged_uploaded_files(payload.files) as staged_dir:
            meta = ScanSourceMetadata(
                source_type="upload",
                repo_name_override=payload.repo_name,
                root_path_display=f"upload://{payload.repo_name}",
            )
            scan = execute_repository_scan(db, str(staged_dir), meta)
    except UploadValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return get_scan_overview(scan.id, db)


def _to_scan_summary(s: RepositoryScan, total_f: int, high_f: int) -> ScanSummary:
    return ScanSummary(
        id=s.id,
        repo_name=s.repo_name,
        root_path=s.root_path,
        source_type=(s.source_type or "local"),  # type: ignore[arg-type]
        source_url=s.source_url,
        branch=s.branch,
        commit_sha=s.commit_sha,
        total_files_seen=s.total_files_seen,
        python_files_count=s.python_files_count,
        parse_error_count=s.parse_error_count,
        total_sloc=s.total_sloc,
        total_functions=s.total_functions,
        total_classes=s.total_classes,
        avg_complexity=s.avg_complexity,
        max_complexity=s.max_complexity,
        findings_count=total_f,
        high_findings_count=high_f,
        created_at=s.created_at,
    )


@router.get("/scans", response_model=list[ScanSummary], dependencies=[Depends(require_access_key)])
def list_scans(db: Session = Depends(get_db)) -> list[ScanSummary]:
    scans = db.scalars(select(RepositoryScan).order_by(desc(RepositoryScan.created_at)).limit(25)).all()
    results: list[ScanSummary] = []
    for s in scans:
        total_f = db.scalar(select(func.count(QualityFinding.id)).where(QualityFinding.scan_id == s.id)) or 0
        high_f = (
            db.scalar(
                select(func.count(QualityFinding.id)).where(
                    QualityFinding.scan_id == s.id, QualityFinding.severity == "high"
                )
            )
            or 0
        )
        results.append(_to_scan_summary(s, total_f, high_f))
    return results


def _summarize_findings_for_overview(
    findings: list[QualityFinding],
) -> tuple[dict[str, int], int, list[QualityFinding]]:
    counts: dict[str, int] = {}
    high_cnt = 0
    for fnd in findings:
        counts[fnd.file_id] = counts.get(fnd.file_id, 0) + 1
        if fnd.severity == "high":
            high_cnt += 1
    sev_order = {"high": 0, "warning": 1, "info": 2}
    sorted_findings = sorted(findings, key=lambda x: (sev_order.get(x.severity, 3), x.relative_path))
    return counts, high_cnt, sorted_findings


def _load_json_list(raw: str | None) -> list:
    return json.loads(raw or "[]")


@router.get("/scans/{scan_id}", response_model=ScanOverviewResponse, dependencies=[Depends(require_access_key)])
def get_scan_overview(scan_id: str, db: Session = Depends(get_db)) -> ScanOverviewResponse:
    scan = _get_scan_or_404(db, scan_id)
    files = db.scalars(select(ScannedFile).where(ScannedFile.scan_id == scan_id).order_by(desc(ScannedFile.risk_score))).all()
    findings = db.scalars(select(QualityFinding).where(QualityFinding.scan_id == scan_id)).all()
    counts, high_cnt, sorted_findings = _summarize_findings_for_overview(findings)

    summary = _to_scan_summary(scan, len(findings), high_cnt)
    return ScanOverviewResponse(
        **summary.model_dump(),
        language_stats=[LanguageStat(**x) for x in _load_json_list(scan.language_stats_json)],
        complexity_distribution=[ComplexityBucket(**x) for x in _load_json_list(scan.complexity_dist_json)],
        circular_dependencies=_load_json_list(scan.cycles_json),
        top_risk_files=[_to_file_overview(f, counts.get(f.id, 0)) for f in files[:15]],
        recent_findings=[_to_finding_summary(fnd) for fnd in sorted_findings[:25]],
        disclaimers=[
            "Heuristic Risk Scores are transparent weighted static metrics (complexity, SLOC, coupling, heuristic findings) — NOT trained ML predictions.",
            "Quality Findings are static AST/Radon heuristic rules — NOT confirmed runtime defects or test failures.",
        ],
    )


def _count_findings_by_file(db: Session, scan_id: str) -> dict[str, int]:
    counts: dict[str, int] = {}
    for fid in db.scalars(select(QualityFinding.file_id).where(QualityFinding.scan_id == scan_id)).all():
        counts[fid] = counts.get(fid, 0) + 1
    return counts


def _matches_file_query(f: ScannedFile, q_low: str) -> bool:
    return q_low in f.relative_path.lower() or q_low in f.module_name.lower()


@router.get("/scans/{scan_id}/files", response_model=list[FileOverview], dependencies=[Depends(require_access_key)])
def list_scan_files(
    scan_id: str,
    q: str | None = Query(default=None),
    sort_by: Literal["risk_score", "max_complexity", "sloc", "path"] = "risk_score",
    db: Session = Depends(get_db),
) -> list[FileOverview]:
    _get_scan_or_404(db, scan_id)
    files = db.scalars(select(ScannedFile).where(ScannedFile.scan_id == scan_id)).all()
    counts = _count_findings_by_file(db, scan_id)
    if q:
        q_low = q.lower()
        files = [f for f in files if _matches_file_query(f, q_low)]

    key_map = {
        "risk_score": lambda x: x.risk_score,
        "max_complexity": lambda x: x.max_complexity,
        "sloc": lambda x: x.sloc,
        "path": lambda x: x.relative_path,
    }
    files.sort(key=key_map[sort_by], reverse=(sort_by != "path"))
    return [_to_file_overview(f, counts.get(f.id, 0)) for f in files]


def _get_scanned_file_or_404(db: Session, scan_id: str, file_id: str) -> ScannedFile:
    _get_scan_or_404(db, scan_id)
    f = db.get(ScannedFile, file_id)
    if f is None or f.scan_id != scan_id:
        raise HTTPException(status_code=404, detail="File not found in this scan.")
    return f


def _to_symbol_summary(s: SymbolRecord) -> SymbolSummary:
    return SymbolSummary(
        id=s.id,
        name=s.name,
        qualified_name=s.qualified_name,
        symbol_type=s.symbol_type,
        start_line=s.start_line,
        end_line=s.end_line,
        line_count=s.line_count,
        arg_count=s.arg_count,
        complexity=s.complexity,
        signature=s.signature,
        docstring=s.docstring,
        is_async=s.is_async,
    )


@router.get("/scans/{scan_id}/files/{file_id}", response_model=FileDetailResponse, dependencies=[Depends(require_access_key)])
def get_file_detail(scan_id: str, file_id: str, db: Session = Depends(get_db)) -> FileDetailResponse:
    f = _get_scanned_file_or_404(db, scan_id, file_id)
    syms = db.scalars(select(SymbolRecord).where(SymbolRecord.file_id == file_id).order_by(SymbolRecord.start_line)).all()
    fnds = db.scalars(select(QualityFinding).where(QualityFinding.file_id == file_id).order_by(QualityFinding.start_line)).all()
    overview = _to_file_overview(f, len(fnds))
    return FileDetailResponse(
        **overview.model_dump(),
        content=f.content,
        imports=_load_json_list(f.imports_json),
        symbols=[_to_symbol_summary(s) for s in syms],
        findings=[_to_finding_summary(x) for x in fnds],
    )


@router.post("/scans/{scan_id}/files/{file_id}/fix", response_model=FixFindingResponse, dependencies=[Depends(require_access_key)])
def fix_file_finding(
    scan_id: str,
    file_id: str,
    payload: FixFindingRequest,
    db: Session = Depends(get_db),
) -> FixFindingResponse:
    """Generate a copyable, AST/AI-assisted fix for a specific heuristic finding in a file."""
    scan = _get_scan_or_404(db, scan_id)
    f = _get_scanned_file_or_404(db, scan_id, file_id)
    finding = db.get(QualityFinding, payload.finding_id)
    if finding is None or finding.file_id != file_id:
        raise HTTPException(status_code=404, detail="Finding not found for this file.")

    res = generate_finding_fix(f, finding)
    can_apply = (not get_settings().public_mode) and scan.source_type == "local" and Path(scan.root_path).exists()
    return FixFindingResponse(
        finding_id=finding.id,
        rule_id=res.rule_id,
        file_path=f.relative_path,
        start_line=res.start_line,
        end_line=res.end_line,
        original_snippet=res.original_snippet,
        fixed_snippet=res.fixed_snippet,
        fixed_full_content=res.fixed_full_content,
        explanation=res.explanation,
        fix_mode=res.fix_mode,
        can_apply_to_disk=can_apply,
    )


def _resolve_writable_local_target(root_path: str, relative_path: str) -> Path:
    root = Path(root_path).resolve()
    target = (root / relative_path).resolve()
    try:
        target.relative_to(root)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Refused path outside scanned repository root.") from exc
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Local target file no longer exists on disk.")
    return target


@router.post(
    "/scans/{scan_id}/files/{file_id}/apply-fix",
    response_model=ApplyFixResponse,
    dependencies=[Depends(require_access_key), Depends(require_local_filesystem_mode)],
)
def apply_fix_to_local_file(
    scan_id: str,
    file_id: str,
    payload: ApplyFixRequest,
    db: Session = Depends(get_db),
) -> ApplyFixResponse:
    """Apply a generated fix back to a local repository file inside the scanned root."""
    scan = _get_scan_or_404(db, scan_id)
    if scan.source_type != "local":
        raise HTTPException(status_code=400, detail="Disk write is only supported for local folder scans. Use Copy Fix for GitHub repos.")
    f = _get_scanned_file_or_404(db, scan_id, file_id)
    target = _resolve_writable_local_target(scan.root_path, f.relative_path)
    target.write_text(payload.fixed_full_content, encoding="utf-8")
    f.content = payload.fixed_full_content
    db.commit()
    return ApplyFixResponse(
        applied=True,
        file_path=f.relative_path,
        message=f"Saved fixed code to {f.relative_path}. Re-scan the folder to refresh metrics.",
    )


def _edge_in_cycle(e: DependencyEdge, grp_set: set[str]) -> bool:
    return e.target_kind == "internal" and e.source_path in grp_set and e.target_path in grp_set


def _collect_cycle_pairs(edges: list[DependencyEdge], cycles: list[list[str]]) -> set[tuple[str, str]]:
    cycle_pairs: set[tuple[str, str]] = set()
    for grp in cycles:
        grp_set = set(grp)
        cycle_pairs.update((e.source_path, e.target_path) for e in edges if _edge_in_cycle(e, grp_set))
    return cycle_pairs


def _build_internal_graph_nodes(files: list[ScannedFile]) -> list[GraphNode]:
    return [
        GraphNode(
            id=f.relative_path,
            label=f.relative_path.split("/")[-1],
            node_kind="internal",
            risk_score=f.risk_score,
            risk_tier=f.risk_tier,  # type: ignore[arg-type]
            sloc=f.sloc,
            max_complexity=f.max_complexity,
            in_degree=f.in_degree,
            out_degree=f.out_degree,
            pagerank=f.pagerank,
            file_id=f.id,
        )
        for f in files
    ]


def _map_graph_nodes_and_edges(
    files: list[ScannedFile],
    edges: list[DependencyEdge],
    cycles: list[list[str]],
    include_external: bool,
) -> tuple[list[GraphNode], list[GraphEdge]]:
    cycle_pairs = _collect_cycle_pairs(edges, cycles)
    nodes = _build_internal_graph_nodes(files)
    seen_external: set[str] = set()
    graph_edges: list[GraphEdge] = []

    for e in edges:
        target_id = e.target_path
        if e.target_kind == "external":
            if not include_external:
                continue
            if e.target_path not in seen_external:
                seen_external.add(e.target_path)
                nodes.append(GraphNode(id=f"ext:{e.target_path}", label=e.target_path, node_kind="external"))
            target_id = f"ext:{e.target_path}"

        graph_edges.append(
            GraphEdge(
                id=e.id,
                source=e.source_path,
                target=target_id,
                target_kind=e.target_kind,  # type: ignore[arg-type]
                import_statement=e.import_statement,
                line_number=e.line_number,
                is_cycle_edge=(e.source_path, e.target_path) in cycle_pairs,
            )
        )
    return nodes, graph_edges


@router.get("/scans/{scan_id}/graph", response_model=DependencyGraphResponse, dependencies=[Depends(require_access_key)])
def get_dependency_graph(
    scan_id: str,
    include_external: bool = Query(default=False),
    db: Session = Depends(get_db),
) -> DependencyGraphResponse:
    scan = _get_scan_or_404(db, scan_id)
    files = db.scalars(select(ScannedFile).where(ScannedFile.scan_id == scan_id)).all()
    edges = db.scalars(select(DependencyEdge).where(DependencyEdge.scan_id == scan_id)).all()
    cycles: list[list[str]] = json.loads(scan.cycles_json or "[]")

    nodes, graph_edges = _map_graph_nodes_and_edges(files, edges, cycles, include_external)
    most_coupled = [
        f.relative_path
        for f in sorted(files, key=lambda x: x.in_degree + x.out_degree, reverse=True)[:5]
        if (f.in_degree + f.out_degree) > 0
    ]
    return DependencyGraphResponse(
        scan_id=scan_id,
        nodes=nodes,
        edges=graph_edges,
        circular_dependencies=cycles,
        most_coupled_modules=most_coupled,
    )


@router.get("/scans/{scan_id}/findings", response_model=list[FindingSummary], dependencies=[Depends(require_access_key)])
def list_scan_findings(
    scan_id: str,
    severity: Literal["all", "high", "warning", "info"] = "all",
    category: str | None = None,
    db: Session = Depends(get_db),
) -> list[FindingSummary]:
    _get_scan_or_404(db, scan_id)
    stmt = select(QualityFinding).where(QualityFinding.scan_id == scan_id)
    if severity != "all":
        stmt = stmt.where(QualityFinding.severity == severity)
    if category and category != "all":
        stmt = stmt.where(QualityFinding.category == category)
    rows = db.scalars(stmt).all()
    sev_order = {"high": 0, "warning": 1, "info": 2}
    rows.sort(key=lambda x: (sev_order.get(x.severity, 3), x.relative_path, x.start_line))
    return [_to_finding_summary(r) for r in rows]


def _persist_qa_response(
    db: Session,
    scan_id: str,
    question: str,
    res: AnalystResult,
) -> AskQuestionResponse:
    citations_data = [
        {"file_path": c.file_path, "start_line": c.start_line, "end_line": c.end_line, "symbol_name": c.symbol_name, "verified": c.verified}
        for c in res.citations
    ]
    snippets_data = [
        {"file_path": s.file_path, "start_line": s.start_line, "end_line": s.end_line, "score": s.score, "reason": s.reason, "snippet": s.snippet}
        for s in res.retrieved_snippets
    ]
    entry = QAHistory(
        scan_id=scan_id,
        question=question,
        answer=res.answer,
        mode_used=res.mode_used,
        citations_json=json.dumps(citations_data),
        retrieved_snippets_json=json.dumps(snippets_data),
    )
    db.add(entry)
    db.commit()
    db.refresh(entry)
    return AskQuestionResponse(
        id=entry.id,
        question=entry.question,
        answer=entry.answer,
        mode_used=res.mode_used,
        grounding_status=res.grounding_status,
        intent_detected=res.intent_detected,
        citations=[VerifiedCitation(**c) for c in citations_data],
        retrieved_snippets=[RetrievedSnippet(**s) for s in snippets_data],
        follow_ups=res.follow_ups,
        unverified_citations_stripped=res.unverified_citations_stripped,
        created_at=entry.created_at,
    )


@router.post(
    "/scans/{scan_id}/ask",
    response_model=AskQuestionResponse,
    dependencies=[Depends(require_access_key), Depends(enforce_ask_rate_limit)],
)
def ask_repository(
    scan_id: str,
    payload: AskQuestionRequest,
    db: Session = Depends(get_db),
) -> AskQuestionResponse:
    scan = _get_scan_or_404(db, scan_id)
    ctx = AnalysisContext(
        scan=scan,
        files=db.scalars(select(ScannedFile).where(ScannedFile.scan_id == scan_id)).all(),
        symbols=db.scalars(select(SymbolRecord).where(SymbolRecord.scan_id == scan_id)).all(),
        edges=db.scalars(select(DependencyEdge).where(DependencyEdge.scan_id == scan_id)).all(),
        findings=db.scalars(select(QualityFinding).where(QualityFinding.scan_id == scan_id)).all(),
        history=db.scalars(select(QAHistory).where(QAHistory.scan_id == scan_id).order_by(desc(QAHistory.created_at)).limit(4)).all(),
    )
    res = answer_repository_question(question=payload.question, ctx=ctx, prefer_offline=payload.prefer_offline)
    return _persist_qa_response(db, scan_id, payload.question, res)


def _to_qa_history_item(r: QAHistory) -> AskQuestionResponse:
    cits = [VerifiedCitation(**c) for c in _load_json_list(r.citations_json)]
    snips = [RetrievedSnippet(**s) for s in _load_json_list(r.retrieved_snippets_json)]
    return AskQuestionResponse(
        id=r.id,
        question=r.question,
        answer=r.answer,
        mode_used=r.mode_used,  # type: ignore[arg-type]
        grounding_status="grounded" if (cits or snips) else "insufficient_evidence",
        citations=cits,
        retrieved_snippets=snips,
        created_at=r.created_at,
    )


@router.get("/scans/{scan_id}/qa-history", response_model=list[AskQuestionResponse], dependencies=[Depends(require_access_key)])
def get_qa_history(scan_id: str, db: Session = Depends(get_db)) -> list[AskQuestionResponse]:
    _get_scan_or_404(db, scan_id)
    rows = db.scalars(select(QAHistory).where(QAHistory.scan_id == scan_id).order_by(desc(QAHistory.created_at)).limit(20)).all()
    return [_to_qa_history_item(r) for r in rows]
