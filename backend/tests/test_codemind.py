"""Comprehensive pytest suite covering scanner, GitHub URL validation, quality, graph, risk, citation verifier, and multi-intent AI Analyst."""

from __future__ import annotations

from pathlib import Path
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.db.database import Base, get_db
from app.main import create_app
from app.services.analyst import verify_citations
from app.services.github_cloner import GitHubCloneError, validate_github_url
from app.services.scanner import scan_local_repository


def _create_sample_repo(base: Path) -> Path:
    repo = base / "sample_repo"
    (repo / "pkg").mkdir(parents=True)
    (repo / ".venv" / "lib").mkdir(parents=True)
    (repo / ".venv" / "lib" / "ignored.py").write_text("def should_not_scan(): pass\n", encoding="utf-8")
    (repo / "__pycache__").mkdir()
    (repo / "__pycache__" / "cached.py").write_text("x = 1\n", encoding="utf-8")

    (repo / "pkg" / "__init__.py").write_text('"""Sample package."""\n', encoding="utf-8")
    (repo / "pkg" / "alpha.py").write_text(
        "from .beta import helper_b\n\ndef compute(x):\n    if x > 0:\n        for i in range(x):\n            if i % 2 == 0:\n                if i > 10:\n                    return helper_b(i)\n    return 0\n",
        encoding="utf-8",
    )
    (repo / "pkg" / "beta.py").write_text(
        "from .alpha import compute\n\ndef helper_b(v, cache=[]):\n    try:\n        return v + 1\n    except:\n        pass\n",
        encoding="utf-8",
    )
    (repo / "broken.py").write_text("def broken(:\n    pass\n", encoding="utf-8")
    (repo / "README.md").write_text("# Sample Repo\n", encoding="utf-8")
    return repo


def _make_test_client() -> TestClient:
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    app = create_app()

    def override_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_db
    return TestClient(app)


def _scan_sample_repo(client: TestClient, tmp_path: Path) -> str:
    repo = _create_sample_repo(tmp_path)
    return client.post("/api/scans", json={"directory_path": str(repo)}).json()["id"]


def test_scanner_includes_valid_files(tmp_path: Path) -> None:
    repo = _create_sample_repo(tmp_path)
    res = scan_local_repository(str(repo))
    paths = {f.relative_path for f in res.python_files}
    assert {"pkg/alpha.py", "pkg/beta.py", "broken.py"}.issubset(paths)
    assert ".venv/lib/ignored.py" not in paths
    assert "__pycache__/cached.py" not in paths


def test_scanner_records_syntax_errors(tmp_path: Path) -> None:
    repo = _create_sample_repo(tmp_path)
    res = scan_local_repository(str(repo))
    broken = next(f for f in res.python_files if f.relative_path == "broken.py")
    assert broken.parse_error is not None
    assert "SyntaxError" in broken.parse_error


def test_github_url_validation_blocks_ssrf_and_invalid_schemes() -> None:
    for bad_url in (
        "file:///etc/passwd",
        "http://github.com/pallets/click",
        "https://127.0.0.1/owner/repo",
        "https://user:pass@github.com/owner/repo",
    ):
        with pytest.raises(GitHubCloneError):
            validate_github_url(bad_url)

    clean, name = validate_github_url("pallets/click")
    assert clean == "https://github.com/pallets/click.git"
    assert name == "pallets/click"


def _matches_beta_finding(fnd: dict, rule_id: str) -> bool:
    return fnd["relative_path"] == "pkg/beta.py" and fnd["rule_id"] == rule_id


def _find_beta_file_and_finding(client: TestClient, scan_id: str, rule_id: str) -> tuple[str, str]:
    files = client.get(f"/api/scans/{scan_id}/files").json()
    findings = client.get(f"/api/scans/{scan_id}/findings").json()
    beta_file = next(f for f in files if f["relative_path"] == "pkg/beta.py")
    target_fnd = next(f for f in findings if _matches_beta_finding(f, rule_id))
    return beta_file["id"], target_fnd["id"]


def test_health_endpoint() -> None:
    client = _make_test_client()
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["database_connected"] is True


def test_browse_dirs_endpoint() -> None:
    client = _make_test_client()
    browse = client.get("/api/browse-dirs")
    assert browse.status_code == 200
    assert browse.json()["drives"]
    assert browse.json()["quick_locations"]


def test_github_scan_rejects_local_file_scheme() -> None:
    client = _make_test_client()
    assert client.post("/api/scans/github", json={"repo_url": "file:///C:/Windows"}).status_code == 400


def test_scan_overview_and_cycles(tmp_path: Path) -> None:
    repo = _create_sample_repo(tmp_path)
    client = _make_test_client()
    resp = client.post("/api/scans", json={"directory_path": str(repo)})
    assert resp.status_code == 201
    overview = resp.json()
    assert overview["python_files_count"] == 4
    assert overview["parse_error_count"] == 1
    assert sorted(overview["circular_dependencies"][0]) == ["pkg/alpha.py", "pkg/beta.py"]


def test_scan_risk_labels_findings_and_graph(tmp_path: Path) -> None:
    client = _make_test_client()
    scan_id = _scan_sample_repo(client, tmp_path)
    files = client.get(f"/api/scans/{scan_id}/files").json()
    assert all(f["score_kind"] == "heuristic_risk_score" for f in files)
    rule_ids = {f["rule_id"] for f in client.get(f"/api/scans/{scan_id}/findings").json()}
    assert {"PY-MUTABLE-DEFAULT", "PY-BARE-EXCEPT", "PY-PARSE-ERROR"}.issubset(rule_ids)
    assert any(e["is_cycle_edge"] for e in client.get(f"/api/scans/{scan_id}/graph").json()["edges"])


