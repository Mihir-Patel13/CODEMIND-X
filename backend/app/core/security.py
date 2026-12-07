"""Production security guards: optional access key auth, public-mode isolation, and rate limiting."""

from __future__ import annotations

from collections import defaultdict, deque
import os
import secrets
import time
from threading import Lock

from fastapi import Header, HTTPException, Request

from app.core.config import get_settings

_RATE_LOCK = Lock()
_RATE_BUCKETS: dict[tuple[str, str], deque[float]] = defaultdict(deque)


def is_public_deployment() -> bool:
    """Return True when explicitly in public mode or running on Vercel serverless."""
    return get_settings().public_mode or bool(os.getenv("VERCEL"))


def require_access_key(x_codemind_key: str | None = Header(default=None, alias="X-CodeMind-Key")) -> None:
    """Enforce optional workspace access key when CODEMIND_ACCESS_KEY is configured."""
    expected = get_settings().access_key.strip()
    if not expected:
        return
    provided = (x_codemind_key or "").strip()
    if not provided or not secrets.compare_digest(provided, expected):
        raise HTTPException(status_code=401, detail="Invalid or missing X-CodeMind-Key access key.")


def require_local_filesystem_mode() -> None:
    """Block server-local filesystem browsing, scanning, and disk writes in public mode."""
    if is_public_deployment():
        raise HTTPException(
            status_code=403,
            detail="Local server filesystem access is disabled in public deployment mode. Use GitHub URL or ZIP/Folder Upload.",
        )


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
    if forwarded:
        return forwarded
    return request.client.host if request.client else "unknown"


def _prune_and_check_bucket(key: tuple[str, str], now: float, window: int, limit: int) -> None:
    with _RATE_LOCK:
        bucket = _RATE_BUCKETS[key]
        cutoff = now - window
        while bucket and bucket[0] < cutoff:
            bucket.popleft()
        if len(bucket) >= limit:
            raise HTTPException(status_code=429, detail="Rate limit exceeded. Please wait a few minutes before retrying.")
        bucket.append(now)


def enforce_scan_rate_limit(request: Request) -> None:
    settings = get_settings()
    if not is_public_deployment():
        return
    _prune_and_check_bucket(
        ("scan", _client_ip(request)),
        time.monotonic(),
        settings.rate_limit_window_seconds,
        settings.rate_limit_max_scans,
    )


def enforce_ask_rate_limit(request: Request) -> None:
    settings = get_settings()
    if not is_public_deployment():
        return
    _prune_and_check_bucket(
        ("ask", _client_ip(request)),
        time.monotonic(),
        settings.rate_limit_window_seconds,
        settings.rate_limit_max_asks,
    )
