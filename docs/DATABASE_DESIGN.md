# CodeMind X — Database Design (`PostgreSQL 16 + pgvector`)

## 1. Design Principles

- **Single Transactional Store**: PostgreSQL 16 with `pgvector` and `pg_trgm` extensions stores relational metadata, directed graph edges, lexical full-text vectors (`tsvector`), and dense semantic embeddings (`vector(768)` or configured model dimension).
- **Snapshot Consistency**: Indexed files, symbols, edges, static findings, and chunks are tied to an analyzed `commit_sha` (or `snapshot_id`) so citations and line spans remain deterministic even as new commits arrive.
- **Migration Discipline**: Managed strictly via Alembic (`backend/alembic/versions/`). Vector index creation (`HNSW`) and `GIN` full-text indexes are versioned inside migrations.

---

## 2. Entity-Relationship Overview

```mermaid
erDiagram
    REPOSITORIES ||--o{ INGESTION_JOBS : tracks
    REPOSITORIES ||--o{ REPO_SNAPSHOTS : captures
    REPOSITORIES ||--o{ COMMITS : contains
    REPOSITORIES ||--o{ PULL_REQUESTS : receives
    REPO_SNAPSHOTS ||--o{ FILES : contains
    FILES ||--o{ SYMBOLS : defines
    FILES ||--o{ CODE_CHUNKS : splits_into
    FILES ||--o{ STATIC_FINDINGS : flagged_in
    FILES ||--o{ RISK_PREDICTIONS : scored_for
    SYMBOLS ||--o{ DEPENDENCY_EDGES : source_or_target
    ML_MODELS ||--o{ RISK_PREDICTIONS : generates
    PULL_REQUESTS ||--o{ PR_ANALYSES : evaluated_by
    REPOSITORIES ||--o{ INVESTIGATIONS : hosts
    REPOSITORIES ||--o{ TEST_RUNS : executes
```

---

## 3. Core Tables & Columns

### 3.1 `repositories`
| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | `UUID` | PK | |
| `name` | `VARCHAR(255)` | NOT NULL | e.g., `fastapi/fastapi` |
| `clone_url` | `TEXT` | NOT NULL, UNIQUE | Validated HTTPS URL only |
| `default_branch` | `VARCHAR(128)` | NOT NULL | e.g., `main` |
| `encrypted_token` | `BYTEA` | NULL | Fernet-encrypted GitHub PAT (never exposed via API) |
| `primary_language` | `VARCHAR(32)` | NOT NULL DEFAULT `'python'` | |
| `last_indexed_sha` | `VARCHAR(40)` | NULL | |
| `status` | `VARCHAR(32)` | NOT NULL | `pending`, `ready`, `error` |
| `created_at` | `TIMESTAMPTZ` | NOT NULL | |
| `updated_at` | `TIMESTAMPTZ` | NOT NULL | |

### 3.2 `ingestion_jobs`
| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | `UUID` | PK | |
| `repository_id` | `UUID` | FK -> `repositories.id` ON DELETE CASCADE | |
| `target_sha` | `VARCHAR(40)` | NULL | |
| `celery_task_id` | `VARCHAR(128)` | NULL | |
| `stage` | `VARCHAR(32)` | NOT NULL | `queued`, `cloning`, `parsing`, `graphing`, `embedding`, `analyzing`, `completed`, `failed` |
| `progress_pct` | `SMALLINT` | NOT NULL DEFAULT 0 | `0..100` |
| `files_processed` | `INTEGER` | NOT NULL DEFAULT 0 | |
| `error_message` | `TEXT` | NULL | Sanitized error summary |
| `started_at` | `TIMESTAMPTZ` | NULL | |
| `completed_at` | `TIMESTAMPTZ` | NULL | |

### 3.3 `repo_snapshots`
Represents an indexed state of a repository at a specific commit SHA.
- `id (UUID PK)`, `repository_id (UUID FK)`, `commit_sha (VARCHAR(40))`, `branch (VARCHAR(128))`, `file_count (INT)`, `symbol_count (INT)`, `edge_count (INT)`, `is_active (BOOLEAN)`, `created_at (TIMESTAMPTZ)`.
- Unique constraint on `(repository_id, commit_sha)`.

