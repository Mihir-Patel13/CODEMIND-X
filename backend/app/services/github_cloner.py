"""SSRF-hardened GitHub repository shallow cloner for CodeMind X."""

from __future__ import annotations

from contextlib import contextmanager
from dataclasses import dataclass
from io import BytesIO
import ipaddress
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import tempfile
from urllib.parse import urlparse
import zipfile

import httpx

from app.core.config import get_settings
from app.services.upload_scanner import UploadValidationError, staged_zip_repository


ALLOWED_GITHUB_HOSTS: frozenset[str] = frozenset({"github.com", "www.github.com"})
ALLOWED_ARCHIVE_HOSTS: frozenset[str] = frozenset({"github.com", "codeload.github.com", "api.github.com"})
REPO_SLUG_RE = re.compile(r"^/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(?:\.git)?/?$")
BRANCH_RE = re.compile(r"^[A-Za-z0-9._/\-]{1,128}$")


class GitHubCloneError(ValueError):
    """Raised when a GitHub URL fails validation or cloning fails."""


@dataclass
class ClonedRepoInfo:
    repo_name: str
    normalized_url: str
    branch: str
    commit_sha: str
    local_path: Path


def _is_restricted_ip(ip_str: str) -> bool:
    ip_obj = ipaddress.ip_address(ip_str)
    flags = (ip_obj.is_private, ip_obj.is_loopback, ip_obj.is_link_local, ip_obj.is_multicast, ip_obj.is_reserved)
    return any(flags)


def _verify_public_dns(host: str) -> None:
    try:
        addr_infos = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise GitHubCloneError(f"DNS resolution failed for {host}: {exc}") from exc

    if any(_is_restricted_ip(info[4][0]) for info in addr_infos):
        raise GitHubCloneError("Target host resolved to a restricted/private IP address.")


