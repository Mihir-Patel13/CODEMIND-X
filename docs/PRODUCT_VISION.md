# CodeMind X — Product Vision

## 1. Executive Summary

**CodeMind X** is an AI-powered Software Engineering Intelligence Platform built to help engineering teams and researchers deeply understand complex codebases, surface structural and security risks, forecast bug-prone modules using calibrated machine learning, triage bugs and pull requests with verifiable evidence, and run recommended tests in isolated sandboxes.

Unlike generic LLM code-chat wrappers that hallucinate file paths or rely solely on flat text chunking, CodeMind X unifies **four complementary intelligence layers** into a single evidence-grounded system:

1. **Structural Intelligence**: Language-agnostic AST symbol extraction (Tree-sitter) and directed dependency/call/import graphs (NetworkX).
2. **Semantic & Hybrid Retrieval**: Vector embeddings (`pgvector`) combined with PostgreSQL full-text lexical indexing for accurate symbol- and concept-level retrieval.
3. **Quantitative Risk Intelligence**: Machine learning models trained on real historical commit, churn, complexity, and graph centrality signals to predict bug-proneness — always labeled clearly as probabilistic risk, never confused with confirmed defects.
4. **Deterministic Verification**: Semgrep static analysis and ephemeral, container-isolated test execution to turn hypotheses into verified facts.

---

## 2. Problem Statement

Modern software teams face recurring bottlenecks as repositories grow:

- **High onboarding & comprehension cost**: Understanding cross-module dependencies and hidden side effects across thousands of symbols takes days of manual reading.
- **Blind code reviews**: Reviewers lack automated visibility into blast radius, historical defect density, and untested change paths during pull requests.
- **Unreliable AI assistants**: Naive RAG chatbots answer questions without structural context, mix up symbol definitions, or invent non-existent references.
- **Unfocused testing**: Running entire test suites for small changes wastes CI time, while missing relevant tests lets regressions slip through.

---

## 3. Target Users & Personas

| Persona | Primary Needs | Key Capabilities Used |
|---|---|---|
| **Senior / Staff Engineer** | Evaluate architectural coupling, assess change blast radius, review high-risk PRs | Dependency graph, change-impact analysis, PR risk review |
| **Feature Developer** | Quickly understand unfamiliar modules, investigate failing issues, find relevant tests | Semantic search, evidence-grounded Q&A, bug investigation, test recommendations |
| **Engineering Lead / Maintainer** | Track technical debt, hotspot evolution, static rule violations, and model-identified risk areas | Engineering analytics dashboard, ML hotspot predictions, Semgrep trend tracking |
| **ML / SE Researcher (Portfolio Focus)** | Reproducible dataset construction, feature importance, calibrated defect prediction, benchmark evaluation | ML evaluation harness, dataset builder, SHAP explanations |

---

## 4. Core Capabilities (v1 Scope)

1. **Repository Ingestion & Indexing**: Clone public or token-authenticated HTTPS Git repositories, extract commit history and file trees, track incremental updates, and run asynchronous indexing pipelines.
2. **AST-Based Code & Symbol Extraction**: Parse Python source files with Tree-sitter (behind a `LanguageAdapter` interface) to extract modules, classes, functions, methods, parameters, imports, decorators, and exact byte/line spans.
3. **Dependency Graph Construction**: Build file-level and symbol-level directed graphs (imports, calls, inheritance) with NetworkX and compute structural metrics (in-degree, out-degree, PageRank, betweenness, strongly connected components/cycles).
4. **Semantic Code Search**: Hybrid retrieval combining `pgvector` semantic similarity and PostgreSQL lexical search (`tsvector`) over symbol-aware code chunks, filterable by path, language, and symbol type.
5. **Evidence-Grounded Repository Q&A**: Answer architectural and implementation questions using retrieved code, symbol definitions, and graph neighbors, enforcing inline citations (`file_path:start_line-end_line`) verified against the indexed snapshot.
6. **ML-Based Bug-Proneness Prediction**: Predict file/module bug-proneness scores from historical churn, author entropy, AST complexity, graph centrality, and static findings, with SHAP feature attributions and strict model evaluation metadata.
7. **Change-Impact Analysis**: Given a commit, diff, or target symbol/file, compute transitive upstream/downstream dependents, affected test files, and aggregated risk score.
8. **AI-Assisted Bug Investigation**: Accept an issue description, error message, or stack trace; correlate trace frames, symbol graph paths, recent commits, and Semgrep findings to produce ranked root-cause hypotheses backed by repository evidence.
9. **Pull-Request Risk Analysis & Code Review**: Analyze PR diffs (via GitHub API or uploaded diff/commit range) for blast radius, ML risk delta, Semgrep security/quality alerts, missing test coverage signals, and structured evidence-grounded review comments.
10. **Test Discovery, Recommendations & Isolated Execution**: Map source modules to `pytest` test files via import/call edges and naming heuristics, recommend minimal test subsets for a change, and execute them inside ephemeral, network-disabled Docker containers.
11. **Engineering Analytics Dashboard**: Interactive Next.js views for repository health, complexity & churn hotspots, dependency graph visualization, ML risk vs. confirmed findings, PR risk history, and test run telemetry.

---

## 5. Explicit Non-Goals

- **No autonomous code rewriting / auto-merging**: CodeMind X advises and verifies; humans decide and merge.
- **No training a foundation LLM from scratch**: Uses existing pretrained LLMs and embedding models via clean provider abstractions.
- **No host-level execution of untrusted code**: All dynamic repository execution must be container-isolated.
- **No multi-language parity in v1**: Initial deep support is Python-first; TypeScript/Go/Java adapters are enabled architecturally for post-v1 phases.
- **No distributed microservices sprawl**: Runs cleanly as a modular backend + worker + PostgreSQL + Redis + frontend stack.

---

## 6. Portfolio & Research Success Criteria

- **Reproducible ML rigor**: Real-world historical Python dataset pipeline with time-aware validation, baseline comparisons, calibration metrics, and zero fabricated numbers.
- **Verifiable AI grounding**: Automated post-generation citation validator ensuring 100% of reported file paths and line spans exist in the analyzed commit SHA.
- **Defense-in-depth security**: Verified containment against untrusted repositories, prompt injection, SSRF, and arbitrary code execution.
- **Clean engineering craft**: Typed APIs, versioned migrations, modular boundaries, and automated test coverage across backend (`pytest`) and frontend (`Playwright`).