### 3.4 `commits` & `commit_file_stats`
Stores git history needed for ML churn/entropy features and bug investigation blame correlation:
- `commits`: `id (UUID PK)`, `repository_id (UUID FK)`, `sha (VARCHAR(40))`, `author_hash (VARCHAR(64))` (anonymized/hashed email for entropy without PII exposure), `committed_at (TIMESTAMPTZ)`, `message_summary (TEXT)`, `is_fix_commit (BOOLEAN)`.
- `commit_file_stats`: `id (UUID PK)`, `commit_id (UUID FK)`, `file_path (TEXT)`, `lines_added (INT)`, `lines_deleted (INT)`.

### 3.5 `files`
| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | `UUID` | PK | |
| `snapshot_id` | `UUID` | FK -> `repo_snapshots.id` ON DELETE CASCADE | |
| `path` | `TEXT` | NOT NULL | Relative normalized POSIX path |
| `language` | `VARCHAR(32)` | NOT NULL | `python` |
| `content_hash` | `VARCHAR(64)` | NOT NULL | SHA-256 of file content (incremental reuse) |
| `loc` | `INTEGER` | NOT NULL | Non-empty lines |
| `total_lines` | `INTEGER` | NOT NULL | Used for strict line-bound citation verification |
| `complexity_sum` | `DOUBLE PRECISION` | NOT NULL DEFAULT 0 | Aggregate cyclomatic complexity |
| `pagerank` | `DOUBLE PRECISION` | NOT NULL DEFAULT 0 | Graph centrality metric |
| `in_degree` | `INTEGER` | NOT NULL DEFAULT 0 | |
| `out_degree` | `INTEGER` | NOT NULL DEFAULT 0 | |
| `is_test_file` | `BOOLEAN` | NOT NULL DEFAULT FALSE | |

Unique index on `(snapshot_id, path)`.

### 3.6 `symbols`
| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | `UUID` | PK | |
| `snapshot_id` | `UUID` | FK -> `repo_snapshots.id` ON DELETE CASCADE | |
| `file_id` | `UUID` | FK -> `files.id` ON DELETE CASCADE | |
| `qualified_name` | `TEXT` | NOT NULL | e.g., `app.auth.TokenService.verify` |
| `name` | `VARCHAR(255)` | NOT NULL | |
| `symbol_type` | `VARCHAR(32)` | NOT NULL | `module`, `class`, `function`, `method` |
| `signature` | `TEXT` | NULL | |
| `docstring` | `TEXT` | NULL | |
| `start_line` | `INTEGER` | NOT NULL | 1-indexed |
| `end_line` | `INTEGER` | NOT NULL | |
| `complexity` | `INTEGER` | NOT NULL DEFAULT 1 | |

### 3.7 `dependency_edges`
Directed edges used to reconstruct NetworkX graphs cleanly per snapshot:
- `id (UUID PK)`, `snapshot_id (UUID FK)`, `source_file_id (UUID FK)`, `target_file_id (UUID FK NULL)`, `source_symbol_id (UUID FK NULL)`, `target_symbol_id (UUID FK NULL)`, `edge_type (VARCHAR(32))` (`imports`, `calls`, `inherits`, `tests`), `target_external_name (TEXT NULL)`, `line_number (INT)`.

### 3.8 `code_chunks` (Hybrid Search Core)
| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | `UUID` | PK | |
| `snapshot_id` | `UUID` | FK -> `repo_snapshots.id` ON DELETE CASCADE | |
| `file_id` | `UUID` | FK -> `files.id` ON DELETE CASCADE | |
| `symbol_id` | `UUID` | FK -> `symbols.id` ON DELETE SET NULL | |
| `file_path` | `TEXT` | NOT NULL | Denormalized for fast filtered queries |
| `start_line` | `INTEGER` | NOT NULL | |
| `end_line` | `INTEGER` | NOT NULL | |
| `content` | `TEXT` | NOT NULL | Raw code chunk |
| `content_hash` | `VARCHAR(64)` | NOT NULL | Enables embedding reuse across snapshots |
| `embedding_model` | `VARCHAR(128)` | NOT NULL | e.g., `BAAI/bge-base-en-v1.5` |
| `embedding` | `VECTOR(768)` | NOT NULL | Dimension pinned to configured model |
| `search_tsv` | `TSVECTOR` | GENERATED ALWAYS AS (`to_tsvector('english', coalesce(file_path,'') || ' ' || content)`) STORED | Lexical full-text column |

### 3.9 `static_findings` (Deterministic Rules)
- `id (UUID PK)`, `snapshot_id (UUID FK)`, `file_id (UUID FK)`, `tool (VARCHAR(32))` (`semgrep`), `rule_id (TEXT)`, `severity (VARCHAR(16))` (`info`, `warning`, `error`), `category (VARCHAR(64))` (`security`, `correctness`, `maintainability`), `message (TEXT)`, `start_line (INT)`, `end_line (INT)`, `code_fingerprint (VARCHAR(64))`.

