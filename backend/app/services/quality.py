"""Code complexity (Radon) and heuristic quality analysis engine."""

from __future__ import annotations

import ast
from dataclasses import dataclass, field
import logging
import re

from radon.complexity import cc_visit
from radon.metrics import mi_visit
from radon.raw import analyze as radon_raw_analyze

from app.services.scanner import ParsedPythonFile

logger = logging.getLogger(__name__)

SECRET_ASSIGNMENT_RE = re.compile(
    r"""(?i)\b(api_?key|secret_?key|password|passwd|auth_?token|access_?token)\b\s*=\s*['"][^'"]{8,}['"]"""
)

NEST_NODE_TYPES = (ast.If, ast.For, ast.AsyncFor, ast.While, ast.Try, ast.With, ast.AsyncWith)


@dataclass
class QualityFindingItem:
    relative_path: str
    rule_id: str
    category: str  # complexity | maintainability | suspicious_pattern
    severity: str  # info | warning | high
    finding_kind: str  # heuristic_finding | parse_error
    message: str
    recommendation: str
    start_line: int
    end_line: int
    symbol_name: str | None = None


@dataclass
class FileQualityMetrics:
    loc: int = 0
    sloc: int = 0
    comments: int = 0
    blanks: int = 0
    maintainability_index: float = 100.0
    avg_complexity: float = 0.0
    max_complexity: int = 0
    symbol_complexities: dict[tuple[str, int], int] = field(default_factory=dict)
    findings: list[QualityFindingItem] = field(default_factory=list)


def _max_nesting_depth(node: ast.AST, depth: int = 0) -> int:
    best = depth
    for child in ast.iter_child_nodes(node):
        next_depth = depth + 1 if isinstance(child, NEST_NODE_TYPES) else depth
        best = max(best, _max_nesting_depth(child, next_depth))
    return best


@dataclass
class _NodeFindingSpec:
    rule_id: str
    category: str
    severity: str
    message: str
    recommendation: str
    symbol_name: str | None = None


def _make_node_finding(relative_path: str, node: ast.AST, spec: _NodeFindingSpec) -> QualityFindingItem:
    start = getattr(node, "lineno", 1) or 1
    end = getattr(node, "end_lineno", start) or start
    return QualityFindingItem(
        relative_path=relative_path,
        rule_id=spec.rule_id,
        category=spec.category,
        severity=spec.severity,
        finding_kind="heuristic_finding",
        message=spec.message,
        recommendation=spec.recommendation,
        start_line=start,
        end_line=end,
        symbol_name=spec.symbol_name,
    )


def _extract_call_name(node: ast.Call) -> str:
    if isinstance(node.func, ast.Name):
        return node.func.id
    if isinstance(node.func, ast.Attribute):
        parent = node.func.value.id if isinstance(node.func.value, ast.Name) else ""
        return f"{parent}.{node.func.attr}" if parent else node.func.attr
    return ""


def _has_shell_true(node: ast.Call) -> bool:
    return any(
        kw.arg == "shell" and isinstance(kw.value, ast.Constant) and kw.value.value is True
        for kw in node.keywords
    )


