import { useEffect, useRef, useState } from 'react'
import {
  BrainCircuit,
  FolderSearch,
  Github,
  Upload,
  Play,
  LayoutDashboard,
  FolderTree,
  GitFork,
  ShieldAlert,
  Bot,
  History,
  Loader2,
  Sparkles,
  Lock,
  FolderUp,
  FileArchive,
} from 'lucide-react'
import { api, getStoredAccessKey, setStoredAccessKey } from './lib/api'
import {
  buildFolderZipFromFileList,
  pickFolderZipViaDirectoryApi,
  supportsDirectoryPicker,
  type UploadFilterConfig,
} from './lib/folderPicker'
import type {
  FileDetailResponse,
  FileOverview,
  HealthResponse,
  ScanOverviewResponse,
  ScanSummary,
} from './types/api'
import { Tilt3D } from './components/Tilt3D'
import { DirectoryPickerModal } from './components/DirectoryPickerModal'
import { CodeViewerModal } from './components/CodeViewerModal'
import { OverviewTab } from './components/OverviewTab'
import { ExplorerTab } from './components/ExplorerTab'
import { DependencyGraphView } from './components/DependencyGraphView'
import { QualityRiskTab } from './components/QualityRiskTab'
import { AnalystTab } from './components/AnalystTab'

type TabKey = 'overview' | 'explorer' | 'graph' | 'quality' | 'analyst'
type SourceMode = 'local' | 'github' | 'upload'

const SKIPPED_UPLOAD_DIRS = new Set([
  '.git',
  'node_modules',
  '.venv',
  'venv',
  'env',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  'dist',
  'build',
  '.next',
  '.vercel',
  '.expo',
  '.cache',
  'coverage',
  'target',
])

const SKIPPED_UPLOAD_FILES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'poetry.lock',
  'uv.lock',
])

const ALLOWED_UPLOAD_EXTS = new Set([
  '.py',
  '.pyi',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.md',
  '.txt',
  '.toml',
  '.yaml',
  '.yml',
  '.json',
  '.ini',
  '.cfg',
  '.sql',
  '.css',
  '.html',
])

const UPLOAD_FILTER_CONFIG: UploadFilterConfig = {
  skippedDirs: SKIPPED_UPLOAD_DIRS,
  skippedFiles: SKIPPED_UPLOAD_FILES,
  allowedExts: ALLOWED_UPLOAD_EXTS,
}

