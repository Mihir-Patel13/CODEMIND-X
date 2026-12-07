"""End-to-end scan orchestrator persisting scanner, AST, Radon, NetworkX, and risk data into SQLite."""

from __future__ import annotations

from dataclasses import dataclass
import json
from sqlalchemy.orm import Session

from app.db.models import (
    DependencyEdge,
    QualityFinding,
    RepositoryScan,
    ScannedFile,
    SymbolRecord,
)
from app.services.graph_engine import GraphMetricsResult, build_dependency_graph
from app.services.quality import FileQualityMetrics, analyze_file_quality
from app.services.risk_engine import compute_heuristic_risk
from app.services.scanner import ParsedPythonFile, scan_local_repository


@dataclass
class ScanSourceMetadata:
    """Optional provenance metadata when scanning local or GitHub repositories."""

    source_type: str = "local"
    source_url: str | None = None
    branch: str | None = None
    commit_sha: str | None = None
    repo_name_override: str | None = None
    root_path_display: str | None = None


@dataclass
class _ScanAccumulators:
    total_sloc: int = 0
    total_funcs: int = 0
    total_classes: int = 0
    parse_errors: int = 0
    max_cc_overall: int = 0
    all_symbol_ccs: list[int] | None = None
    bucket_counts: dict[tuple[str, str], int] | None = None


def _complexity_bucket(cc: int) -> tuple[str, str]:
    if cc <= 5:
        return "1-5 (Low)", "A"
    if cc <= 10:
        return "6-10 (Moderate)", "B"
    if cc <= 20:
        return "11-20 (High)", "C"
    return "21+ (Very High)", "D-F"


def _persist_symbols(
    db: Session,
    scan_id: str,
    file_id: str,
    parsed: ParsedPythonFile,
    q_metrics: FileQualityMetrics,
    acc: _ScanAccumulators,
) -> None:
    assert acc.all_symbol_ccs is not None and acc.bucket_counts is not None
    for sym in parsed.symbols:
        sym_cc = q_metrics.symbol_complexities.get((sym.name, sym.start_line), 1)
        if sym.symbol_type in ("function", "method"):
            acc.all_symbol_ccs.append(sym_cc)
            acc.bucket_counts[_complexity_bucket(sym_cc)] += 1
        db.add(
            SymbolRecord(
                scan_id=scan_id,
                file_id=file_id,
                name=sym.name,
                qualified_name=sym.qualified_name,
                symbol_type=sym.symbol_type,
                start_line=sym.start_line,
                end_line=sym.end_line,
                line_count=sym.line_count,
                arg_count=sym.arg_count,
                complexity=sym_cc,
                signature=sym.signature,
                docstring=sym.docstring,
                is_async=sym.is_async,
            )
        )


def _persist_findings(
    db: Session,
    scan_id: str,
    file_id: str,
    q_metrics: FileQualityMetrics,
) -> None:
    for fnd in q_metrics.findings:
        db.add(
            QualityFinding(
                scan_id=scan_id,
                file_id=file_id,
                relative_path=fnd.relative_path,
                rule_id=fnd.rule_id,
                category=fnd.category,
                severity=fnd.severity,
                finding_kind=fnd.finding_kind,
                message=fnd.message,
                recommendation=fnd.recommendation,
                start_line=fnd.start_line,
                end_line=fnd.end_line,
                symbol_name=fnd.symbol_name,
            )
        )


def _count_symbol_kind(symbols: list, kind: str) -> int:
    return sum(1 for s in symbols if s.symbol_type == kind)


def _build_file_orm_row(
    scan_id: str,
    parsed: ParsedPythonFile,
    q_metrics: FileQualityMetrics,
    graph_res: GraphMetricsResult,
) -> ScannedFile:
    in_deg = graph_res.in_degrees.get(parsed.relative_path, 0)
    out_deg = graph_res.out_degrees.get(parsed.relative_path, 0)
    risk = compute_heuristic_risk(
        quality=q_metrics,
        in_degree=in_deg,
        out_degree=out_deg,
        has_parse_error=parsed.parse_error is not None,
    )
    breakdown_payload = [
        {"factor": b.factor, "points": b.points, "max_points": b.max_points, "detail": b.detail}
        for b in risk.breakdown
    ]
    return ScannedFile(
        scan_id=scan_id,
        relative_path=parsed.relative_path,
        module_name=parsed.module_name,
        loc=q_metrics.loc,
        sloc=q_metrics.sloc,
        comments=q_metrics.comments,
        blanks=q_metrics.blanks,
        maintainability_index=q_metrics.maintainability_index,
        avg_complexity=q_metrics.avg_complexity,
        max_complexity=q_metrics.max_complexity,
        function_count=_count_symbol_kind(parsed.symbols, "function") + _count_symbol_kind(parsed.symbols, "method"),
        class_count=_count_symbol_kind(parsed.symbols, "class"),
        import_count=len(parsed.imports),
        in_degree=in_deg,
        out_degree=out_deg,
        pagerank=graph_res.pagerank.get(parsed.relative_path, 0.0),
        risk_score=risk.score,
        risk_tier=risk.tier,
        risk_breakdown_json=json.dumps(breakdown_payload),
        risk_reasons_json=json.dumps(risk.reasons),
        parse_error=parsed.parse_error,
        content=parsed.content,
        imports_json=json.dumps([imp.statement for imp in parsed.imports]),
    )