class _SuspiciousPatternVisitor(ast.NodeVisitor):
    """Detects heuristic maintainability and suspicious patterns in parsed Python ASTs."""

    def __init__(self, relative_path: str) -> None:
        self.relative_path = relative_path
        self.findings: list[QualityFindingItem] = []

    def _emit(self, node: ast.AST, spec: _NodeFindingSpec) -> None:
        self.findings.append(_make_node_finding(self.relative_path, node, spec))

    def _check_function_length(self, node: ast.FunctionDef | ast.AsyncFunctionDef) -> None:
        end_line = getattr(node, "end_lineno", node.lineno) or node.lineno
        length = max(1, end_line - node.lineno + 1)
        if length >= 100:
            self._emit(
                node,
                _NodeFindingSpec(
                    "PY-LONG-FUNC-HIGH",
                    "maintainability",
                    "high",
                    f"Function '{node.name}' spans {length} lines (>= 100 lines).",
                    "Decompose into smaller single-responsibility helper functions.",
                    node.name,
                ),
            )
        elif length >= 50:
            self._emit(
                node,
                _NodeFindingSpec(
                    "PY-LONG-FUNC",
                    "maintainability",
                    "warning",
                    f"Function '{node.name}' spans {length} lines (>= 50 lines).",
                    "Consider extracting cohesive sub-steps to improve readability and testability.",
                    node.name,
                ),
            )

    def _check_arg_count(self, node: ast.FunctionDef | ast.AsyncFunctionDef) -> None:
        pos_only = len(getattr(node.args, "posonlyargs", []))
        arg_total = len(node.args.args) + pos_only + len(node.args.kwonlyargs)
        if arg_total > 6:
            self._emit(
                node,
                _NodeFindingSpec(
                    "PY-TOO-MANY-ARGS",
                    "maintainability",
                    "warning",
                    f"Function '{node.name}' accepts {arg_total} parameters (> 6).",
                    "Group related parameters into a dataclass or Pydantic model.",
                    node.name,
                ),
            )

    def _check_mutable_defaults(self, node: ast.FunctionDef | ast.AsyncFunctionDef) -> None:
        kw_defaults = [d for d in node.args.kw_defaults if d is not None]
        for dflt in (*node.args.defaults, *kw_defaults):
            if isinstance(dflt, (ast.List, ast.Dict, ast.Set)):
                self._emit(
                    node,
                    _NodeFindingSpec(
                        "PY-MUTABLE-DEFAULT",
                        "suspicious_pattern",
                        "warning",
                        f"Function '{node.name}' uses a mutable default argument ({type(dflt).__name__}).",
                        "Default to None and initialize the mutable container inside the function body.",
                        node.name,
                    ),
                )
                return

    def _check_args_and_defaults(self, node: ast.FunctionDef | ast.AsyncFunctionDef) -> None:
        self._check_arg_count(node)
        self._check_mutable_defaults(node)

    def _check_function(self, node: ast.FunctionDef | ast.AsyncFunctionDef) -> None:
        self._check_function_length(node)
        self._check_args_and_defaults(node)
        nesting = _max_nesting_depth(node)
        if nesting >= 4:
            self._emit(
                node,
                _NodeFindingSpec(
                    "PY-DEEP-NESTING",
                    "maintainability",
                    "warning",
                    f"Function '{node.name}' has nesting depth {nesting} (>= 4 levels).",
                    "Use early returns / guard clauses to flatten control flow.",
                    node.name,
                ),
            )

    def visit_FunctionDef(self, node: ast.FunctionDef) -> None:
        self._check_function(node)
        self.generic_visit(node)

    def visit_AsyncFunctionDef(self, node: ast.AsyncFunctionDef) -> None:
        self._check_function(node)
        self.generic_visit(node)

    def visit_ExceptHandler(self, node: ast.ExceptHandler) -> None:
        if node.type is None:
            self._emit(
                node,
                _NodeFindingSpec(
                    "PY-BARE-EXCEPT",
                    "suspicious_pattern",
                    "warning",
                    "Bare 'except:' catches SystemExit and KeyboardInterrupt as well as application errors.",
                    "Catch explicit exception classes (e.g., 'except ValueError as exc:').",
                ),
            )
        elif len(node.body) == 1 and isinstance(node.body[0], ast.Pass):
            self._emit(
                node,
                _NodeFindingSpec(
                    "PY-SILENT-EXCEPT",
                    "suspicious_pattern",
                    "warning",
                    "Exception handler silently swallows errors with 'pass'.",
                    "Log the failure or re-raise with context unless intentionally ignored.",
                ),
            )
        self.generic_visit(node)

    def visit_Call(self, node: ast.Call) -> None:
        func_name = _extract_call_name(node)
        if func_name in {"eval", "exec"}:
            self._emit(
                node,
                _NodeFindingSpec(
                    "PY-DYNAMIC-EXEC",
                    "suspicious_pattern",
                    "high",
                    f"Call to '{func_name}()' executes dynamic code strings (potential injection risk if input is untrusted).",
                    "Replace with ast.literal_eval() for literals or explicit dispatch tables.",
                ),
            )
        elif func_name in {"pickle.loads", "pickle.load"}:
            self._emit(
                node,
                _NodeFindingSpec(
                    "PY-UNSAFE-PICKLE",
                    "suspicious_pattern",
                    "high",
                    f"Deserializing untrusted data with '{func_name}()' can trigger arbitrary code execution.",
                    "Prefer JSON or signed/validated serialization formats for untrusted payloads.",
                ),
            )
        elif func_name.startswith("subprocess.") and _has_shell_true(node):
            self._emit(
                node,
                _NodeFindingSpec(
                    "PY-SUBPROCESS-SHELL",
                    "suspicious_pattern",
                    "high",
                    f"'{func_name}(..., shell=True)' invokes a system shell (command injection risk if args are dynamic).",
                    "Pass an argument list with shell=False.",
                ),
            )
        self.generic_visit(node)


def _fallback_sloc(content: str) -> tuple[int, int]:
    lines = content.splitlines()
    sloc = sum(1 for ln in lines if ln.strip() and not ln.lstrip().startswith("#"))
    return len(lines), sloc


