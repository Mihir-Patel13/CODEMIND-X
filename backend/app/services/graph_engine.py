"""NetworkX dependency graph builder and structural coupling metrics."""

from __future__ import annotations

from dataclasses import dataclass
import logging

import networkx as nx

from app.services.scanner import ExtractedImport, ParsedPythonFile

logger = logging.getLogger(__name__)


@dataclass
class ResolvedEdge:
    source_path: str
    target_path: str
    target_kind: str  # internal | external
    import_statement: str
    line_number: int


@dataclass
class GraphMetricsResult:
    edges: list[ResolvedEdge]
    in_degrees: dict[str, int]
    out_degrees: dict[str, int]
    pagerank: dict[str, float]
    cycles: list[list[str]]


def _build_module_lookup(files: list[ParsedPythonFile]) -> dict[str, str]:
    """Map dotted module names and package paths to scanned relative POSIX paths."""
    lookup: dict[str, str] = {}
    for f in files:
        if not f.module_name or f.module_name == "__root__":
            continue
        lookup[f.module_name] = f.relative_path
        parts = f.module_name.split(".")
        for idx in range(1, len(parts)):
            lookup.setdefault(".".join(parts[idx:]), f.relative_path)
    return lookup


def _compute_base_module(source_file: ParsedPythonFile, level: int) -> str:
    src_parts = source_file.relative_path.split("/")
    pkg_parts = src_parts[:-1]
    up_steps = level - 1
    if src_parts[-1] == "__init__.py" and up_steps == 0:
        return ".".join(pkg_parts)
    if up_steps <= len(pkg_parts):
        return ".".join(pkg_parts[: len(pkg_parts) - up_steps])
    return ""


def _lookup_first_match(candidates: list[str], module_lookup: dict[str, str]) -> str | None:
    for c in candidates:
        if c in module_lookup:
            return module_lookup[c]
    return None


def _relative_candidate_module(source_file: ParsedPythonFile, imp: ExtractedImport) -> str:
    base_mod = _compute_base_module(source_file, imp.level)
    return f"{base_mod}.{imp.module}".strip(".") if imp.module else base_mod


def _resolve_relative_import(
    source_file: ParsedPythonFile,
    imp: ExtractedImport,
    module_lookup: dict[str, str],
) -> tuple[str, str]:
    candidate = _relative_candidate_module(source_file, imp)
    if candidate in module_lookup:
        return module_lookup[candidate], "internal"
    sub_candidates = [f"{candidate}.{sym}".strip(".") for sym in imp.names]
    hit = _lookup_first_match(sub_candidates, module_lookup)
    return (hit, "internal") if hit is not None else (candidate or imp.statement, "external")


def _absolute_fallback_name(imp: ExtractedImport) -> str:
    if imp.module:
        return imp.module.split(".")[0]
    if imp.names:
        return imp.names[0].split(".")[0]
    return "unknown"


def _resolve_absolute_import(imp: ExtractedImport, module_lookup: dict[str, str]) -> tuple[str, str]:
    if imp.module in module_lookup:
        return module_lookup[imp.module], "internal"
    prefix = f"{imp.module}." if imp.module else ""
    candidates = [f"{prefix}{sym}" for sym in imp.names]
    hit = _lookup_first_match(candidates, module_lookup)
    if hit is not None:
        return hit, "internal"
    return _absolute_fallback_name(imp), "external"


def _resolve_import_target(
    source_file: ParsedPythonFile,
    imp: ExtractedImport,
    module_lookup: dict[str, str],
) -> tuple[str, str]:
    if imp.level > 0:
        return _resolve_relative_import(source_file, imp, module_lookup)
    return _resolve_absolute_import(imp, module_lookup)


def _collect_edges_for_file(
    f: ParsedPythonFile,
    module_lookup: dict[str, str],
    seen_pairs: set[tuple[str, str, int]],
    graph: nx.DiGraph,
) -> list[ResolvedEdge]:
    file_edges: list[ResolvedEdge] = []
    for imp in f.imports:
        target, kind = _resolve_import_target(f, imp, module_lookup)
        key = (f.relative_path, target, imp.line_number)
        if target == f.relative_path or key in seen_pairs:
            continue
        seen_pairs.add(key)
        file_edges.append(
            ResolvedEdge(
                source_path=f.relative_path,
                target_path=target,
                target_kind=kind,
                import_statement=imp.statement,
                line_number=imp.line_number,
            )
        )
        if kind == "internal":
            graph.add_edge(f.relative_path, target)
    return file_edges


def _compute_pagerank(graph: nx.DiGraph) -> dict[str, float]:
    if not graph.nodes or not graph.edges:
        return dict.fromkeys(graph.nodes, 0.0)
    try:
        pr = nx.pagerank(graph, alpha=0.85)
    except Exception as exc:
        logger.debug("PageRank fallback to zeros: %s", exc)
        return dict.fromkeys(graph.nodes, 0.0)
    return {k: round(float(v), 5) for k, v in pr.items()}


def _collect_all_edges(files: list[ParsedPythonFile], module_lookup: dict[str, str], graph: nx.DiGraph) -> list[ResolvedEdge]:
    edges: list[ResolvedEdge] = []
    seen_pairs: set[tuple[str, str, int]] = set()
    for f in files:
        edges.extend(_collect_edges_for_file(f, module_lookup, seen_pairs, graph))
    return edges


def _compute_degree_maps(graph: nx.DiGraph, files: list[ParsedPythonFile]) -> tuple[dict[str, int], dict[str, int]]:
    in_deg = {f.relative_path: int(graph.in_degree(f.relative_path)) for f in files}
    out_deg = {f.relative_path: int(graph.out_degree(f.relative_path)) for f in files}
    return in_deg, out_deg


def build_dependency_graph(files: list[ParsedPythonFile]) -> GraphMetricsResult:
    """Build directed dependency graph with NetworkX and compute coupling + cycle metrics."""
    module_lookup = _build_module_lookup(files)
    graph = nx.DiGraph()
    graph.add_nodes_from((f.relative_path, {"node_kind": "internal"}) for f in files)
    edges = _collect_all_edges(files, module_lookup, graph)
    in_deg, out_deg = _compute_degree_maps(graph, files)
    cycles = [sorted(scc) for scc in nx.strongly_connected_components(graph) if len(scc) > 1]
    return GraphMetricsResult(edges=edges, in_degrees=in_deg, out_degrees=out_deg, pagerank=_compute_pagerank(graph), cycles=cycles)
