# CodeMind X — System Architecture

## 1. Architectural Style & Guiding Principles

CodeMind X uses a **Modular Monolith + Async Worker** architecture:

- **Single cohesive FastAPI backend** organized into strict domain packages rather than premature microservices.
- **Redis + Celery worker pool** for CPU/IO-heavy background pipelines (git cloning, Tree-sitter parsing, NetworkX graph building, Semgrep scanning, embedding generation, ML scoring, isolated test execution).
- **PostgreSQL 16 + `pgvector`** as the single source of truth for relational metadata, graph edges, full-text `tsvector` indexes, and vector embeddings.
- **Next.js (App Router) + TypeScript + Tailwind CSS** frontend communicating solely with FastAPI REST/SSE APIs.

### Recommended Stack Refinements (with Rationale)

| Component | Baseline Direction | Recommended Refinement | Technical Rationale |
|---|---|---|---|
| **Python Dependency Mgmt** | Unspecified (`pip`) | **`uv` + `pyproject.toml` (`uv.lock`)** | Deterministic lockfiles, 10–50x faster installs, clean dependency groups (`api`, `ml`, `dev`). |
| **Vector + Keyword Search** | `pgvector` embeddings | **Hybrid `pgvector` (HNSW) + PostgreSQL `tsvector` (GIN) + RRF** | Pure semantic embeddings struggle on exact identifier names (`parse_ast_node`); RRF fusion solves both conceptual and exact symbol search in one DB. |
| **AST & Python Resolution** | Tree-sitter + NetworkX | **Tree-sitter (`LanguageAdapter`) + Python `ast` symbol/import resolver** | Tree-sitter gives uniform multi-language CST spans; pairing it with deterministic Python import resolution handles relative imports (`from .foo import bar`) cleanly without executing code. |
| **ML Modeling** | `scikit-learn`, `Pandas`, `NumPy`, PyTorch if justified | **Tabular GBDT (`HistGradientBoosting` / `RandomForest` / `LogisticRegression`) + `SHAP`; defer PyTorch** | File/commit defect prediction on structured code + churn + graph metrics is strongly dominated by tree-based models with interpretable SHAP values and low compute cost. |
| **Embeddings** | LLM / embedding API | **Provider-agnostic `EmbeddingProvider` (API or local `BAAI/bge-base-en-v1.5`)** | Avoids vendor lock-in, supports offline reproducible search benchmarks, and keeps embedding dimensions explicit (`768` or `1536` tracked per model version). |
| **Isolated Runner** | Docker + Docker Compose | **Ephemeral Docker SDK runner (`--network=none --read-only --cap-drop=ALL`)** | Never execute repo tests inside the Celery worker container itself; spin up disposable, resource-capped child containers via controlled runner image. |

---

## 2. High-Level System Diagram

```mermaid
flowchart TB
    User["Engineer / Researcher (Browser)"] --> FE["Next.js Frontend (React, TS, Tailwind)"]
    FE -->|REST JSON + SSE| API["FastAPI Backend (/api/v1)"]

    subgraph Backend ["FastAPI Modular Monolith (backend/app/)"]
        API --> R1["Repos & Ingestion Router"]
        API --> R2["Code, Graph & Search Router"]
        API --> R3["AI Q&A, Investigation & PR Router"]
        API --> R4["ML Risk & Analytics Router"]
        API --> R5["Test Runner Router"]
    end

    API -->|SQL / pgvector / tsvector| PG[("PostgreSQL 16 + pgvector")]
    API -->|Enqueue Tasks| REDIS[("Redis Broker & Result Backend")]
    REDIS --> WORKER["Celery Workers"]

    subgraph Workers ["Async Domain Pipelines"]
        WORKER --> ING["Git Cloner & Diff Extractor"]
        WORKER --> AST["Tree-sitter + LanguageAdapter"]
        WORKER --> GR["NetworkX Graph Engine"]
        WORKER --> SEM["Semgrep Static Analyzer"]
        WORKER --> EMB["Chunker & Embedding Indexer"]
        WORKER --> MLINF["ML Risk Scorer + SHAP"]
        WORKER --> TRUN["Isolated Test Orchestrator"]
    end

    WORKER --> PG
    TRUN -->|Docker Socket / Runner API| SANDBOX["Ephemeral Sandbox Container\n(--network=none, --read-only, non-root)"]
    API -->|HTTPS| EXT_LLM["LLM Provider API (Structured Outputs)"]
    ING -->|HTTPS| EXT_GH["GitHub REST/GraphQL API"]
```