export function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null)
  const [sourceMode, setSourceMode] = useState<SourceMode>('github')
  const [directoryPath, setDirectoryPath] = useState('')
  const [githubUrl, setGithubUrl] = useState('')
  const [githubBranch, setGithubBranch] = useState('')
  const [scans, setScans] = useState<ScanSummary[]>([])
  const [activeScan, setActiveScan] = useState<ScanOverviewResponse | null>(null)
  const [scanFiles, setScanFiles] = useState<FileOverview[]>([])
  const [activeTab, setActiveTab] = useState<TabKey>('overview')
  const [scanning, setScanning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [accessKeyInput, setAccessKeyInput] = useState(getStoredAccessKey())
  const [authBlocked, setAuthBlocked] = useState(false)

  const zipInputRef = useRef<HTMLInputElement | null>(null)
  const folderInputRef = useRef<HTMLInputElement | null>(null)

  const [modalFile, setModalFile] = useState<FileDetailResponse | null>(null)
  const [modalLoading, setModalLoading] = useState(false)
  const [highlightRange, setHighlightRange] = useState<{ start?: number; end?: number }>({})

  const loadScanData = async (scanId: string) => {
    const [ov, files] = await Promise.all([api.getScanOverview(scanId), api.listFiles(scanId)])
    setActiveScan(ov)
    setScanFiles(files)
    if (ov.source_type === 'github' && ov.source_url) {
      setSourceMode('github')
      setGithubUrl(ov.source_url)
      setGithubBranch(ov.branch ?? '')
    } else if (ov.source_type === 'upload') {
      setSourceMode('upload')
    } else {
      setSourceMode('local')
      setDirectoryPath(ov.root_path)
    }
  }

  const bootstrap = async () => {
    setError(null)
    try {
      const h = await api.getHealth()
      setHealth(h)
      if (h.public_mode) {
        setSourceMode('github')
      } else {
        setSourceMode('local')
      }

      const sList = await api.listScans()
      setAuthBlocked(false)
      setScans(sList)
      if (sList.length > 0) {
        await loadScanData(sList[0].id)
      } else if (!h.public_mode) {
        const browse = await api.browseDirs()
        if (browse.quick_locations.length > 0) {
          setDirectoryPath(browse.quick_locations[0].path)
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reach CodeMind X API'
      if (msg.includes('X-CodeMind-Key') || msg.includes('401')) {
        setAuthBlocked(true)
      } else {
        setError(msg)
      }
    }
  }

  useEffect(() => {
    void bootstrap()
  }, [])

  const applyNewScan = async (ov: ScanOverviewResponse) => {
    const [files, sList] = await Promise.all([api.listFiles(ov.id), api.listScans()])
    if (!health) {
      api.getHealth().then(setHealth).catch(() => undefined)
    }
    setActiveScan(ov)
    setScanFiles(files)
    setScans(sList)
  }

  const runLocalScan = async (targetPath: string) => {
    const cleanPath = targetPath.trim()
    if (!cleanPath || scanning) return
    setScanning(true)
    setError(null)
    try {
      const ov = await api.createScan(cleanPath)
      await applyNewScan(ov)
      setDirectoryPath(ov.root_path)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Scan failed')
    } finally {
      setScanning(false)
    }
  }

  const runGitHubScan = async (url: string, branch?: string) => {
    const cleanUrl = url.trim()
    if (!cleanUrl || scanning) return
    setScanning(true)
    setError(null)
    try {
      const ov = await api.createGitHubScan(cleanUrl, branch)
      await applyNewScan(ov)
      setGithubUrl(ov.source_url ?? cleanUrl)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'GitHub scan failed')
    } finally {
      setScanning(false)
    }
  }

  const reportError = (err: unknown, fallback: string) => {
    setError(err instanceof Error ? err.message : fallback)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const openFolderPicker = async () => {
    if (scanning) return
    if (supportsDirectoryPicker()) {
      try {
        setError(null)
        const { zipFile } = await pickFolderZipViaDirectoryApi(UPLOAD_FILTER_CONFIG, () => setScanning(true))
        setScanning(true)
        const ov = await api.createZipUploadScan(zipFile)
        await applyNewScan(ov)
        return
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return
        }
        if (err instanceof DOMException && (err.name === 'SecurityError' || err.name === 'NotAllowedError')) {
          if (folderInputRef.current) {
            folderInputRef.current.value = ''
            folderInputRef.current.click()
          }
          return
        }
        reportError(err, 'Folder upload scan failed')
        return
      } finally {
        setScanning(false)
      }
    }

    if (folderInputRef.current) {
      folderInputRef.current.value = ''
      folderInputRef.current.click()
    }
  }

  const openZipPicker = () => {
    if (zipInputRef.current) {
      zipInputRef.current.value = ''
      zipInputRef.current.click()
    }
  }

  const handleZipSelected = async (file: File | undefined) => {
    if (!file || scanning) return
    setScanning(true)
    setError(null)
    try {
      if (isPublic && file.size > 4_200_000) {
        throw new Error(
          'ZIP archive exceeds Vercel 4.2 MB upload limit. Exclude .venv/node_modules or use Upload Folder instead.',
        )
      }
      const ov = await api.createZipUploadScan(file)
      await applyNewScan(ov)
    } catch (err) {
      reportError(err, 'ZIP upload scan failed')
    } finally {
      setScanning(false)
      if (zipInputRef.current) zipInputRef.current.value = ''
    }
  }

  const handleFolderSelected = async (fileList: FileList | null) => {
    if (!fileList || scanning) return
    if (fileList.length === 0) {
      reportError(
        new Error(
          'Browser returned 0 files from that folder. Make sure it is not empty or an un-synced OneDrive folder, or use Upload .ZIP.',
        ),
        'Empty folder selection',
      )
      return
    }
    setScanning(true)
    setError(null)
    try {
      const zipFile = await buildFolderZipFromFileList(fileList, UPLOAD_FILTER_CONFIG)
      const ov = await api.createZipUploadScan(zipFile)
      await applyNewScan(ov)
    } catch (err) {
      reportError(err, 'Folder upload scan failed')
    } finally {
      setScanning(false)
      if (folderInputRef.current) folderInputRef.current.value = ''
    }
  }

  const handleQuickSelfScan = async () => {
    try {
      const browse = await api.browseDirs()
      if (browse.quick_locations.length > 0) {
        await runLocalScan(browse.quick_locations[0].path)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to locate workspace backend')
    }
  }

  const openFileModal = async (fileId: string, startLine?: number, endLine?: number) => {
    if (!activeScan) return
    setHighlightRange({ start: startLine, end: endLine })
    setModalLoading(true)
    setModalFile(null)
    try {
      const detail = await api.getFileDetail(activeScan.id, fileId)
      setModalFile(detail)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load file')
    } finally {
      setModalLoading(false)
    }
  }

  const isPublic = health ? Boolean(health.public_mode) : Boolean(import.meta.env.VITE_API_BASE_URL)
  const navItems: { key: TabKey; label: string; icon: typeof LayoutDashboard }[] = [
    { key: 'overview', label: 'Overview', icon: LayoutDashboard },
    { key: 'explorer', label: 'Code Explorer', icon: FolderTree },
    { key: 'graph', label: 'Dependency Graph', icon: GitFork },
    { key: 'quality', label: 'Quality & Risk', icon: ShieldAlert },
    { key: 'analyst', label: 'AI Analyst', icon: Bot },
  ]

  return (
    <div className="relative min-h-screen bg-[#08090f] text-slate-100 flex flex-col overflow-x-hidden">
      {/* Ambient 3D Space Grid & Floating Depth Orbs */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
        <div className="absolute -top-32 left-1/4 h-96 w-96 rounded-full bg-violet-600/10 blur-3xl orb-3d" />
        <div
          className="absolute top-1/3 -right-24 h-80 w-80 rounded-full bg-sky-500/10 blur-3xl orb-3d"
          style={{ animationDelay: '-5s' }}
        />
        <div className="absolute inset-x-0 top-0 h-[420px] bg-grid-3d opacity-70" />
      </div>

      {/* Hidden file inputs for remote folder/ZIP uploads */}
      <input
        ref={zipInputRef}
        type="file"
        accept=".zip"
        className="hidden"
        onChange={(e) => void handleZipSelected(e.target.files?.[0])}
      />
      <input
        ref={folderInputRef}
        type="file"
        className="hidden"
        {...({ webkitdirectory: '', directory: '', multiple: true } as Record<string, unknown>)}
        onChange={(e) => void handleFolderSelected(e.target.files)}
      />

      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-[#1f2336] bg-[#0b0d16]/95 backdrop-blur-md">
        <div className="mx-auto max-w-[1440px] px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-4">
          {/* Brand */}
          <div className="flex items-center gap-3">
            <div className="brand-cube-3d flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-violet-600 to-sky-500 shadow-lg shadow-violet-600/25">
              <BrainCircuit className="h-5 w-5 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight text-white">CodeMind X</h1>
                <span className="rounded-md border border-violet-500/30 bg-violet-500/10 px-1.5 py-0.5 font-mono text-[10px] text-violet-300">
                  {isPublic ? 'CLOUD PUBLIC' : 'LOCAL + GITHUB'}
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                AST · Radon · NetworkX · Grounded Repository Intelligence
              </p>
            </div>
          </div>

          {/* Unified Source Scanner Bar */}
          <div className="flex flex-1 min-w-0 flex-wrap items-center gap-2 max-w-full xl:max-w-3xl">
            <div className="flex rounded-lg border border-[#24283d] bg-[#08090f] p-0.5 shrink-0">
              {!isPublic && (
                <button
                  type="button"
                  onClick={() => setSourceMode('local')}
                  className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                    sourceMode === 'local'
                      ? 'bg-violet-600/30 text-violet-200 border border-violet-500/40'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <FolderSearch className="h-3.5 w-3.5" />
                  Local PC
                </button>
              )}
              <button
                type="button"
                onClick={() => setSourceMode('github')}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                  sourceMode === 'github'
                    ? 'bg-sky-600/30 text-sky-200 border border-sky-500/40'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Github className="h-3.5 w-3.5" />
                GitHub
              </button>
              <button
                type="button"
                onClick={() => setSourceMode('upload')}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                  sourceMode === 'upload'
                    ? 'bg-emerald-600/30 text-emerald-200 border border-emerald-500/40'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Upload className="h-3.5 w-3.5" />
                Upload Repo
              </button>
            </div>

            {sourceMode === 'local' && !isPublic ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  void runLocalScan(directoryPath)
                }}
                className="flex flex-1 items-center gap-2"
              >
                <div className="flex flex-1 items-center gap-2 rounded-lg border border-[#24283d] bg-[#08090f] px-3 py-1.5 focus-within:border-violet-500">
                  <input
                    value={directoryPath}
                    onChange={(e) => setDirectoryPath(e.target.value)}
                    placeholder="Paste any PC folder path (e.g. C:\projects\my-app)..."
                    className="w-full bg-transparent font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setPickerOpen(true)}
                    className="rounded border border-[#2a2f47] bg-[#141726] px-2.5 py-0.5 text-[11px] text-slate-200 hover:border-sky-500/50 hover:text-white shrink-0"
                  >
                    Browse PC
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={scanning || !directoryPath.trim()}
                  className="flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-violet-600 to-sky-600 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-violet-600/20 disabled:opacity-50 hover:opacity-95 shrink-0"
                >
                  {scanning ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  {scanning ? 'Scanning...' : 'Scan Folder'}
                </button>
              </form>
            ) : sourceMode === 'upload' ? (
              <div className="flex flex-1 items-center gap-2">
                <button
                  type="button"
                  disabled={scanning}
                  onClick={openFolderPicker}
                  className="btn-3d flex flex-1 items-center justify-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50"
                >
                  {scanning ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <FolderUp className="h-3.5 w-3.5" />
                  )}
                  Select Folder From Computer
                </button>
                <button
                  type="button"
                  disabled={scanning}
                  onClick={openZipPicker}
                  className="btn-3d flex flex-1 items-center justify-center gap-2 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs font-semibold text-sky-200 hover:bg-sky-500/20 disabled:opacity-50"
                >
                  <FileArchive className="h-3.5 w-3.5" />
                  Upload .ZIP Archive
                </button>
              </div>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  void runGitHubScan(githubUrl, githubBranch)
                }}
                className="flex flex-1 min-w-0 flex-wrap items-center gap-2"
              >
                <input
                  value={githubUrl}
                  onChange={(e) => setGithubUrl(e.target.value)}
                  placeholder="https://github.com/owner/repo or owner/repo"
                  className="min-w-[170px] flex-1 rounded-lg border border-[#24283d] bg-[#08090f] px-3 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                />
                <input
                  value={githubBranch}
                  onChange={(e) => setGithubBranch(e.target.value)}
                  placeholder="branch (opt)"
                  className="w-24 shrink-0 rounded-lg border border-[#24283d] bg-[#08090f] px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={scanning || !githubUrl.trim()}
                  className="btn-3d flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-sky-600 to-violet-600 px-3.5 py-2 text-xs font-semibold text-white shadow-lg shadow-sky-600/20 disabled:opacity-50 hover:opacity-95 shrink-0"
                >
                  {scanning ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Github className="h-3.5 w-3.5" />
                  )}
                  {scanning ? 'Scanning...' : 'Scan GitHub'}
                </button>
                <button
                  type="button"
                  disabled={scanning}
                  onClick={openFolderPicker}
                  title="Pick any folder directly from your computer"
                  className="btn-3d flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50 shrink-0"
                >
                  {scanning ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <FolderUp className="h-3.5 w-3.5" />
                  )}
                  {scanning ? 'Uploading...' : 'Upload Folder'}
                </button>
              </form>
            )}
          </div>

          {/* Status & History */}
          <div className="flex items-center gap-3">
            {scans.length > 0 && (
              <div className="flex items-center gap-1.5">
                <History className="h-3.5 w-3.5 text-slate-400" />
                <select
                  value={activeScan?.id ?? ''}
                  onChange={(e) => void loadScanData(e.target.value)}
                  className="max-w-[200px] rounded-lg border border-[#24283d] bg-[#10121c] px-2.5 py-1.5 text-xs text-slate-200"
                >
                  {scans.map((s) => (
                    <option key={s.id} value={s.id}>
                      [{s.source_type === 'github' ? 'GH' : s.source_type === 'upload' ? 'UP' : 'PC'}]{' '}
                      {s.repo_name} ({s.python_files_count} py)
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="hidden xl:flex items-center gap-1.5 rounded-full border border-[#23283d] bg-[#10121c] px-3 py-1 text-[11px]">
              <span
                className={`h-2 w-2 rounded-full ${
                  health?.database_connected ? 'bg-emerald-400' : 'bg-rose-400'
                }`}
              />
              <span className="text-slate-300">
                {health?.llm_mode === 'offline_grounded'
                  ? 'Grounded Static Mode'
                  : `AI: ${health?.llm_mode ?? '...'}`}
              </span>
            </div>
          </div>
        </div>

        {/* Navigation Tabs + Active Repo Banner */}
        {activeScan && (
          <div className="mx-auto max-w-[1440px] px-4 sm:px-6 flex flex-wrap items-center justify-between gap-2 border-t border-[#171a29]">
            <div className="flex items-center gap-1 overflow-x-auto">
              {navItems.map((item) => {
                const Icon = item.icon
                const isActive = activeTab === item.key
                return (
                  <button
                    key={item.key}
                    onClick={() => setActiveTab(item.key)}
                    className={`btn-3d flex items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-medium whitespace-nowrap transition ${
                      isActive
                        ? 'border-violet-400 text-white bg-violet-500/10'
                        : 'border-transparent text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Icon className={`h-3.5 w-3.5 ${isActive ? 'text-sky-400' : ''}`} />
                    {item.label}
                  </button>
                )
              })}
            </div>
            <div className="hidden md:flex items-center gap-2 text-[11px] font-mono text-slate-400 py-1">
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                  activeScan.source_type === 'github'
                    ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                    : activeScan.source_type === 'upload'
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      : 'bg-violet-500/15 text-violet-300 border border-violet-500/30'
                }`}
              >
                {activeScan.source_type.toUpperCase()}
              </span>
              <span className="text-slate-200">{activeScan.repo_name}</span>
              {activeScan.branch && <span className="text-slate-500">@{activeScan.branch}</span>}
              {activeScan.commit_sha && (
                <span className="text-slate-500">({activeScan.commit_sha.slice(0, 7)})</span>
              )}
            </div>
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="relative z-10 mx-auto w-full max-w-[1440px] flex-1 px-4 sm:px-6 py-6">
        {authBlocked && (
          <div className="mx-auto max-w-md mt-10 rounded-2xl border border-violet-500/35 bg-[#10121c] p-6 space-y-4">
            <div className="flex items-center gap-2.5 text-sm font-semibold text-white">
              <Lock className="h-4 w-4 text-violet-400" />
              Workspace Access Key Required
            </div>
            <p className="text-xs text-slate-400">
              This CodeMind X deployment is protected by an access key. Enter your key to unlock scanning and repository analysis.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault()
                setStoredAccessKey(accessKeyInput)
                void bootstrap()
              }}
              className="flex gap-2"
            >
              <input
                type="password"
                value={accessKeyInput}
                onChange={(e) => setAccessKeyInput(e.target.value)}
                placeholder="Enter X-CodeMind-Key..."
                className="flex-1 rounded-lg border border-[#24283d] bg-[#08090f] px-3 py-2 text-xs text-white"
              />
              <button
                type="submit"
                className="rounded-lg bg-gradient-to-r from-violet-600 to-sky-600 px-4 py-2 text-xs font-semibold text-white"
              >
                Unlock
              </button>
            </form>
          </div>
        )}

        {error && (
          <div className="mb-5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            {error}
          </div>
        )}

        {!authBlocked && !activeScan ? (
          <div className="mx-auto max-w-2xl mt-12">
            <Tilt3D intensity={5} className="rounded-2xl border border-[#1f2336] bg-[#10121c]/90 p-8 text-center shadow-2xl panel-3d">
              <div className="relative mx-auto mb-5 flex h-20 w-20 items-center justify-center preserve-3d">
                <div className="hero-orbit-ring absolute inset-0 rounded-full border border-sky-400/40 shadow-[0_0_18px_rgba(56,189,248,0.25)]" />
                <div className="hero-orbit-ring-reverse absolute inset-1 rounded-full border border-violet-400/40" />
                <div className="brand-cube-3d flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-600/40 to-sky-500/40 border border-violet-500/40">
                  <BrainCircuit className="h-7 w-7 text-sky-300" />
                </div>
              </div>
              <h2 className="text-lg font-bold text-white">
                Analyze Any GitHub Repository or Uploaded Project
              </h2>
              <p className="mt-2 text-xs leading-relaxed text-slate-400">
                Scan any public <strong className="text-sky-300">GitHub repository</strong> or upload a project <strong className="text-emerald-300">folder / .ZIP</strong> straight from your browser. CodeMind X performs non-executing AST parsing, Radon complexity, NetworkX dependency graphing, red-line heuristic fixes, and grounded Q&amp;A.
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-3">
                {!isPublic && (
                  <button
                    onClick={() => void handleQuickSelfScan()}
                    disabled={scanning}
                    className="btn-3d flex items-center gap-2 rounded-lg bg-gradient-to-r from-violet-600 to-sky-600 px-4 py-2 text-xs font-semibold text-white hover:opacity-95"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Scan CodeMind X Backend (Demo)
                  </button>
                )}
                <button
                  onClick={() => {
                    setSourceMode('github')
                    void runGitHubScan('https://github.com/pallets/click')
                  }}
                  disabled={scanning}
                  className="btn-3d flex items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 px-4 py-2 text-xs font-medium text-sky-300 hover:bg-sky-500/20"
                >
                  <Github className="h-3.5 w-3.5" />
                  Try GitHub Demo (pallets/click)
                </button>
                <button
                  onClick={openFolderPicker}
                  disabled={scanning}
                  className="btn-3d flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2 text-xs font-medium text-emerald-200 hover:bg-emerald-500/20"
                >
                  <FolderUp className="h-3.5 w-3.5" />
                  Upload Local Folder
                </button>
                <button
                  onClick={openZipPicker}
                  disabled={scanning}
                  className="btn-3d flex items-center gap-1.5 rounded-lg border border-[#2a2f47] bg-[#161927] px-4 py-2 text-xs font-medium text-slate-200 hover:bg-[#1d2133]"
                >
                  <FileArchive className="h-3.5 w-3.5" />
                  Upload .ZIP
                </button>
              </div>
            </Tilt3D>
          </div>
        ) : (
          !authBlocked &&
          activeScan && (
            <div key={`${activeScan.id}-${activeTab}`} className="animate-tab-3d perspective-1400">
              {activeTab === 'overview' && (
                <OverviewTab
                  overview={activeScan}
                  onOpenFile={openFileModal}
                  onNavigateTab={setActiveTab}
                />
              )}
              {activeTab === 'explorer' && (
                <ExplorerTab scanId={activeScan.id} onOpenModalCode={openFileModal} />
              )}
              {activeTab === 'graph' && (
                <DependencyGraphView scanId={activeScan.id} onOpenFile={openFileModal} />
              )}
              {activeTab === 'quality' && (
                <QualityRiskTab
                  scanId={activeScan.id}
                  files={scanFiles}
                  onOpenFile={openFileModal}
                />
              )}
              {activeTab === 'analyst' && (
                <AnalystTab
                  scanId={activeScan.id}
                  llmMode={health?.llm_mode ?? 'offline_grounded'}
                  files={scanFiles}
                  onOpenFile={openFileModal}
                />
              )}
            </div>
          )
        )}
      </main>

      {!isPublic && (
        <DirectoryPickerModal
          open={pickerOpen}
          initialPath={directoryPath}
          onClose={() => setPickerOpen(false)}
          onSelect={(path) => {
            setPickerOpen(false)
            setSourceMode('local')
            setDirectoryPath(path)
            void runLocalScan(path)
          }}
        />
      )}

      <CodeViewerModal
        scanId={activeScan?.id ?? ''}
        file={modalFile}
        loading={modalLoading}
        highlightStart={highlightRange.start}
        highlightEnd={highlightRange.end}
        onClose={() => {
          setModalFile(null)
          setModalLoading(false)
        }}
        onAppliedToDisk={() => {
          if (activeScan && activeScan.source_type === 'local' && !isPublic) {
            void runLocalScan(activeScan.root_path)
          }
        }}
      />
    </div>
  )
}

export default App
