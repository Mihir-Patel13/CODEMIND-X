# CodeMind X — Eight-Week Implementation Roadmap

## 1. Execution Principles

- Every week ends with a **verifiable milestone**: passing automated tests, updated documentation if contracts evolved, and a clean review before moving to the next milestone.
- Parallel subagents are used only after Milestone 1 establishes the database schema, OpenAPI contracts, and test fixtures.

---

## 2. Eight-Week Milestone Plan

### Week 1 — Foundation, Infrastructure & Database Schema (Milestone 1)
- Initialize repository structure (`backend/`, `frontend/`, `ml/`, `infra/`), `pyproject.toml` (`uv`), Next.js scaffold, and `docker-compose.yml` (`postgres` pgvector, `redis`, `backend`, `worker`, `frontend`).
- Implement `core/config.py`, structured logging, RFC 7807 error handling, `/api/v1/health` & `/health/ready`.
- Create SQLAlchemy 2.x models and initial Alembic migration (`repositories`, `ingestion_jobs`, `repo_snapshots`, `files`, `symbols`, `dependency_edges`, `code_chunks`, `static_findings`, `ml_models`, `risk_predictions`, `audit_logs`).
- **Verification**: `alembic upgrade head` passes cleanly; `pytest` health & DB migration tests pass; `npm.cmd run build` & typecheck pass on frontend skeleton.

### Week 2 — Hardened Repository Ingestion & Python AST Extraction
- Implement SSRF-safe HTTPS Git cloner (`core.hooksPath=/dev/null`, symlink escape prevention, size/file caps), incremental commit/diff extractor, and Celery `ingest_repository_task` with SSE job progress.
- Implement `LanguageAdapter` protocol and `PythonAdapter` using `tree-sitter-python` + `ast` import resolution to extract modules, classes, functions, methods, complexity, docstrings, and line spans.
- **Verification**: Unit tests for SSRF/symlink blocking; AST extraction accuracy tests on `tests/fixtures/sample_python_repo`; integration test running full ingestion job against a local fixture repo.

### Week 3 — Dependency Graph Engine & Semgrep Static Analysis
- Implement NetworkX `DiGraph` builder from persisted `dependency_edges` (imports, calls, inheritance, tests).
- Compute centrality metrics (`pagerank`, `in_degree`, `out_degree`, SCC cycles) and $k$-hop blast-radius queries (`POST /impact`).
- Integrate non-executing Semgrep CLI runner (`--json`) mapping findings to `static_findings` (`evidence_kind: "static_finding"`).
- **Verification**: Graph cycle & blast-radius tests; Semgrep rule hit test on deliberate insecure Python fixture; `/graph` and `/impact` API integration tests.

### Week 4 — Hybrid Search (`pgvector` + `tsvector`) & Evidence-Grounded Q&A
- Implement AST-boundary `CodeChunker`, `EmbeddingProvider` (local `BAAI/bge-base-en-v1.5` default + API adapter), and HNSW + GIN `tsvector` Reciprocal Rank Fusion search.
- Implement prompt-injection-hardened Q&A service (`LLMProvider` interface) and deterministic **Citation Verifier** checking file existence and line bounds.
- **Verification**: Hybrid search retrieval tests (exact identifier + semantic query); Citation Verifier unit tests verifying hallucinated paths/lines and prompt-injection payloads are caught/rejected.

### Week 5 — ML Bug-Proneness Pipeline (Real Dataset Mining, Training & Evaluation)
- Build `ml/datasets/mine_szz.py` (PyDriller mining of pinned OSS Python repos + SZZ fix-commit labeling) and `load_bugsinpy.py`.
- Build shared feature extractor (churn, author entropy, code age, LOC, complexity, NetworkX centrality, Semgrep density).
- Train & compare `LogisticRegression`, `RandomForest`, and `HistGradientBoosting` using **time-based and cross-repo splits**; compute calibrated probabilities, SHAP explanations, PR-AUC, ROC-AUC, F1, Precision@K, and Brier score; persist real `eval_report.json`.
- Wire `ml_serving` into ingestion pipeline and `/risk-predictions` + `/ml/models` endpoints.
- **Verification**: Leakage checks in `ml/tests/` (no future commit leakage), deterministic evaluation report generation, API contract tests verifying `ml_risk_prediction` labeling.

### Week 6 — Bug Investigation Workbench & PR Risk Review
- Implement stack trace parser + git blame/recent commit correlator + ranked hypothesis generator with verified citations (`POST /investigations`).
- Implement GitHub PR client + raw diff analyzer combining blast radius, ML risk delta, Semgrep diff findings, test gap detection, and grounded review comments (`POST /pull-requests/analyze`).
- **Verification**: Evaluation on sample BugsInPy cases; PR risk integration tests with mocked GitHub API responses.

### Week 7 — Test Discovery, Recommendation & Isolated Docker Sandbox Execution
- Implement `pytest` AST discovery & test-to-source edge mapping + test recommender ranking.
- Build `sandbox-python.Dockerfile` and `DockerSandboxRunner` (`--network=none`, `--read-only`, `--cap-drop=ALL`, resource caps, fail-closed when Docker unavailable).
- **Verification**: Security containment tests verifying network calls inside sandbox fail, read-only root cannot be modified, timeouts terminate runaway tests, and missing Docker fails closed (`503`).

### Week 8 — Next.js Engineering Analytics Dashboard, E2E Testing & Hardening
- Complete Next.js views: Repo Overview & Ingestion Monitor, Code Explorer (line-anchored highlights), Interactive Dependency Graph, Hybrid Search & Grounded Q&A, ML Risk Hotspots & Model Card, Investigation Workbench, PR Review, and Isolated Test Runner.
- Run full backend `pytest`, ML evaluation suite, Playwright E2E suite, security audit, and documentation sync review.
- **Verification**: All backend, ML, and Playwright E2E tests pass after final edits; `README.md` setup guide verified.

---

## 3. Milestone 1 Breakdown (Immediate Next Implementation Target)

Once approved, Milestone 1 executes in 4 focused sub-steps:
1. **Repo Scaffold & Tooling**: Root `.gitignore`, `.env.example`, `backend/pyproject.toml`, `frontend/package.json`, `infra/docker-compose.yml`.
2. **Backend Core & Migrations**: `FastAPI` app factory, `pydantic-settings`, RFC 7807 exceptions, `/health` & `/health/ready`, SQLAlchemy base + initial Alembic migration for core tables + `pgvector` extension.
3. **Frontend Shell**: Next.js App Router layout, Tailwind setup, typed API client health check page.
4. **Milestone 1 Verification Gate**: Run `pytest` on backend core & migration tests and `npm.cmd run lint` / `tsc --noEmit` / `build` on frontend.