---

## 3. Component Architecture

### 3.1 Frontend (`frontend/`)
- **Framework**: Next.js (App Router), React 19, TypeScript (`strict: true`), Tailwind CSS.
- **State & Data Fetching**: `@tanstack/react-query` for typed API caching, polling/SSE job progress streams, and optimistic UI updates.
- **Visualization**:
  - Interactive dependency & impact graphs: `reactflow` (or `cytoscape.js` for larger graphs with layout controls).
  - Analytics & ML calibration/feature charts: `recharts`.
  - Code viewer with line-span highlighting: `@monaco-editor/react` or lightweight `shiki` syntax-highlighted viewer (prefer `shiki` / `codemirror` read-only viewer for fast bundle size and exact line-anchor deep linking).
- **UI Trust Boundaries**:
  - Distinct visual badges for `ML Prediction (Probabilistic)` vs `Semgrep Finding (Static Rule)` vs `Confirmed Failure (Test/Trace)`.
  - Clickable evidence pills (`src/app/auth.py:42-68`) that open the exact file and highlight the cited lines.

### 3.2 Backend (`backend/app/`)
Organized cleanly by domain:
- `core/`: Settings (`pydantic-settings`), structured logging, secret encryption (`cryptography.fernet`), RFC 7807 error handlers, auth middleware.
- `db/`: SQLAlchemy 2.x async/sync engines, base models, Alembic migrations.
- `ingestion/`: Hardened Git cloning (`subprocess` with strict URL validation and disabled hooks), PyDriller/git log commit history extraction, incremental diff calculation, GitHub PR client (`httpx`).
- `analysis/`: `LanguageAdapter` protocol, `PythonAdapter` (Tree-sitter + `ast` import resolution), Semgrep JSON runner (`semgrep --config ... --json --no-git-ignore`).
- `graph/`: NetworkX `DiGraph` builder from persisted `dependency_edges`, graph metric calculator (PageRank, betweenness, SCCs), transitive blast-radius traversal.
- `search/`: AST-aware code chunker, `EmbeddingProvider` abstraction, hybrid vector + `tsvector` Reciprocal Rank Fusion retriever.
- `ai/`:
  - `prompts/`: Versioned prompt templates with untrusted-data XML delimiters.
  - `verifier.py`: Post-generation deterministic Citation Verifier (validates `file_path` exists in commit snapshot and `1 <= start_line <= end_line <= total_lines`).
  - `qa_service.py`, `investigator.py`, `pr_reviewer.py`.
- `ml_serving/`: Loads versioned serialized `scikit-learn` pipelines + SHAP explainer + model card metadata from artifact store; runs inference on extracted file/commit feature vectors.
- `testing_runner/`: `pytest` discovery via AST/graph, test recommendation ranking, `ExecutionBackend` interface (`DockerSandboxRunner` + `DisabledSandboxRunner` fail-closed fallback).
- `analytics/`: Aggregated repository metrics, hotspot matrices, PR trends, and evaluation summaries.

### 3.3 Machine Learning Workbench (`ml/`)
Kept separate from request-serving code so experiments are reproducible and testable:
- `datasets/`: PyDriller SZZ bug-fix miner + BugsInPy loader + deterministic manifest generator (`manifest.json` pinning repo URLs, commit ranges, and filters).
- `features/`: Pure feature engineering functions shared with `backend` feature extraction (LOC, Halstead/McCabe complexity, churn, unique authors, code age, graph centrality, Semgrep density).
- `training/`: Scikit-learn pipelines (`LogisticRegression`, `RandomForestClassifier`, `HistGradientBoostingClassifier`), probability calibration (`CalibratedClassifierCV`), time-aware & cross-repo CV splitters.
- `evaluation/`: Computes PR-AUC, ROC-AUC, F1, Precision@K (top 5%/10%/20% risky files), Brier score, calibration curve bins, and outputs immutable `eval_report.json` + model card.

