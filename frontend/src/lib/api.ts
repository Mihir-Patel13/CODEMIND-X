import type {
  ApplyFixResponse,
  AskQuestionResponse,
  DependencyGraphResponse,
  DirectoryBrowseResponse,
  FileDetailResponse,
  FileOverview,
  FindingSummary,
  FixFindingResponse,
  HealthResponse,
  ScanOverviewResponse,
  ScanSummary,
  UploadedFileItem,
} from '../types/api'

const ENV_API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim().replace(/\/$/, '')
const API_BASE = ENV_API_BASE || '/api'
const FALLBACK_BASES = ENV_API_BASE ? [] : ['http://127.0.0.1:8000/api', 'http://localhost:8000/api']

const ACCESS_KEY_STORAGE = 'codemind_access_key'

export function getStoredAccessKey(): string {
  try {
    return window.sessionStorage.getItem(ACCESS_KEY_STORAGE) ?? ''
  } catch {
    return ''
  }
}

export function setStoredAccessKey(key: string): void {
  try {
    if (key.trim()) {
      window.sessionStorage.setItem(ACCESS_KEY_STORAGE, key.trim())
    } else {
      window.sessionStorage.removeItem(ACCESS_KEY_STORAGE)
    }
  } catch {
    // ignore storage restrictions
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function fetchWithFallback(url: string, init?: RequestInit, isMultipart = false): Promise<Response> {
  const accessKey = getStoredAccessKey()
  const baseHeaders: Record<string, string> = {}
  if (!isMultipart) {
    baseHeaders['Content-Type'] = 'application/json'
  }
  if (accessKey) {
    baseHeaders['X-CodeMind-Key'] = accessKey
  }

  const options: RequestInit = {
    ...init,
    headers: {
      ...baseHeaders,
      ...(init?.headers ?? {}),
    },
  }

  const candidates =
    FALLBACK_BASES.length > 0
      ? [`${API_BASE}${url}`, `${API_BASE}${url}`, ...FALLBACK_BASES.map((b) => `${b}${url}`)]
      : [`${API_BASE}${url}`, `${API_BASE}${url}`]

  let lastNetworkError: unknown = null
  for (let i = 0; i < candidates.length; i++) {
    try {
      return await fetch(candidates[i], options)
    } catch (err) {
      lastNetworkError = err
      if (i === 0) {
        await sleep(450)
      }
    }
  }

  const msg = lastNetworkError instanceof Error ? lastNetworkError.message : 'Network error'
  throw new Error(
    ENV_API_BASE
      ? `Unable to reach CodeMind X API at ${ENV_API_BASE} (${msg}).`
      : `Unable to reach CodeMind X backend on port 8000 (${msg}). Make sure both backend and frontend are running (double-click start.bat).`,
  )
}

async function requestJson<T>(url: string, init?: RequestInit, isMultipart = false): Promise<T> {
  const res = await fetchWithFallback(url, init, isMultipart)
  if (!res.ok) {
    let detail = `Request failed (${res.status})`
    try {
      const body = await res.json()
      if (body?.detail) {
        detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
      }
    } catch {
      // ignore non-json error body
    }
    throw new Error(detail)
  }
  return res.json() as Promise<T>
}

export const api = {
  getHealth: () => requestJson<HealthResponse>('/health'),

  browseDirs: (path?: string) =>
    requestJson<DirectoryBrowseResponse>(
      path ? `/browse-dirs?path=${encodeURIComponent(path)}` : '/browse-dirs',
    ),

  createScan: (directory_path: string) =>
    requestJson<ScanOverviewResponse>('/scans', {
      method: 'POST',
      body: JSON.stringify({ directory_path }),
    }),

  createGitHubScan: (repo_url: string, branch?: string) =>
    requestJson<ScanOverviewResponse>('/scans/github', {
      method: 'POST',
      body: JSON.stringify({
        repo_url,
        branch: branch?.trim() ? branch.trim() : null,
      }),
    }),

  createZipUploadScan: (file: File) => {
    const form = new FormData()
    form.append('file', file)
    return requestJson<ScanOverviewResponse>(
      '/scans/upload-zip',
      {
        method: 'POST',
        body: form,
      },
      true,
    )
  },

  createFolderUploadScan: (repo_name: string, files: UploadedFileItem[]) =>
    requestJson<ScanOverviewResponse>('/scans/upload-files', {
      method: 'POST',
      body: JSON.stringify({ repo_name, files }),
    }),

  listScans: () => requestJson<ScanSummary[]>('/scans'),

  getScanOverview: (scanId: string) => requestJson<ScanOverviewResponse>(`/scans/${scanId}`),

  listFiles: (scanId: string, q?: string, sortBy = 'risk_score') => {
    const params = new URLSearchParams({ sort_by: sortBy })
    if (q) params.set('q', q)
    return requestJson<FileOverview[]>(`/scans/${scanId}/files?${params.toString()}`)
  },

  getFileDetail: (scanId: string, fileId: string) =>
    requestJson<FileDetailResponse>(`/scans/${scanId}/files/${fileId}`),

  getGraph: (scanId: string, includeExternal = false) =>
    requestJson<DependencyGraphResponse>(
      `/scans/${scanId}/graph?include_external=${includeExternal ? 'true' : 'false'}`,
    ),

  listFindings: (scanId: string, severity = 'all', category = 'all') =>
    requestJson<FindingSummary[]>(
      `/scans/${scanId}/findings?severity=${encodeURIComponent(severity)}&category=${encodeURIComponent(category)}`,
    ),

  askQuestion: (scanId: string, question: string, preferOffline = false) =>
    requestJson<AskQuestionResponse>(`/scans/${scanId}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question, prefer_offline: preferOffline }),
    }),

  getQaHistory: (scanId: string) =>
    requestJson<AskQuestionResponse[]>(`/scans/${scanId}/qa-history`),

  fixFinding: (scanId: string, fileId: string, findingId: string) =>
    requestJson<FixFindingResponse>(`/scans/${scanId}/files/${fileId}/fix`, {
      method: 'POST',
      body: JSON.stringify({ finding_id: findingId }),
    }),

  applyFixToDisk: (scanId: string, fileId: string, fixedFullContent: string) =>
    requestJson<ApplyFixResponse>(`/scans/${scanId}/files/${fileId}/apply-fix`, {
      method: 'POST',
      body: JSON.stringify({ fixed_full_content: fixedFullContent }),
    }),
}