def _persist_scanned_file(
    db: Session,
    scan_id: str,
    parsed: ParsedPythonFile,
    graph_res: GraphMetricsResult,
    acc: _ScanAccumulators,
) -> None:
    if parsed.parse_error:
        acc.parse_errors += 1
    q_metrics = analyze_file_quality(parsed)
    file_row = _build_file_orm_row(scan_id, parsed, q_metrics, graph_res)
    acc.total_sloc += q_metrics.sloc
    acc.total_funcs += file_row.function_count
    acc.total_classes += file_row.class_count
    acc.max_cc_overall = max(acc.max_cc_overall, q_metrics.max_complexity)

    db.add(file_row)
    db.flush()
    _persist_symbols(db, scan_id, file_row.id, parsed, q_metrics, acc)
    _persist_findings(db, scan_id, file_row.id, q_metrics)


def _finalize_scan_record(scan_record: RepositoryScan, acc: _ScanAccumulators) -> None:
    assert acc.all_symbol_ccs is not None and acc.bucket_counts is not None
    scan_record.parse_error_count = acc.parse_errors
    scan_record.total_sloc = acc.total_sloc
    scan_record.total_functions = acc.total_funcs
    scan_record.total_classes = acc.total_classes
    scan_record.avg_complexity = (
        round(sum(acc.all_symbol_ccs) / len(acc.all_symbol_ccs), 2) if acc.all_symbol_ccs else 0.0
    )
    scan_record.max_complexity = acc.max_cc_overall
    scan_record.complexity_dist_json = json.dumps(
        [{"bucket": b, "rank": r, "count": c} for (b, r), c in acc.bucket_counts.items()]
    )


def _persist_edges(db: Session, scan_id: str, graph_res: GraphMetricsResult) -> None:
    for edge in graph_res.edges:
        db.add(
            DependencyEdge(
                scan_id=scan_id,
                source_path=edge.source_path,
                target_path=edge.target_path,
                target_kind=edge.target_kind,
                import_statement=edge.import_statement,
                line_number=edge.line_number,
            )
        )


def _create_scan_header(db: Session, meta: ScanSourceMetadata, scan_res, graph_res: GraphMetricsResult) -> RepositoryScan:
    total_seen = max(1, scan_res.total_files_seen)
    lang_stats = [
        {"language": lang, "extension": ext, "file_count": cnt, "percentage": round((cnt / total_seen) * 100.0, 1)}
        for (lang, ext), cnt in scan_res.language_counts.most_common(12)
    ]
    scan_record = RepositoryScan(
        repo_name=meta.repo_name_override or scan_res.repo_name,
        root_path=meta.root_path_display or str(scan_res.root_path),
        source_type=meta.source_type,
        source_url=meta.source_url,
        branch=meta.branch,
        commit_sha=meta.commit_sha,
        total_files_seen=scan_res.total_files_seen,
        python_files_count=len(scan_res.python_files),
        cycles_json=json.dumps(graph_res.cycles),
        language_stats_json=json.dumps(lang_stats),
    )
    db.add(scan_record)
    db.flush()
    return scan_record


def execute_repository_scan(
    db: Session,
    directory_path: str,
    metadata: ScanSourceMetadata | None = None,
) -> RepositoryScan:
    """Run repository scan, AST extraction, Radon metrics, NetworkX graph, and persist to SQLite."""
    meta = metadata or ScanSourceMetadata()
    scan_res = scan_local_repository(directory_path)
    graph_res = build_dependency_graph(scan_res.python_files)
    scan_record = _create_scan_header(db, meta, scan_res, graph_res)

    acc = _ScanAccumulators(
        all_symbol_ccs=[],
        bucket_counts={("1-5 (Low)", "A"): 0, ("6-10 (Moderate)", "B"): 0, ("11-20 (High)", "C"): 0, ("21+ (Very High)", "D-F"): 0},
    )
    for parsed in scan_res.python_files:
        _persist_scanned_file(db, scan_record.id, parsed, graph_res, acc)
    _persist_edges(db, scan_record.id, graph_res)
    _finalize_scan_record(scan_record, acc)
    db.commit()
    db.refresh(scan_record)
    return scan_record
