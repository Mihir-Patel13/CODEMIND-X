"""Safe local repository scanner and Python AST symbol/import extractor."""

from __future__ import annotations

import ast
from collections import Counter
from dataclasses import dataclass, field
import os
from pathlib import Path
from typing import Iterable

from app.core.config import get_settings

EXCLUDED_DIRS: frozenset[str] = frozenset(
    {
        ".git",
        ".hg",
        ".svn",
        "node_modules",
        ".venv",
        "venv",
        "env",
        ".env",
        "__pycache__",
        ".pytest_cache",
        ".mypy_cache",
        ".ruff_cache",
        ".tox",
        ".nox",
        "dist",
        "build",
        ".next",
        ".turbo",
        "site-packages",
        ".eggs",
        "htmlcov",
        ".coverage",
    }
)

EXTENSION_LANGUAGE_MAP: dict[str, str] = {
    ".py": "Python",
    ".pyi": "Python Stub",
    ".ts": "TypeScript",
    ".tsx": "TypeScript (React)",
    ".js": "JavaScript",
    ".jsx": "JavaScript (React)",
    ".md": "Markdown",
    ".json": "JSON",
    ".yml": "YAML",
    ".yaml": "YAML",
    ".toml": "TOML",
    ".sql": "SQL",
    ".sh": "Shell",
    ".ps1": "PowerShell",
    ".css": "CSS",
    ".html": "HTML",
}


@dataclass
class ExtractedImport:
    module: str
    names: list[str]
    level: int
    line_number: int
    statement: str


@dataclass
class ExtractedSymbol:
    name: str
    qualified_name: str
    symbol_type: str  # class | function | method
    start_line: int
    end_line: int
    line_count: int
    arg_count: int
    signature: str
    docstring: str | None
    is_async: bool


@dataclass
class ParsedPythonFile:
    relative_path: str
    module_name: str
    content: str
    imports: list[ExtractedImport] = field(default_factory=list)
    symbols: list[ExtractedSymbol] = field(default_factory=list)
    parse_error: str | None = None
    tree: ast.Module | None = None


@dataclass
class RepoScanResult:
    repo_name: str
    root_path: Path
    total_files_seen: int
    language_counts: Counter[tuple[str, str]]
    python_files: list[ParsedPythonFile]


def _is_within_root(candidate: Path, root: Path) -> bool:
    try:
        candidate.resolve().relative_to(root.resolve())
        return True
    except ValueError:
        return False


def _path_to_module_name(relative_posix: str) -> str:
    without_ext = relative_posix.removesuffix(".py")
    parts = [p for p in without_ext.split("/") if p]
    if parts[-1:] == ["__init__"]:
        parts = parts[:-1]
    return ".".join(parts) or "__root__"


def _collect_kw_parts(args: ast.arguments, parts: list[str]) -> int:
    kw_args = [a.arg for a in args.kwonlyargs]
    if args.vararg:
        parts.append(f"*{args.vararg.arg}")
    elif kw_args:
        parts.append("*")
    parts.extend(kw_args)
    if args.kwarg:
        parts.append(f"**{args.kwarg.arg}")
    return len(kw_args) + int(bool(args.vararg)) + int(bool(args.kwarg))


def _format_signature(node: ast.FunctionDef | ast.AsyncFunctionDef) -> tuple[str, int]:
    args = node.args
    pos_only = [a.arg for a in getattr(args, "posonlyargs", [])]
    std_args = [a.arg for a in args.args]
    parts = [*pos_only, *std_args]
    total = len(parts) + _collect_kw_parts(args, parts)
    prefix = "async def" if isinstance(node, ast.AsyncFunctionDef) else "def"
    return f"{prefix} {node.name}({', '.join(parts)})", total


