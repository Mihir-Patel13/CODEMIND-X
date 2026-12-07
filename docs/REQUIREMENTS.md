# CodeMind X — System Requirements & Acceptance Criteria

## 1. Language & Platform Scope

- **Initial Repository Support**: Python (`>=3.8` syntax coverage via `tree-sitter-python`, `pytest` test discovery/execution, Semgrep Python rulesets).
- **Multi-Language Extensibility**: All language-specific logic (grammar loading, symbol extraction, import resolution, test discovery) must implement a shared `LanguageAdapter` protocol so future languages (e.g., TypeScript, Go) require adding an adapter module without altering database core tables or graph/search pipelines.

---

## 2. Functional Requirements

### FR-1: Repository Ingestion & Indexing
- Register a repository via HTTPS Git URL (public or private with encrypted GitHub PAT) and branch specification.
- Execute ingestion asynchronously via Celery workers with live job stage tracking (`queued`, `cloning`, `parsing`, `graphing`, `embedding`, `analyzing`, `completed`, `failed`).
- Support incremental re-indexing based on changed files between last indexed commit SHA and target commit SHA.

### FR-2: AST-Based Code & Symbol Extraction
- Parse Python source files into ASTs without executing code.
- Extract symbols (`module`, `class`, `function`, `method`, `constant`) with qualified names, signatures, docstrings, decorators, cyclomatic/cognitive complexity proxies, LOC, and exact `start_line`/`end_line` spans.
- Capture unresolved vs. resolved import statements per file.

### FR-3: Dependency Graph Construction
- Construct directed edges (`imports`, `calls`, `inherits`, `tests`) at file and symbol granularity.
- Persist edges in PostgreSQL and build in-memory NetworkX `DiGraph` projections for graph algorithms:
  - In-degree, out-degree, PageRank, betweenness centrality, cycle detection (SCCs), and $k$-hop transitive neighborhood queries.

### FR-4: Semantic & Hybrid Code Search
- Chunk code by AST symbol boundaries (falling back to sliding windows only for oversized files/top-level blocks) so chunks preserve complete functions/classes.
- Generate dense vector embeddings and store them in PostgreSQL (`pgvector`), paired with a PostgreSQL `tsvector` lexical column.
- Provide hybrid search (Reciprocal Rank Fusion of vector similarity + BM25/ts_rank) with filters (`repo_id`, `path_prefix`, `symbol_type`, `commit_sha`).

### FR-5: Evidence-Grounded Repository Q&A
- Retrieve top-$K$ code chunks, symbol metadata, and 1-hop graph context for a user query.
- Generate structured answers containing inline citations (`file_path`, `start_line`, `end_line`, `symbol_name`).
- Run a deterministic **Citation Verifier** before returning the response: strip/flag any unverified path or out-of-bounds line span, and return `"Insufficient repository evidence"` if no verified context supports the claim.

### FR-6: ML-Based Bug-Proneness Prediction
- Extract tabular historical & structural features per `(repo, commit_window, file)` from real commit histories (e.g., lines added/deleted, commit frequency, distinct authors, code age, AST complexity, LOC, graph centrality, prior Semgrep density).
- Train and evaluate models (`LogisticRegression`, `RandomForest`, `HistGradientBoosting`) using time-based and cross-repo splits on real datasets (SZZ-mined Python repos + BugsInPy).
- Output calibrated probabilities (`[0, 1]`), risk tier (`low`, `medium`, `high`), top SHAP feature contributions, and model version metadata.
- Explicitly label every output as `prediction_type: "ml_risk_prediction"` — visually and semantically separated from static findings and confirmed test failures.

### FR-7: Change-Impact Analysis
- Accept a commit SHA, commit range, diff patch, or list of modified files/symbols.
- Compute directly modified symbols, transitive reverse-dependents (blast radius up to depth $D$), affected test files, and aggregated impact score.

### FR-8: AI-Assisted Bug Investigation
- Accept a bug report, issue URL/text, and optional stack trace.
- Parse stack trace file paths/line numbers (if present), retrieve relevant symbols, inspect recent git blame/commits touching those symbols, include deterministic Semgrep hits, and synthesize ranked hypotheses with explicit supporting/contradicting evidence and suggested verification tests.

### FR-9: Pull-Request Risk Analysis & Code Review
- Ingest a PR via GitHub API (repo + PR number) or raw diff payload.
- Compute: (a) blast radius, (b) file-level ML bug-proneness deltas, (c) Semgrep findings on changed lines, (d) test coverage gap heuristics (changed source files without linked test updates), and (e) grounded review comments pinned to diff file/line positions.

### FR-10: Test Discovery, Recommendations & Isolated Execution
- Discover `pytest` tests via AST inspection (`test_*.py`, `*_test.py`, `def test_*`) and link tests to target modules via import/call graph edges.
- Recommend prioritized test files/targets for any diff or bug investigation.
- Execute selected tests inside an ephemeral, network-isolated, resource-capped Docker container; stream/capture exit code, duration, JUnit/JSON summary, and truncated stdout/stderr.

### FR-11: Engineering Analytics Dashboard
- Provide Next.js views for: Repository Overview, Code & Symbol Explorer, Interactive Dependency Graph, Semantic Search & Q&A Console, ML Risk Hotspots & Model Evaluation Card, PR Review & Change Impact, Investigation Workbench, and Isolated Test Runner.

