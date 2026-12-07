# CodeMind X — API Design (`/api/v1`)

## 1. Conventions & Standards

- **Base Path**: `/api/v1`
- **Validation**: Strict Pydantic v2 request/response schemas; unknown fields rejected (`extra="forbid"` on write payloads).
- **Error Format**: RFC 7807 `application/problem+json` (`type`, `title`, `status`, `detail`, `instance`, `request_id`, optional `errors[]`).
- **Pagination**: Cursor or `limit`/`offset` (`limit <= 100`) returning `{ items, total, limit, offset }`.
- **Streaming**: Server-Sent Events (`text/event-stream`) for long-running ingestion job progress and AI Q&A token streaming.
- **Truthfulness Headers / Fields**: Every risk or finding payload includes `evidence_kind`: `"ml_risk_prediction" | "static_finding" | "confirmed_test_failure"`.

---

## 2. Endpoint Groups

### 2.1 Health & System
- `GET /api/v1/health` — Liveness check.
- `GET /api/v1/health/ready` — Readiness check verifying PostgreSQL (`pgvector`), Redis connectivity, and Docker sandbox availability (`sandbox_available: bool`).

### 2.2 Repositories & Ingestion
- `POST /api/v1/repositories` — Register & queue initial ingestion.
  - Request: `{ "clone_url": "https://github.com/...", "default_branch": "main", "github_token": "<optional write-only>" }`
  - Response `202 Accepted`: `{ "repository": {...}, "job": { "id": "...", "stage": "queued" } }` (token never returned).
- `GET /api/v1/repositories` — List registered repositories with latest snapshot summary.
- `GET /api/v1/repositories/{repo_id}` — Detailed repository summary.
- `DELETE /api/v1/repositories/{repo_id}` — Delete repository, snapshots, embeddings, and encrypted token.
- `POST /api/v1/repositories/{repo_id}/reindex` — Trigger incremental or full re-indexing (`{ "branch": "...", "full": false }`).
- `GET /api/v1/jobs/{job_id}` — Poll ingestion job status, stage, and progress percentage.
- `GET /api/v1/jobs/{job_id}/events` — SSE stream of stage transitions and counts.

### 2.3 Code Structure & Dependency Graph
- `GET /api/v1/repositories/{repo_id}/files` — List indexed files (filterable by `path_prefix`, `is_test_file`, sorted by `loc`, `complexity_sum`, `pagerank`).
- `GET /api/v1/repositories/{repo_id}/files/content` — Query param `path` + optional `start_line`/`end_line` returning raw file lines and parsed symbols for UI evidence highlighting.
- `GET /api/v1/repositories/{repo_id}/symbols` — Search/filter extracted symbols (`q`, `symbol_type`, `file_path`).
- `GET /api/v1/repositories/{repo_id}/graph` — Return graph nodes & edges (`granularity`: `file | symbol`, `focus_path`, `depth: 1..3`, `edge_types[]`) plus centrality metrics and detected cycles (SCCs).
- `POST /api/v1/repositories/{repo_id}/impact` — Change-impact analysis.
  - Request: `{ "target_paths": ["app/auth.py"], "target_symbols": [], "max_depth": 3 }`
  - Response: `{ "direct_targets": [...], "downstream_dependents": [...], "affected_tests": [...], "impact_score": 0.74 }`

### 2.4 Hybrid Semantic Search & Grounded Q&A
- `POST /api/v1/repositories/{repo_id}/search`
  - Request: `{ "query": "how is JWT token signature verified", "mode": "hybrid" | "semantic" | "lexical", "top_k": 10, "path_prefix": null, "symbol_type": null }`
  - Response: Ranked chunks with `file_path`, `start_line`, `end_line`, `symbol_name`, `rrf_score`, `snippet`.
- `POST /api/v1/repositories/{repo_id}/qa`
  - Request: `{ "question": "...", "include_graph_context": true, "max_context_chunks": 8 }`
  - Response: `{ "answer": "...", "status": "grounded" | "insufficient_evidence", "citations": [ { "file_path": "...", "start_line": 12, "end_line": 44, "symbol": "...", "verified": true } ], "unverified_claims_removed": 0 }`

### 2.5 ML Bug-Proneness Prediction & Model Governance
- `GET /api/v1/ml/models` — List trained ML models with **real evaluated metrics** (`pr_auc`, `roc_auc`, `f1`, `precision_at_10pct`, `brier_score`, `dataset_manifest_id`, `split_strategy`).
- `GET /api/v1/repositories/{repo_id}/risk-predictions` — List file-level bug-proneness predictions for active snapshot, sorted by probability, with SHAP top contributors (`[{ "feature": "recent_churn_90d", "contribution": +0.18 }]`) and `evidence_kind: "ml_risk_prediction"`.
- `GET /api/v1/repositories/{repo_id}/static-findings` — List Semgrep deterministic findings (`evidence_kind: "static_finding"`), strictly separated from ML predictions.

### 2.6 Bug Investigation Workbench
- `POST /api/v1/repositories/{repo_id}/investigations`
  - Request: `{ "title": "...", "issue_text": "...", "stack_trace": "..." }`
  - Response: `{ "id": "...", "parsed_frames": [...], "hypotheses": [ { "rank": 1, "confidence": "medium", "summary": "...", "citations": [...], "recent_commits": [...] } ], "recommended_tests": [...] }`
- `GET /api/v1/repositories/{repo_id}/investigations` & `GET /api/v1/investigations/{investigation_id}`

### 2.7 Pull-Request Risk Analysis & Code Review
- `POST /api/v1/repositories/{repo_id}/pull-requests/analyze`
  - Request: Either `{ "pr_number": 142 }` (fetches via GitHub API) OR `{ "title": "...", "base_sha": "...", "head_sha": "...", "raw_diff": "..." }`.
  - Response: `{ "pr_analysis_id": "...", "overall_risk_score": 0.81, "risk_tier": "high", "blast_radius_files": [...], "ml_risk_deltas": [...], "semgrep_findings": [...], "missing_test_warnings": [...], "review_comments": [ { "file_path": "...", "line": 55, "severity": "warning", "body": "...", "evidence": [...] } ] }`
- `GET /api/v1/repositories/{repo_id}/pull-requests`

### 2.8 Test Discovery, Recommendations & Isolated Execution
- `GET /api/v1/repositories/{repo_id}/tests/discover` — List discovered `pytest` test files and mapped source targets.
- `POST /api/v1/repositories/{repo_id}/tests/recommend` — Recommend minimal `pytest` targets for `changed_files[]` or `investigation_id`.
- `POST /api/v1/repositories/{repo_id}/tests/run`
  - Request: `{ "test_targets": ["tests/unit/test_auth.py"], "timeout_seconds": 60 }`
  - Response `202 Accepted` (or `503 Service Unavailable` if Docker sandbox is unavailable — never runs on host).
- `GET /api/v1/test-runs/{run_run_id}` — Poll test execution status, counts, duration, and sanitized output.

### 2.9 Engineering Analytics Dashboard
- `GET /api/v1/repositories/{repo_id}/analytics/overview` — Aggregated counts, language/complexity distributions, hotspot matrix (churn vs. complexity vs. ML risk vs. Semgrep findings), dependency cycle count, and recent PR risk trend.
