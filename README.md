# CodeMind X — AI-Powered Repository Intelligence Platform (Prototype)

CodeMind X scans local Python repositories, extracts AST structure and symbols, measures Radon cyclomatic complexity and maintainability, builds NetworkX dependency graphs, computes explainable heuristic risk scores, and answers repository questions grounded in verified file and line references.

## Architecture Overview

- **Backend (`backend/`)**: FastAPI, SQLAlchemy 2.x + SQLite (`codemind.db`), Python `ast`, Radon, NetworkX, and `httpx` for optional OpenAI / Gemini API integration (with automatic **Non-AI Grounded Static Mode** fallback).
- **Frontend (`frontend/`)**: React + TypeScript + Tailwind CSS, React Flow (`@xyflow/react`), Recharts, and Lucide icons.
- **Planning & Specs (`docs/`)**: Full architectural, database, API, security, and 8-week roadmap specifications.

## Running Locally

### Quick Windows Launcher
Double-click **`start.bat`** in the project root to verify dependencies, launch both the FastAPI backend (`8000`) and Vite frontend (`5173`) in separate windows, and open `http://127.0.0.1:5173` in your default browser.

Double-click **`stop.bat`** to stop both services cleanly.

### Manual Startup

### 1. Backend
```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

### 2. Frontend
```powershell
cd frontend
npm.cmd run dev
```
Open `http://localhost:5173`. Vite proxies `/api/*` requests directly to `http://127.0.0.1:8000`.

### 3. Optional LLM API Keys
Copy `.env.example` to `.env` and set either `OPENAI_API_KEY` or `GEMINI_API_KEY`. When omitted, CodeMind X runs in **Non-AI Grounded Static Mode** using AST, Radon, NetworkX, and lexical snippet retrieval.