---

## 3. Non-Functional Requirements

| Category | Requirement |
|---|---|
| **Maintainability** | Modular monolith backend, strict typing (`mypy` / `pyright` + TypeScript `strict: true`), automated linting (`ruff`, `eslint`), reversible Alembic migrations. |
| **Security** | Untrusted repo inputs never executed on host; `--network=none` + `--read-only` sandbox for test runs; encrypted tokens; prompt-injection delimiters; input validation via Pydantic v2. |
| **Performance** | Incremental re-indexing avoids re-embedding unchanged file hashes; hybrid vector search p95 < 300ms for repos up to 50k chunks using HNSW index. |
| **Observability** | Structured JSON logging with correlation IDs (`request_id`, `job_id`), Celery task heartbeats, latency & token-usage tracking per AI call. |
| **Testability** | Unit tests for parsers/graph/ML/verifiers without external LLM/GitHub network calls (mocked provider adapters); integration tests against real PostgreSQL/pgvector; Playwright E2E for UI flows. |
| **ML Reproducibility** | Deterministic dataset manifests (commit SHAs, filter rules, seed), saved evaluation JSON reports alongside model artifacts, zero fabricated metrics. |

---

## 4. Module Acceptance Criteria

| Module | Acceptance Criteria |
|---|---|
| **Ingestion** | Successfully clones a valid HTTPS Python repo, rejects `file://` and loopback URLs, records commit metadata, skips symlinks escaping root, and reaches `completed` job status. |
| **AST & Graph** | Extracts ≥98% of top-level classes/functions on benchmark Python fixtures with exact line spans; builds NetworkX graph; computes degree/PageRank/cycle metrics and persists edges. |
| **Hybrid Search & Q&A** | Returns relevant symbol chunks for both exact identifier queries and natural-language queries; Citation Verifier rejects injected/hallucinated file paths in unit tests. |
| **ML Pipeline** | Produces a reproducible evaluation report on real mined Python history with time-split PR-AUC, ROC-AUC, F1, and Brier score; API returns risk score + SHAP attributions + model version. |
| **PR & Impact** | Computes transitive dependents for a modified function/file; runs Semgrep on changed files only; highlights changed files lacking linked test updates. |
| **Isolated Test Runner** | Runs `pytest` on a sample repo inside Docker with no network (`socket` connect fails), memory/CPU caps enforced, and clean container removal; refuses execution if Docker is unavailable. |
| **Frontend Dashboard** | All 6 primary workspace views render cleanly with loading/error states, clear distinction badges (`ML Prediction` vs `Static Finding` vs `Confirmed Failure`), and pass Playwright smoke E2E. |

---

## 5. External Services, APIs & Datasets

### External Services & APIs
- **GitHub REST / GraphQL API v3/v4**: Optional PAT for private repos and PR metadata/diff retrieval (`GITHUB_TOKEN` or per-repo encrypted token). Public repos can also be cloned via standard HTTPS without API quota pressure.
- **LLM & Embedding Provider (Configurable Adapter)**:
  - Primary recommendation: OpenAI-compatible or Gemini API adapter (`LLMProvider` & `EmbeddingProvider` interfaces) so both cloud APIs and local models (e.g., Ollama / `sentence-transformers` local embeddings like `BAAI/bge-base-en-v1.5`) work behind one contract.
  - Crucial for tests & offline portfolio evaluation: local `sentence-transformers` embedding fallback removes hard cloud dependency for indexing/search!

### Real ML Datasets (No Synthetic-Only Claims)
1. **PyDriller Mined OSS Python Repositories**: Curated set of mature open-source Python repos (e.g., `scikit-learn`, `fastapi`, `requests`, `celery`, `pytest`, `pydantic` — cloned at pinned commits) mined with **SZZ-style bug-fix commit linking** (linking commits referencing `fix`/`bug`/issue numbers to prior bug-introducing/modified files).
2. **BugsInPy Benchmark Dataset** (publicly available GitHub dataset of real Python bugs across 17 real-world Python projects with buggy/fixed commits and reproducing tests): Used for external validation of bug investigation, localization, and test recommendation accuracy!
3. **CodeSearchNet (Python subset)** (optional benchmark): Used strictly if evaluating retrieval/semantic code search Recall@K / MRR.

---

## 6. Environment Prerequisites & Identified Gaps

Workspace inspection on `2026-12-07` found an **empty workspace directory** inside OneDrive (`c:\Users\kalpe\OneDrive\Desktop\New folder`) and the following local toolchain gaps:
- **Missing Python runtime**: `python` and `py` resolve only to disabled Windows Store aliases; Python 3.11/3.12 must be installed (recommended with `uv`).
- **Missing Docker & WSL2**: `docker`, `docker-compose`, and `wsl` are not installed. Required for PostgreSQL+pgvector, Redis, and isolated test execution.
- **PowerShell script policy**: `npm.ps1` is blocked by execution policy (`npm.cmd` works with Node `v26.14.0` and npm `11.21.3`).
- **OneDrive path**: Active workspace sits inside OneDrive; heavy `.venv`, `node_modules`, and Docker volume binds should stay excluded or moved to a non-synced dev directory to avoid file locking.
