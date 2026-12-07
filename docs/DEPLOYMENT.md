# CodeMind X — Public Production Deployment Guide

This guide explains how to deploy **CodeMind X** so anyone with the public URL can scan GitHub repositories or upload their own folders/ZIPs safely.

---

## 1. Recommended Free-Tier Hosting Architecture

| Layer | Platform | Why This Platform? | Cost |
|---|---|---|---|
| **Frontend (React + Vite)** | **Vercel** | Automatic HTTPS, global CDN, zero-config React/Vite builds (`frontend/vercel.json`) | Free (Hobby) |
| **Backend (FastAPI + Git + Radon)** | **Render** (Docker) | Runs `backend/Dockerfile` with `git` installed for GitHub cloning & non-root user | Free tier |
| **Database (PostgreSQL)** | **Neon** (or Render Postgres) | Free managed PostgreSQL with SSL (`sslmode=require`) and no 90-day expiry on Neon | Free tier |

---

## 2. Production Security Architecture

When `CODEMIND_PUBLIC_MODE=true` is set on the backend:
- **No Server Filesystem Exposure**: `/api/browse-dirs`, local server-path `/api/scans`, and disk-writing `apply-fix` return `403 Forbidden`.
- **Remote User Scanning**: Anyone can scan via:
  1. **GitHub URL** (`POST /api/scans/github`) — SSRF-validated HTTPS `github.com` shallow clone with hooks & symlinks disabled.
  2. **Folder Upload / `.ZIP` Upload** (`POST /api/scans/upload-files`, `POST /api/scans/upload-zip`) — Zip Slip & zip-bomb protected extraction in temporary directories deleted immediately after scanning.
- **No Untrusted Code Execution**: Python `ast`, `radon`, and `networkx` analyze source text without ever `import`ing, `exec`ing, or running user code.
- **Optional Passcode Lock**: Set `CODEMIND_ACCESS_KEY` if you want visitors to enter a workspace key before scanning.
- **Rate Limiting & Security Headers**: Per-IP sliding-window limits on scans/Q&A plus `nosniff`, `DENY` framing, and strict referrer policy.

---

## 3. Step-by-Step Deployment

### Step A — Push Code to GitHub (Never Commit `.env` or `*.db`)
1. Confirm `.gitignore` excludes `.env`, `*.db`, `.venv/`, and `frontend/node_modules/`.
2. Initialize Git and push to a new GitHub repository:
   ```powershell
   git init
   git add .
   git commit -m "Initial CodeMind X production-ready release"
   git branch -M main
   git remote add origin https://github.com/<your-username>/codemind-x.git
   git push -u origin main
   ```

### Step B — Provision PostgreSQL (Neon)
1. Sign in to **Neon** (`https://neon.tech`) and create a free project `codemind-x`.
2. Copy the PostgreSQL connection string (make sure it ends with `?sslmode=require`).

### Step C — Deploy Backend on Render
1. Sign in to **Render** (`https://render.com`) -> **New +** -> **Web Service** (or **Blueprint** using `render.yaml`).
2. Connect your GitHub repo with:
   - **Root Directory**: `backend`
   - **Runtime**: `Docker` (`backend/Dockerfile`)
   - **Health Check Path**: `/api/health`
3. Set Environment Variables in Render:
   - `CODEMIND_PUBLIC_MODE=true`
   - `DATABASE_URL=<your-neon-postgres-connection-string>`
   - `CODEMIND_CORS_ORIGINS=https://<your-app>.vercel.app` (update right after Step D!)
   - *(Optional)* `GEMINI_API_KEY` or `OPENAI_API_KEY`
   - *(Optional)* `CODEMIND_ACCESS_KEY=<your-secret-passcode>`
4. Copy your live backend URL (e.g. `https://codemind-x-api.onrender.com`).

### Step D — Deploy Frontend on Vercel
1. Sign in to **Vercel** (`https://vercel.com`) -> **Add New Project** -> Import your GitHub repo.
2. Set:
   - **Root Directory**: `frontend`
   - **Framework Preset**: `Vite`
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
3. Add Environment Variable:
   - `VITE_API_BASE_URL=https://codemind-x-api.onrender.com/api`
4. Deploy and copy your public URL (e.g. `https://codemind-x.vercel.app`).
5. Go back to **Render** -> Environment -> set `CODEMIND_CORS_ORIGINS=https://codemind-x.vercel.app` and redeploy/save.

### Step E — Verify Public Deployment
1. Open `https://codemind-x-api.onrender.com/api/health` -> verify `status: "ok"`, `database_backend: "postgresql"`, `public_mode: true`.
2. Open `https://codemind-x.vercel.app`:
   - Confirm **Local PC** mode is hidden (`CLOUD PUBLIC` badge visible).
   - Click **Try GitHub Demo (pallets/click)** and verify Overview, Dependency Graph, Red-Line Fix & Copy, and AI Analyst work.
   - Click **Upload Repo** -> **Select Folder From Computer** or **Upload .ZIP Archive** and verify scanning works from a remote browser.
