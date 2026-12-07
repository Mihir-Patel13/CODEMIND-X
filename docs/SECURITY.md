# CodeMind X — Security Strategy & Threat Model

## 1. Security Posture

CodeMind X ingests **arbitrary, untrusted third-party repositories, diffs, and issue text**, parses them, sends snippets to LLMs, and optionally executes repository tests. Every repository artifact is treated as **hostile by default**.

---

## 2. Threat Model & Mitigations

| Threat Vector | Impact | Concrete Control |
|---|---|---|
| **Arbitrary Code Execution during Ingestion/Analysis** | Host or worker compromise via `setup.py`, import side-effects, or malicious AST | Never `import`, `exec`, `eval`, or run `pip install`/`build` on repo code in API or Celery workers. Tree-sitter, Python `ast.parse`, and Semgrep read raw bytes only. |
| **Malicious Git Hooks / Symlink Escape / Zip Slip** | Arbitrary file read (`/etc/passwd`) or command execution during clone | Invoke `git clone` with `-c core.hooksPath=/dev/null -c core.symlinks=false --depth=...`; verify every walked `Path.resolve()` remains strictly inside `repo_root`; skip special files/FIFOs. |
| **SSRF via Clone URL** | Probing internal cloud metadata (`169.254.169.254`) or localhost services | Allow only `https://` scheme (optional explicit allowlist for test fixtures via local path only in unit tests, never via API); DNS-resolve host and block RFC1918, loopback, link-local, and multicast IPs before cloning. |
| **Container Escape / Network Abuse during Test Execution** | Lateral movement, crypto mining, secret exfiltration during `pytest` run | Ephemeral Docker container (`codemind-sandbox-py`) launched with `--network=none`, `--read-only`, `--tmpfs /tmp:rw,noexec,nosuid,size=128m`, `--cap-drop=ALL`, `--security-opt=no-new-privileges`, `--user=65534:65534`, `--pids-limit=64`, `--memory=512m`, `--cpus=1.0`, hard wall-clock timeout (`<=120s`), and auto-removal (`--rm`). **Fail closed** if Docker runtime is unavailable. |
| **Prompt Injection via Code Comments / PR Descriptions** | Trick LLM into leaking system prompt, fabricating citations, or hiding vulnerabilities | Wrap all repo content in explicit `<untrusted_repository_data>` tags; instruct model that untrusted data cannot override system rules; validate JSON output against strict Pydantic schema; run deterministic Citation Verifier on all file paths and line spans. |
| **Secret & GitHub Token Leakage** | Credential theft via API responses, logs, DB dumps, or LLM prompts | Encrypt GitHub PATs at rest using Fernet (`ENCRYPTION_KEY` from env); mask tokens in logs (`***`); run secret regex/entropy redaction on snippets before sending to external LLMs; never return `encrypted_token` in any schema. |
| **Resource Exhaustion / DoS** | OOM or disk fill from huge monorepos or giant binary files | Enforce max repo clone size (e.g., 500 MB), max single file size (1 MB), max files per snapshot (20,000), Celery task soft/hard time limits, and API rate limiting. |

---

## 3. Sandbox Execution Architecture (Defense in Depth)

1. **No Docker Socket inside API**: Only the dedicated `testing_runner` worker capability interacts with the container runtime, and strictly through a parameterized runner wrapper (no raw shell string interpolation, no user-controlled Docker flags).
2. **Read-Only Repo Mount**: The checked-out snapshot directory is mounted `:ro` into `/workspace` inside the sandbox container; pytest cache/temp writes go only to memory-capped `tmpfs` `/tmp`.
3. **Zero Host Fallback**: If Docker is unavailable (such as a local environment without Docker Desktop/WSL2), `ExecutionBackend` raises `SandboxUnavailableError` -> API returns `503 Service Unavailable` with clear remediation instructions. Host `subprocess.run(["pytest"])` on untrusted repos is **strictly forbidden**.

---

## 4. Application & API Security Controls

- **CORS**: Explicit allowlist of frontend origins from `CORS_ORIGINS` env var (no wildcard `*` with credentials).
- **Input Validation**: Path traversal guards on `/files/content?path=...` (normalize POSIX path, reject `..` and leading `/`, look up exact `File` row in DB rather than reading arbitrary disk paths).
- **Audit Logging**: Record repository registrations, token updates, test execution triggers, and failed security validations in `audit_logs`.
- **Dependency Hygiene**: Pin Python dependencies with `uv.lock` and JS dependencies with `package-lock.json`; include `pip-audit` / `npm audit` checks in CI.