### 3.10 `ml_models` & `risk_predictions`
- `ml_models`: `id (UUID PK)`, `name (VARCHAR(128))`, `version (VARCHAR(64))`, `algorithm (VARCHAR(64))`, `dataset_manifest_id (VARCHAR(128))`, `metrics_json (JSONB)` (real evaluated PR-AUC, ROC-AUC, F1, Precision@K, Brier score), `feature_schema_version (VARCHAR(32))`, `artifact_path (TEXT)`, `is_active (BOOLEAN)`, `trained_at (TIMESTAMPTZ)`.
- `risk_predictions`: `id (UUID PK)`, `snapshot_id (UUID FK)`, `file_id (UUID FK)`, `model_id (UUID FK)`, `probability (DOUBLE PRECISION)`, `risk_tier (VARCHAR(16))` (`low`, `medium`, `high`), `feature_vector_json (JSONB)`, `shap_top_factors_json (JSONB)`, `prediction_label (VARCHAR(32) DEFAULT 'ml_risk_prediction')`, `created_at (TIMESTAMPTZ)`.

### 3.11 `pull_requests` & `pr_analyses`
- `pull_requests`: `id (UUID PK)`, `repository_id (UUID FK)`, `pr_number (INT NULL)`, `title (TEXT)`, `base_sha (VARCHAR(40))`, `head_sha (VARCHAR(40))`, `author_hash (VARCHAR(64))`, `status (VARCHAR(32))`, `created_at (TIMESTAMPTZ)`.
- `pr_analyses`: `id (UUID PK)`, `pull_request_id (UUID FK)`, `overall_risk_score (DOUBLE PRECISION)`, `risk_tier (VARCHAR(16))`, `blast_radius_files_json (JSONB)`, `semgrep_findings_json (JSONB)`, `missing_test_files_json (JSONB)`, `review_comments_json (JSONB)`, `model_id (UUID FK NULL)`, `created_at (TIMESTAMPTZ)`.

### 3.12 `investigations`
- `id (UUID PK)`, `repository_id (UUID FK)`, `snapshot_id (UUID FK)`, `title (TEXT)`, `issue_text (TEXT)`, `stack_trace (TEXT NULL)`, `status (VARCHAR(32))`, `hypotheses_json (JSONB)` (ranked hypotheses with verified citations), `recommended_tests_json (JSONB)`, `created_at (TIMESTAMPTZ)`.

### 3.13 `test_runs`
- `id (UUID PK)`, `repository_id (UUID FK)`, `snapshot_id (UUID FK)`, `triggered_by (VARCHAR(32))` (`manual`, `pr_analysis`, `investigation`), `selected_targets_json (JSONB)`, `sandbox_image (VARCHAR(128))`, `status (VARCHAR(32))` (`queued`, `running`, `passed`, `failed`, `timed_out`, `refused`), `exit_code (INT NULL)`, `duration_ms (INT NULL)`, `passed_count (INT DEFAULT 0)`, `failed_count (INT DEFAULT 0)`, `skipped_count (INT DEFAULT 0)`, `output_summary (TEXT)`, `created_at (TIMESTAMPTZ)`.

### 3.14 `audit_logs`
- `id (UUID PK)`, `event_type (VARCHAR(64))`, `repository_id (UUID FK NULL)`, `actor (VARCHAR(128))`, `detail_json (JSONB)`, `created_at (TIMESTAMPTZ)`.

---

## 4. Indexing Strategy

- **Vector Search**: `CREATE INDEX ix_code_chunks_embedding_hnsw ON code_chunks USING hnsw (embedding vector_cosine_ops) WITH (m = 16, ef_construction = 64);`
- **Lexical Search**: `CREATE INDEX ix_code_chunks_tsv_gin ON code_chunks USING gin (search_tsv);`
- **Symbol Lookup**: `CREATE INDEX ix_symbols_snapshot_name ON symbols (snapshot_id, name);` and `pg_trgm` GIN index on `symbols.qualified_name` for fast prefix/fuzzy symbol autocomplete.
- **Graph Queries**: Composite indexes on `dependency_edges (snapshot_id, source_file_id)` and `(snapshot_id, target_file_id)`.
- **Partitioning / Pruning Readiness**: All snapshot-scoped tables include `snapshot_id` with `ON DELETE CASCADE` so pruning old snapshots reclaims disk and vector index space cleanly.