def _normalize_candidate_url(raw_url: str) -> str:
    candidate = raw_url.strip()
    if re.match(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$", candidate):
        return f"https://github.com/{candidate}"
    return candidate


def _extract_owner_repo(path: str) -> tuple[str, str]:
    match = REPO_SLUG_RE.match(path)
    if not match:
        raise GitHubCloneError("Invalid GitHub repository URL. Expected https://github.com/owner/repo.")
    owner, repo = match.group(1), match.group(2)
    if ".." in owner or ".." in repo:
        raise GitHubCloneError("Invalid repository owner or name.")
    return owner, repo


def _ensure_no_url_creds(parsed) -> None:
    if parsed.username or parsed.password:
        raise GitHubCloneError("Embedded credentials in repository URLs are not permitted.")


def _check_https_host(parsed) -> str:
    if parsed.scheme != "https":
        raise GitHubCloneError("Only https:// GitHub repository URLs are permitted.")
    _ensure_no_url_creds(parsed)
    host = (parsed.hostname or "").lower()
    if host in ALLOWED_GITHUB_HOSTS:
        return host
    raise GitHubCloneError("Only github.com HTTPS repository URLs are supported.")


def validate_github_url(raw_url: str) -> tuple[str, str]:
    """Validate an HTTPS GitHub repository URL and block SSRF/local/non-HTTPS schemes."""
    parsed = urlparse(_normalize_candidate_url(raw_url))
    host = _check_https_host(parsed)
    owner, repo = _extract_owner_repo(parsed.path)
    _verify_public_dns(host)
    return f"https://github.com/{owner}/{repo}.git", f"{owner}/{repo}"


def _onerror_readonly(func, path, _exc_info) -> None:
    os.chmod(path, 0o700)
    func(path)


def _read_git_ref(target_dir: Path, args: list[str], default: str = "") -> str:
    proc = subprocess.run(
        ["git", "-C", str(target_dir), *args],
        capture_output=True,
        text=True,
        timeout=10,
        check=False,
    )
    return proc.stdout.strip() if proc.returncode == 0 else default


def _build_clone_cmd(clean_url: str, target_dir: Path, clean_branch: str | None) -> list[str]:
    cmd = [
        "git",
        "clone",
        "--depth",
        "1",
        "--single-branch",
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "core.symlinks=false",
    ]
    if clean_branch:
        cmd.extend(["--branch", clean_branch])
    cmd.extend([clean_url, str(target_dir)])
    return cmd


def _validate_branch_arg(branch: str | None) -> str | None:
    clean = branch.strip() if branch else None
    if clean and (not BRANCH_RE.match(clean) or clean.startswith("-")):
        raise GitHubCloneError("Invalid branch name format.")
    return clean


def _execute_git_clone(clean_url: str, target_dir: Path, clean_branch: str | None) -> None:
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0"}
    proc = subprocess.run(
        _build_clone_cmd(clean_url, target_dir, clean_branch),
        capture_output=True,
        text=True,
        timeout=90,
        env=env,
        check=False,
    )
    if proc.returncode != 0:
        err = (proc.stderr or proc.stdout or "git clone failed").strip()
        raise GitHubCloneError(f"GitHub clone failed: {err[:300]}")


def _fetch_github_zip_bytes(repo_name: str, clean_branch: str | None) -> bytes:
    """Download a public GitHub repo ZIP safely without executing git CLI."""
    max_bytes = get_settings().max_upload_zip_bytes
    _verify_public_dns("codeload.github.com")
    ref_path = f"refs/heads/{clean_branch}" if clean_branch else "HEAD"
    url = f"https://codeload.github.com/{repo_name}/zip/{ref_path}"

    try:
        with httpx.Client(timeout=60.0, follow_redirects=False) as client:
            resp = client.get(url, headers={"User-Agent": "CodeMindX/0.2"})
            if resp.status_code in {301, 302, 307, 308}:
                loc = resp.headers.get("location", "")
                parsed = urlparse(loc)
                host = (parsed.hostname or "").lower()
                if parsed.scheme != "https" or host not in ALLOWED_ARCHIVE_HOSTS:
                    raise GitHubCloneError("Blocked unexpected redirect while downloading GitHub archive.")
                _verify_public_dns(host)
                resp = client.get(loc, headers={"User-Agent": "CodeMindX/0.2"})
    except httpx.HTTPError as exc:
        raise GitHubCloneError(f"GitHub archive download failed: {exc}") from exc

    if resp.status_code != 200:
        raise GitHubCloneError(f"GitHub archive download returned HTTP {resp.status_code}.")
    if len(resp.content) > max_bytes:
        raise GitHubCloneError("GitHub repository archive exceeds 25 MB safety limit.")
    return resp.content


def _extract_zip_commit_sha(zip_bytes: bytes) -> str:
    try:
        with zipfile.ZipFile(BytesIO(zip_bytes), "r") as zf:
            comment = zf.comment.decode("utf-8", errors="ignore").strip()
            if re.fullmatch(r"[0-9a-fA-F]{40}", comment):
                return comment
    except zipfile.BadZipFile:
        return ""
    return ""


@contextmanager
def _cloned_via_zip_fallback(clean_url: str, repo_name: str, clean_branch: str | None):
    zip_bytes = _fetch_github_zip_bytes(repo_name, clean_branch)
    commit_sha = _extract_zip_commit_sha(zip_bytes)
    try:
        with staged_zip_repository(zip_bytes) as target_dir:
            yield ClonedRepoInfo(
                repo_name=repo_name,
                normalized_url=clean_url[:-4],
                branch=clean_branch or "HEAD",
                commit_sha=commit_sha,
                local_path=target_dir,
            )
    except UploadValidationError as exc:
        raise GitHubCloneError(f"GitHub archive validation failed: {exc}") from exc


@contextmanager
def cloned_github_repository(raw_url: str, branch: str | None = None):
    """Shallow-clone a public GitHub repo safely, falling back to HTTPS ZIP when git is absent."""
    clean_url, repo_name = validate_github_url(raw_url)
    clean_branch = _validate_branch_arg(branch)
    if shutil.which("git") is None:
        with _cloned_via_zip_fallback(clean_url, repo_name, clean_branch) as info:
            yield info
        return

    tmp_dir = Path(tempfile.mkdtemp(prefix="codemind_gh_"))
    target_dir = tmp_dir / "repo"

    try:
        _execute_git_clone(clean_url, target_dir, clean_branch)
        yield ClonedRepoInfo(
            repo_name=repo_name,
            normalized_url=clean_url[:-4],
            branch=_read_git_ref(target_dir, ["rev-parse", "--abbrev-ref", "HEAD"], default=(clean_branch or "HEAD")),
            commit_sha=_read_git_ref(target_dir, ["rev-parse", "HEAD"]),
            local_path=target_dir,
        )
    except subprocess.TimeoutExpired as exc:
        raise GitHubCloneError("GitHub clone timed out after 90 seconds.") from exc
    finally:
        shutil.rmtree(tmp_dir, onerror=_onerror_readonly)