def test_multi_intent_analyst_impact_and_security(tmp_path: Path) -> None:
    client = _make_test_client()
    scan_id = _scan_sample_repo(client, tmp_path)
    qa_impact = client.post(
        f"/api/scans/{scan_id}/ask",
        json={"question": "What is the blast radius if I modify pkg/beta.py?", "prefer_offline": True},
    ).json()
    assert qa_impact["intent_detected"] == "impact"
    assert "pkg/alpha.py" in qa_impact["answer"]
    assert qa_impact["follow_ups"]


def test_multi_intent_analyst_security_audit(tmp_path: Path) -> None:
    client = _make_test_client()
    scan_id = _scan_sample_repo(client, tmp_path)
    qa_sec = client.post(
        f"/api/scans/{scan_id}/ask",
        json={"question": "Run a security and bare except audit", "prefer_offline": True},
    ).json()
    assert qa_sec["intent_detected"] == "security_audit"
    assert "PY-BARE-EXCEPT" in qa_sec["answer"]


def test_heuristic_fixer_mutable_default(tmp_path: Path) -> None:
    client = _make_test_client()
    scan_id = _scan_sample_repo(client, tmp_path)
    file_id, fnd_id = _find_beta_file_and_finding(client, scan_id, "PY-MUTABLE-DEFAULT")
    fix_data = client.post(f"/api/scans/{scan_id}/files/{file_id}/fix", json={"finding_id": fnd_id}).json()
    assert fix_data["fix_mode"] == "deterministic_ast"
    assert "cache=None" in fix_data["fixed_snippet"]
    assert "if cache is None:" in fix_data["fixed_full_content"]


def test_heuristic_fixer_bare_except(tmp_path: Path) -> None:
    client = _make_test_client()
    scan_id = _scan_sample_repo(client, tmp_path)
    file_id, fnd_id = _find_beta_file_and_finding(client, scan_id, "PY-BARE-EXCEPT")
    bare_fix = client.post(f"/api/scans/{scan_id}/files/{file_id}/fix", json={"finding_id": fnd_id}).json()
    assert "except Exception as exc:" in bare_fix["fixed_snippet"]


def test_citation_verifier_strips_hallucinated_paths_and_out_of_bounds_lines() -> None:
    from app.db.models import ScannedFile

    dummy_file = ScannedFile(
        id="f1",
        scan_id="s1",
        relative_path="app/main.py",
        module_name="app.main",
        content="line1\nline2\nline3\n",
    )
    verified, stripped = verify_citations(
        [
            {"file_path": "app/main.py", "start_line": 1, "end_line": 2},
            {"file_path": "nonexistent/ghost.py", "start_line": 1, "end_line": 5},
            {"file_path": "app/main.py", "start_line": 99, "end_line": 100},
        ],
        {"app/main.py": dummy_file},
    )
    assert len(verified) == 1
    assert verified[0].file_path == "app/main.py"
    assert stripped == 2


def test_public_mode_blocks_local_filesystem_and_enforces_access_key(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.core.config import get_settings

    monkeypatch.setenv("CODEMIND_PUBLIC_MODE", "true")
    monkeypatch.setenv("CODEMIND_ACCESS_KEY", "secret-demo-key")
    get_settings.cache_clear()
    try:
        client = _make_test_client()
        health = client.get("/api/health").json()
        assert health["public_mode"] is True
        assert health["auth_required"] is True

        assert client.get("/api/scans").status_code == 401
        headers = {"X-CodeMind-Key": "secret-demo-key"}
        assert client.get("/api/scans", headers=headers).status_code == 200
        assert client.get("/api/browse-dirs", headers=headers).status_code == 403
        assert client.post("/api/scans", json={"directory_path": "."}, headers=headers).status_code == 403
    finally:
        monkeypatch.delenv("CODEMIND_PUBLIC_MODE", raising=False)
        monkeypatch.delenv("CODEMIND_ACCESS_KEY", raising=False)
        get_settings.cache_clear()


def test_zip_upload_scan_and_zip_slip_rejection() -> None:
    from io import BytesIO
    import zipfile

    client = _make_test_client()
    good_buf = BytesIO()
    with zipfile.ZipFile(good_buf, "w") as zf:
        zf.writestr("proj/app.py", "def hello(x):\n    return x + 1\n")
    good_res = client.post(
        "/api/scans/upload-zip",
        files={"file": ("proj.zip", good_buf.getvalue(), "application/zip")},
    )
    assert good_res.status_code == 201
    assert good_res.json()["source_type"] == "upload"
    assert good_res.json()["python_files_count"] == 1

    evil_buf = BytesIO()
    with zipfile.ZipFile(evil_buf, "w") as zf:
        zf.writestr("../../evil.py", "print('escape')\n")
    evil_res = client.post(
        "/api/scans/upload-zip",
        files={"file": ("evil.zip", evil_buf.getvalue(), "application/zip")},
    )
    assert evil_res.status_code == 400


def test_folder_upload_scan() -> None:
    client = _make_test_client()
    resp = client.post(
        "/api/scans/upload-files",
        json={
            "repo_name": "browser-folder",
            "files": [
                {"relative_path": "main.py", "content": "def greet():\n    return 'hi'\n"},
            ],
        },
    )
    assert resp.status_code == 201
    assert resp.json()["repo_name"] == "browser-folder"
    assert resp.json()["source_type"] == "upload"