### 3.4 Infrastructure (`infra/`)
- `docker-compose.yml` running:
  - `postgres` (`pgvector/pgvector:pg16`)
  - `redis` (`redis:7-alpine`)
  - `backend` (FastAPI + Uvicorn)
  - `worker` (Celery worker)
  - `frontend` (Next.js)
- Dedicated `sandbox-python.Dockerfile` producing a minimal, hardened non-root Python test runner image (`codemind-sandbox-py:latest`) pre-populated only with safe test runner tooling (`pytest`, `pytest-json-report`).

---

## 4. Ingestion & Query Data Flows

### Flow A: Repository Indexing Pipeline (Async)
1. User submits `POST /api/v1/repositories` with HTTPS URL & branch.
2. API validates URL (blocks private IPs/schemes), persists `Repository` + `IngestionJob(status="queued")`, enqueues Celery task `ingest_repository_task`.
3. Worker clones shallow/bounded history into isolated temp directory (`core.hooksPath=/dev/null`, symlink checks).
4. Worker walks files (ignoring binaries, `.git`, `node_modules`, `.venv`, files > 1 MB), detects language, parses AST via `PythonAdapter`, persists `File` & `Symbol` records.
5. Worker resolves imports/calls/tests, persists `DependencyEdge` rows, builds NetworkX graph, updates structural centrality metrics.
6. Worker runs Semgrep rulesets (no code execution), persists `StaticFinding` rows.
7. Worker chunks symbols, computes embeddings (skipping unchanged `content_hash`), persists `CodeChunk` rows.
8. Worker computes file/commit features and runs active ML risk model, persisting `RiskPrediction` rows.
9. Job marked `completed`; progress emitted via Redis pub/sub -> SSE endpoint.

### Flow B: Evidence-Grounded Q&A / Bug Investigation
1. User sends query (or stack trace + bug description).
2. Query analyzer extracts explicit symbol/file mentions + stack trace frames.
3. Hybrid retriever runs `pgvector` HNSW + `tsvector` GIN search + 1-hop NetworkX graph expansion.
4. Prompt builder wraps retrieved snippets in `<untrusted_code file="..." lines="...">` delimiters.
5. LLM returns structured JSON (`answer`, `hypotheses`, `citations[]`).
6. Deterministic Citation Verifier validates every cited path/line against DB `File` records and strips/flags invalid citations.
7. Verified payload returned to UI.

---

## 5. Complete Planned Project Structure

