"""Safe remote repository staging for ZIP archives and browser-uploaded folders."""

from __future__ import annotations

from contextlib import contextmanager
from io import BytesIO
from pathlib import Path, PurePosixPath
import shutil
import stat
import tempfile
import zipfile

from app.core.config import get_settings
from app.schemas.api import UploadedFilePayload
from app.services.scanner import EXCLUDED_DIRS


class UploadValidationError(ValueError):
    """Raised when an uploaded archive or file bundle fails safety checks."""


def _sanitize_relative_posix(raw_path: str) -> PurePosixPath | None:
    normalized = raw_path.replace("\\", "/").strip().lstrip("/")
    if not normalized or ":" in normalized:
        return None
    posix = PurePosixPath(normalized)
    if any(part in ("..", ".", "") for part in posix.parts):
        return None
    if any(part in EXCLUDED_DIRS or part.startswith(".venv") for part in posix.parts):
        return None
    return posix


def _is_zip_symlink(info: zipfile.ZipInfo) -> bool:
    mode = info.external_attr >> 16
    return stat.S_ISLNK(mode)


def _strip_single_top_dir(paths: list[PurePosixPath]) -> bool:
    top_dirs = {p.parts[0] for p in paths if len(p.parts) > 1}
    has_root_files = any(len(p.parts) == 1 for p in paths)
    return len(top_dirs) == 1 and not has_root_files


def _extract_single_zip_member(
    zf: zipfile.ZipFile,
    info: zipfile.ZipInfo,
    target_root: Path,
    strip_top: bool,
) -> None:
    posix = _sanitize_relative_posix(info.filename)
    if posix is None:
        return
    parts = posix.parts[1:] if (strip_top and len(posix.parts) > 1) else posix.parts
    if not parts:
        return
    dest = (target_root / Path(*parts)).resolve()
    try:
        dest.relative_to(target_root.resolve())
    except ValueError as exc:
        raise UploadValidationError("Archive contains unsafe path traversal entry.") from exc
    dest.parent.mkdir(parents=True, exist_ok=True)
    with zf.open(info, "r") as src, dest.open("wb") as out:
        shutil.copyfileobj(src, out, length=65536)


def _validate_zip_entries(zf: zipfile.ZipFile) -> tuple[list[zipfile.ZipInfo], bool]:
    settings = get_settings()
    valid_infos: list[zipfile.ZipInfo] = []
    valid_paths: list[PurePosixPath] = []
    total_uncompressed = 0

    for info in zf.infolist():
        if info.is_dir() or _is_zip_symlink(info):
            continue
        posix = _sanitize_relative_posix(info.filename)
        if posix is None:
            continue
        total_uncompressed += info.file_size
        if total_uncompressed > settings.max_upload_uncompressed_bytes:
            raise UploadValidationError("ZIP uncompressed size exceeds 50 MB safety limit.")
        if len(valid_infos) >= settings.max_files_per_scan:
            raise UploadValidationError("ZIP contains too many files.")
        valid_infos.append(info)
        valid_paths.append(posix)

    if not valid_infos:
        raise UploadValidationError("ZIP archive contained no scannable source files.")
    return valid_infos, _strip_single_top_dir(valid_paths)


@contextmanager
def staged_zip_repository(zip_bytes: bytes):
    """Safely extract an uploaded ZIP archive into an isolated temp directory."""
    settings = get_settings()
    if len(zip_bytes) > settings.max_upload_zip_bytes:
        raise UploadValidationError("Uploaded ZIP exceeds 25 MB limit.")

    tmp_dir = Path(tempfile.mkdtemp(prefix="codemind_zip_"))
    try:
        try:
            zf = zipfile.ZipFile(BytesIO(zip_bytes))
        except zipfile.BadZipFile as exc:
            raise UploadValidationError("Invalid or corrupted ZIP archive.") from exc

        with zf:
            infos, strip_top = _validate_zip_entries(zf)
            for info in infos:
                _extract_single_zip_member(zf, info, tmp_dir, strip_top)
        yield tmp_dir
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


@contextmanager
def staged_uploaded_files(files: list[UploadedFilePayload]):
    """Write validated browser-uploaded files into an isolated temp directory."""
    tmp_dir = Path(tempfile.mkdtemp(prefix="codemind_up_"))
    written = 0
    try:
        resolved_root = tmp_dir.resolve()
        for item in files:
            posix = _sanitize_relative_posix(item.relative_path)
            if posix is None:
                continue
            dest = (resolved_root / Path(*posix.parts)).resolve()
            dest.relative_to(resolved_root)
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_text(item.content, encoding="utf-8")
            written += 1
        if written == 0:
            raise UploadValidationError("No valid source files were provided in upload.")
        yield tmp_dir
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)