def _populate_raw_and_mi(content: str, metrics: FileQualityMetrics) -> None:
    try:
        raw = radon_raw_analyze(content)
        metrics.loc, metrics.sloc, metrics.comments, metrics.blanks = raw.loc, raw.sloc, raw.comments, raw.blank
    except Exception:
        metrics.loc, metrics.sloc = _fallback_sloc(content)

    try:
        metrics.maintainability_index = round(float(mi_visit(content, multi=True)), 2)
    except Exception:
        metrics.maintainability_index = 100.0


def _complexity_finding_for_block(relative_path: str, blk, cc_val: int) -> QualityFindingItem | None:
    end_line = int(getattr(blk, "endline", blk.lineno) or blk.lineno)
    if cc_val >= 21:
        return QualityFindingItem(
            relative_path=relative_path,
            rule_id="PY-COMPLEXITY-HIGH",
            category="complexity",
            severity="high",
            finding_kind="heuristic_finding",
            message=f"Symbol '{blk.name}' has very high cyclomatic complexity ({cc_val}, Radon rank D-F).",
            recommendation="Split branching logic into smaller well-named helpers and add unit tests per branch.",
            start_line=int(blk.lineno),
            end_line=end_line,
            symbol_name=blk.name,
        )
    if cc_val >= 11:
        return QualityFindingItem(
            relative_path=relative_path,
            rule_id="PY-COMPLEXITY-WARN",
            category="complexity",
            severity="warning",
            finding_kind="heuristic_finding",
            message=f"Symbol '{blk.name}' has elevated cyclomatic complexity ({cc_val} >= 11).",
            recommendation="Consider simplifying nested conditionals or extracting helper functions.",
            start_line=int(blk.lineno),
            end_line=end_line,
            symbol_name=blk.name,
        )
    return None


def _populate_complexity_metrics(relative_path: str, content: str, metrics: FileQualityMetrics) -> None:
    try:
        blocks = cc_visit(content)
    except Exception as exc:
        logger.debug("Radon cc_visit skipped for %s: %s", relative_path, exc)
        return

    block_ccs: list[int] = []
    for blk in blocks:
        cc_val = int(blk.complexity)
        block_ccs.append(cc_val)
        metrics.symbol_complexities[(blk.name, int(blk.lineno))] = cc_val
        finding = _complexity_finding_for_block(relative_path, blk, cc_val)
        if finding is not None:
            metrics.findings.append(finding)

    if block_ccs:
        metrics.avg_complexity = round(sum(block_ccs) / len(block_ccs), 2)
        metrics.max_complexity = max(block_ccs)


def _scan_hardcoded_secrets(relative_path: str, content: str) -> list[QualityFindingItem]:
    found: list[QualityFindingItem] = []
    for idx, line in enumerate(content.splitlines(), start=1):
        if line.strip().startswith("#"):
            continue
        if SECRET_ASSIGNMENT_RE.search(line):
            found.append(
                QualityFindingItem(
                    relative_path=relative_path,
                    rule_id="PY-HARDCODED-SECRET",
                    category="suspicious_pattern",
                    severity="high",
                    finding_kind="heuristic_finding",
                    message="Potential hardcoded credential/secret literal assignment detected (value redacted).",
                    recommendation="Load credentials from environment variables or a secret manager.",
                    start_line=idx,
                    end_line=idx,
                )
            )
    return found


def analyze_file_quality(parsed: ParsedPythonFile) -> FileQualityMetrics:
    """Compute Radon complexity/maintainability metrics and AST quality findings for one Python file."""
    metrics = FileQualityMetrics()
    if parsed.parse_error:
        metrics.findings.append(
            QualityFindingItem(
                relative_path=parsed.relative_path,
                rule_id="PY-PARSE-ERROR",
                category="suspicious_pattern",
                severity="high",
                finding_kind="parse_error",
                message=parsed.parse_error,
                recommendation="Inspect syntax or file encoding; file could not be parsed cleanly.",
                start_line=1,
                end_line=1,
            )
        )
        return metrics

    if not parsed.content.strip():
        return metrics

    _populate_raw_and_mi(parsed.content, metrics)
    _populate_complexity_metrics(parsed.relative_path, parsed.content, metrics)
    if parsed.tree is not None:
        visitor = _SuspiciousPatternVisitor(parsed.relative_path)
        visitor.visit(parsed.tree)
        metrics.findings.extend(visitor.findings)
    metrics.findings.extend(_scan_hardcoded_secrets(parsed.relative_path, parsed.content))
    return metrics