```text
codemind-x/
├── AGENTS.md
├── README.md
├── .gitignore
├── .env.example
├── docs/
│   ├── PRODUCT_VISION.md
│   ├── REQUIREMENTS.md
│   ├── ARCHITECTURE.md
│   ├── DATABASE_DESIGN.md
│   ├── API_DESIGN.md
│   ├── SECURITY.md
│   └── ROADMAP.md
├── infra/
│   ├── docker-compose.yml
│   ├── docker/
│   │   ├── backend.Dockerfile
│   │   ├── frontend.Dockerfile
│   │   └── sandbox-python.Dockerfile
│   └── scripts/
│       ├── init_db.sql
│       └── build_sandbox.ps1
├── backend/
│   ├── pyproject.toml
│   ├── uv.lock
│   ├── alembic.ini
│   ├── alembic/
│   │   ├── env.py
│   │   └── versions/
│   ├── app/
│   │   ├── __init__.py
│   │   ├── main.py
│   │   ├── core/
│   │   │   ├── config.py
│   │   │   ├── security.py
│   │   │   ├── logging.py
│   │   │   └── exceptions.py
│   │   ├── db/
│   │   │   ├── session.py
│   │   │   ├── base.py
│   │   │   └── models/
│   │   ├── schemas/
│   │   ├── api/
│   │   │   └── v1/
│   │   │       ├── router.py
│   │   │       ├── repositories.py
│   │   │       ├── analysis.py
│   │   │       ├── search.py
│   │   │       ├── ai.py
│   │   │       ├── ml.py
│   │   │       ├── pull_requests.py
│   │   │       ├── tests.py
│   │   │       └── analytics.py
│   │   ├── workers/
│   │   │   ├── celery_app.py
│   │   │   └── tasks.py
│   │   └── services/
│   │       ├── ingestion/
│   │       ├── analysis/
│   │       │   ├── base_adapter.py
│   │       │   ├── python_adapter.py
│   │       │   └── semgrep_runner.py
│   │       ├── graph/
│   │       ├── search/
│   │       ├── ai/
│   │       ├── ml_serving/
│   │       ├── pr_review/
│   │       ├── testing_runner/
│   │       └── analytics/
│   └── tests/
│       ├── conftest.py
│       ├── unit/
│       ├── integration/
│       └── fixtures/
│           └── sample_python_repo/
├── ml/
│   ├── pyproject.toml
│   ├── configs/
│   │   └── baseline_v1.yaml
│   ├── datasets/
│   │   ├── mine_szz.py
│   │   ├── load_bugsinpy.py
│   │   └── manifests/
│   ├── features/
│   │   └── extract_features.py
│   ├── training/
│   │   └── train_risk_model.py
│   ├── evaluation/
│   │   ├── evaluate.py
│   │   └── reports/
│   ├── artifacts/
│   └── tests/
└── frontend/
    ├── package.json
    ├── tsconfig.json
    ├── next.config.ts
    ├── tailwind.config.ts
    ├── playwright.config.ts
    ├── src/
    │   ├── app/
    │   │   ├── layout.tsx
    │   │   ├── page.tsx
    │   │   ├── repos/[id]/
    │   │   │   ├── page.tsx
    │   │   │   ├── explorer/page.tsx
    │   │   │   ├── graph/page.tsx
    │   │   │   ├── search/page.tsx
    │   │   │   ├── risk/page.tsx
    │   │   │   ├── investigate/page.tsx
    │   │   │   ├── pull-requests/page.tsx
    │   │   │   └── tests/page.tsx
    │   ├── components/
    │   │   ├── ui/
    │   │   ├── graph/
    │   │   ├── code/
    │   │   ├── evidence/
    │   │   └── charts/
    │   ├── lib/
    │   │   ├── api-client.ts
    │   │   └── types.ts
    │   └── hooks/
    └── tests/
        └── e2e/
```

---

## 6. Subagent Delegation Map (Safe Parallelization)

When implementation begins, tasks will only be parallelized across subagents after shared contracts (`docs/DATABASE_DESIGN.md`, `docs/API_DESIGN.md`, and Python Pydantic/TS types) are frozen:

| Workstream | Safe to Parallelize? | Boundary / Interface |
|---|---|---|
| **Infrastructure & DB Migrations** | Sequential first (Milestone 1) | Sets up PostgreSQL/pgvector, Redis, Alembic base schema. |
| **AST & Graph Engine** (`analysis/` + `graph/`) | Parallel after Milestone 1 | Operates purely on repo directory + `LanguageAdapter` output schemas. |
| **ML Dataset & Training Pipeline** (`ml/`) | Parallel after Milestone 1 | Independent Python package consuming mined git repos; outputs versioned joblib + `eval_report.json`. |
| **AI Retrieval & Citation Verifier** (`search/` + `ai/`) | Parallel after DB/Chunk schema | Consumes `CodeChunk` + `DependencyEdge` + `LLMProvider` mocks. |
| **Isolated Test Runner** (`testing_runner/`) | Parallel after Graph/Ingestion | Uses `ExecutionBackend` interface + `sandbox-python.Dockerfile`. |
| **Frontend Views** (`frontend/`) | Parallel after OpenAPI schema export | Consumes frozen `/api/v1` TypeScript types + mocked API fixtures until backend lands. |