class _SymbolImportVisitor(ast.NodeVisitor):
    """AST visitor extracting classes, functions, methods, and imports without code execution."""

    def __init__(self, module_name: str) -> None:
        self.module_name = module_name
        self.scope_stack: list[str] = [module_name] if module_name else []
        self.class_depth = 0
        self.symbols: list[ExtractedSymbol] = []
        self.imports: list[ExtractedImport] = []

    def _qualify(self, name: str) -> str:
        if not self.scope_stack:
            return name
        return ".".join([*self.scope_stack, name])

    def visit_Import(self, node: ast.Import) -> None:
        for alias in node.names:
            stmt = f"import {alias.name}" + (f" as {alias.asname}" if alias.asname else "")
            self.imports.append(
                ExtractedImport(
                    module=alias.name,
                    names=[alias.name],
                    level=0,
                    line_number=node.lineno,
                    statement=stmt,
                )
            )
        self.generic_visit(node)

    def visit_ImportFrom(self, node: ast.ImportFrom) -> None:
        mod = node.module or ""
        names = [a.name for a in node.names]
        dots = "." * node.level
        stmt = f"from {dots}{mod} import {', '.join(names)}"
        self.imports.append(
            ExtractedImport(
                module=mod,
                names=names,
                level=node.level,
                line_number=node.lineno,
                statement=stmt,
            )
        )
        self.generic_visit(node)

    def visit_ClassDef(self, node: ast.ClassDef) -> None:
        end_line = getattr(node, "end_lineno", node.lineno) or node.lineno
        bases = [ast.unparse(b) for b in node.bases] if hasattr(ast, "unparse") else []
        sig = f"class {node.name}({', '.join(bases)})" if bases else f"class {node.name}"
        self.symbols.append(
            ExtractedSymbol(
                name=node.name,
                qualified_name=self._qualify(node.name),
                symbol_type="class",
                start_line=node.lineno,
                end_line=end_line,
                line_count=max(1, end_line - node.lineno + 1),
                arg_count=0,
                signature=sig,
                docstring=ast.get_docstring(node),
                is_async=False,
            )
        )
        self.scope_stack.append(node.name)
        self.class_depth += 1
        self.generic_visit(node)
        self.class_depth -= 1
        self.scope_stack.pop()

    def _visit_func(self, node: ast.FunctionDef | ast.AsyncFunctionDef) -> None:
        end_line = getattr(node, "end_lineno", node.lineno) or node.lineno
        sig, arg_count = _format_signature(node)
        sym_type = "method" if self.class_depth > 0 else "function"
        self.symbols.append(
            ExtractedSymbol(
                name=node.name,
                qualified_name=self._qualify(node.name),
                symbol_type=sym_type,
                start_line=node.lineno,
                end_line=end_line,
                line_count=max(1, end_line - node.lineno + 1),
                arg_count=arg_count,
                signature=sig,
                docstring=ast.get_docstring(node),
                is_async=isinstance(node, ast.AsyncFunctionDef),
            )
        )
        self.scope_stack.append(node.name)
        self.generic_visit(node)
        self.scope_stack.pop()

    def visit_FunctionDef(self, node: ast.FunctionDef) -> None:
        self._visit_func(node)

    def visit_AsyncFunctionDef(self, node: ast.AsyncFunctionDef) -> None:
        self._visit_func(node)


def parse_python_source(relative_path: str, content: str) -> ParsedPythonFile:
    """Parse Python source string into symbols and imports, handling syntax errors gracefully."""
    module_name = _path_to_module_name(relative_path)
    try:
        tree = ast.parse(content, filename=relative_path)
    except SyntaxError as exc:
        err_msg = f"SyntaxError at line {exc.lineno or 1}: {exc.msg}"
        return ParsedPythonFile(
            relative_path=relative_path,
            module_name=module_name,
            content=content,
            parse_error=err_msg,
        )
    except ValueError as exc:
        return ParsedPythonFile(
            relative_path=relative_path,
            module_name=module_name,
            content=content,
            parse_error=f"AST ValueError: {exc}",
        )

    visitor = _SymbolImportVisitor(module_name)
    visitor.visit(tree)
    return ParsedPythonFile(
        relative_path=relative_path,
        module_name=module_name,
        content=content,
        imports=visitor.imports,
        symbols=visitor.symbols,
        tree=tree,
    )


def _is_allowed_dir(dirpath: str, dirname: str) -> bool:
    if dirname in EXCLUDED_DIRS or dirname.startswith(".venv"):
        return False
    return not (Path(dirpath) / dirname).is_symlink()


def _is_safe_file(candidate: Path, resolved_root: Path) -> bool:
    return (not candidate.is_symlink()) and _is_within_root(candidate, resolved_root)


def _iter_safe_dir_files(dirpath: str, filenames: list[str], resolved_root: Path) -> Iterable[Path]:
    for fname in sorted(filenames):
        candidate = Path(dirpath) / fname
        if _is_safe_file(candidate, resolved_root):
            yield candidate


def _walk_allowed_candidates(root: Path) -> Iterable[Path]:
    resolved_root = root.resolve()
    for dirpath, dirnames, filenames in os.walk(resolved_root, followlinks=False):
        dirnames[:] = sorted(d for d in dirnames if _is_allowed_dir(dirpath, d))
        yield from _iter_safe_dir_files(dirpath, filenames, resolved_root)


def _iter_safe_files(root: Path, max_files: int) -> Iterable[Path]:
    """Walk directory tree safely while pruning excluded folders and symlink escapes."""
    for seen, candidate in enumerate(_walk_allowed_candidates(root)):
        if seen >= max_files:
            return
        yield candidate


def _read_and_parse_python(file_path: Path, root: Path, max_bytes: int) -> ParsedPythonFile:
    """Safely read and AST-parse a single Python file without executing code."""
    rel_posix = file_path.relative_to(root).as_posix()
    mod_name = _path_to_module_name(rel_posix)
    try:
        size = file_path.stat().st_size
        if size > max_bytes:
            return ParsedPythonFile(
                relative_path=rel_posix,
                module_name=mod_name,
                content="",
                parse_error=f"Skipped oversized file ({size} bytes > {max_bytes})",
            )
        content = file_path.read_bytes().decode("utf-8", errors="replace")
    except OSError as exc:
        return ParsedPythonFile(
            relative_path=rel_posix,
            module_name=mod_name,
            content="",
            parse_error=f"File read error: {exc}",
        )
    return parse_python_source(rel_posix, content)


def _record_file_stats(
    file_path: Path,
    root: Path,
    max_bytes: int,
    language_counts: Counter[tuple[str, str]],
    python_files: list[ParsedPythonFile],
) -> None:
    ext = file_path.suffix.lower() or "(no ext)"
    lang = EXTENSION_LANGUAGE_MAP.get(ext, "Other")
    language_counts[(lang, ext)] += 1
    if ext == ".py":
        python_files.append(_read_and_parse_python(file_path, root, max_bytes))


def scan_local_repository(directory_path: str) -> RepoScanResult:
    """Scan a local directory, compute file/language stats, and parse Python files via AST."""
    settings = get_settings()
    root = Path(directory_path).expanduser().resolve()
    if not root.exists() or not root.is_dir():
        raise FileNotFoundError(f"Directory does not exist: {directory_path}")

    language_counts: Counter[tuple[str, str]] = Counter()
    python_files: list[ParsedPythonFile] = []
    total_files_seen = 0
    for file_path in _iter_safe_files(root, settings.max_files_per_scan):
        total_files_seen += 1
        _record_file_stats(file_path, root, settings.max_file_bytes, language_counts, python_files)

    return RepoScanResult(
        repo_name=root.name or str(root),
        root_path=root,
        total_files_seen=total_files_seen,
        language_counts=language_counts,
        python_files=python_files,
    )
