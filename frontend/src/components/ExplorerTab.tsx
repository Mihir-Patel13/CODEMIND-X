import { useEffect, useState } from 'react'
import { Search, FileCode, ArrowUpDown, AlertCircle, Box, Braces } from 'lucide-react'
import { api } from '../lib/api'
import type { FileDetailResponse, FileOverview } from '../types/api'

interface ExplorerTabProps {
  scanId: string
  onOpenModalCode: (fileId: string, startLine?: number, endLine?: number) => void
}

export function ExplorerTab({ scanId, onOpenModalCode }: ExplorerTabProps) {
  const [files, setFiles] = useState<FileOverview[]>([])
  const [query, setQuery] = useState('')
  const [sortBy, setSortBy] = useState<'risk_score' | 'max_complexity' | 'sloc' | 'path'>('risk_score')
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null)
  const [detail, setDetail] = useState<FileDetailResponse | null>(null)
  const [loadingList, setLoadingList] = useState(false)
  const [loadingDetail, setLoadingDetail] = useState(false)

  useEffect(() => {
    let active = true
    setLoadingList(true)
    api
      .listFiles(scanId, query.trim() || undefined, sortBy)
      .then((res) => {
        if (!active) return
        setFiles(res)
        if (res.length > 0 && (!selectedFileId || !res.some((r) => r.id === selectedFileId))) {
          setSelectedFileId(res[0].id)
        }
      })
      .finally(() => active && setLoadingList(false))
    return () => {
      active = false
    }
  }, [scanId, query, sortBy])

  useEffect(() => {
    if (!selectedFileId) {
      setDetail(null)
      return
    }
    let active = true
    setLoadingDetail(true)
    api
      .getFileDetail(scanId, selectedFileId)
      .then((res) => active && setDetail(res))
      .finally(() => active && setLoadingDetail(false))
    return () => {
      active = false
    }
  }, [scanId, selectedFileId])

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Left: File Explorer List */}
      <div className="lg:col-span-5 animate-card-3d panel-3d cm-surface-card cm-border rounded-xl border flex flex-col h-[74vh]">
        <div className="border-b cm-border p-3.5 space-y-2.5">
          <div className="cm-surface-canvas cm-border flex items-center gap-2 rounded-lg border px-3 py-1.5">
            <Search className="h-4 w-4 text-zinc-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter Python modules or paths..."
              className="w-full bg-transparent text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
            />
          </div>
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span>{files.length} Python files</span>
            <div className="flex items-center gap-1.5">
              <ArrowUpDown className="h-3 w-3" />
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                className="cm-surface-canvas cm-border rounded border px-2 py-0.5 text-[11px] text-zinc-200 focus:outline-none"
              >
                <option value="risk_score">Sort: Risk Score</option>
                <option value="max_complexity">Sort: Max Complexity</option>
                <option value="sloc">Sort: SLOC</option>
                <option value="path">Sort: Path</option>
              </select>
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-zinc-900/70">
          {loadingList ? (
            <div className="p-6 text-center text-xs text-zinc-400">Loading modules...</div>
          ) : files.length === 0 ? (
            <div className="p-6 text-center text-xs text-zinc-500">No matching Python files.</div>
          ) : (
            files.map((f) => {
              const active = f.id === selectedFileId
              return (
                <button
                  key={f.id}
                  onClick={() => setSelectedFileId(f.id)}
                  className={`row-3d w-full text-left px-3.5 py-2.5 transition ${
                    active ? 'cm-tab-active border-l-2' : 'hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileCode className="h-3.5 w-3.5 cm-accent-text shrink-0" />
                      <span className="font-mono text-xs text-zinc-100 truncate">
                        {f.relative_path}
                      </span>
                    </div>
                    <span className="cm-accent-text font-mono text-[11px] shrink-0">
                      {f.risk_score}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-3 text-[11px] text-slate-400 pl-5">
                    <span>{f.sloc} SLOC</span>
                    <span>CC {f.max_complexity}</span>
                    <span>{f.function_count} fn · {f.class_count} cls</span>
                    {f.parse_error && (
                      <span className="text-rose-400 flex items-center gap-1">
                        <AlertCircle className="h-3 w-3" /> parse err
                      </span>
                    )}
                  </div>
                </button>
              )
            })
          )}
        </div>
      </div>

      {/* Right: AST & Structure Inspector */}
      <div
        className="lg:col-span-7 animate-card-3d panel-3d cm-surface-card cm-border rounded-xl border flex flex-col h-[74vh] overflow-hidden"
        style={{ animationDelay: '90ms' }}
      >
        {loadingDetail || !detail ? (
          <div className="flex flex-1 items-center justify-center text-xs text-zinc-400">
            {loadingDetail ? 'Loading module intelligence...' : 'Select a file to inspect.'}
          </div>
        ) : (
          <div className="flex flex-col h-full overflow-hidden">
            <div className="flex items-center justify-between border-b cm-border px-5 py-3.5">
              <div className="min-w-0">
                <div className="font-mono text-sm font-semibold text-zinc-100 truncate">
                  {detail.relative_path}
                </div>
                <div className="text-[11px] text-zinc-400 mt-0.5">
                  Module <span className="cm-accent-text font-mono">{detail.module_name}</span> · MI{' '}
                  {detail.maintainability_index} · In-degree {detail.in_degree} · Out-degree{' '}
                  {detail.out_degree}
                </div>
              </div>
              <button
                onClick={() => onOpenModalCode(detail.id)}
                className="btn-3d cm-accent-chip rounded-lg border px-3 py-1.5 text-xs font-medium shrink-0"
              >
                Open Full Source
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {/* Imports */}
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-2">
                  Imports ({detail.imports.length})
                </h4>
                {detail.imports.length === 0 ? (
                  <p className="text-xs text-zinc-500">No import statements found.</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {detail.imports.map((imp, idx) => (
                      <span
                        key={idx}
                        className="btn-3d cm-surface-canvas cm-border cm-accent-text rounded-md border px-2 py-1 font-mono text-[11px]"
                      >
                        {imp}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Symbols */}
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-2">
                  Classes & Functions ({detail.symbols.length})
                </h4>
                {detail.symbols.length === 0 ? (
                  <p className="text-xs text-zinc-500">No AST symbols extracted.</p>
                ) : (
                  <div className="space-y-2">
                    {detail.symbols.map((sym) => (
                      <div
                        key={sym.id}
                        onClick={() => onOpenModalCode(detail.id, sym.start_line, sym.end_line)}
                        className="row-3d cm-surface-panel cm-border cursor-pointer rounded-lg border p-3 transition"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            {sym.symbol_type === 'class' ? (
                              <Box className="h-3.5 w-3.5 cm-accent-text shrink-0" />
                            ) : (
                              <Braces className="h-3.5 w-3.5 cm-accent-text shrink-0" />
                            )}
                            <span className="font-mono text-xs font-semibold text-slate-100 truncate">
                              {sym.signature || sym.name}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                                sym.complexity >= 11
                                  ? 'bg-amber-500/20 text-amber-300'
                                  : 'bg-slate-800 text-slate-300'
                              }`}
                            >
                              CC {sym.complexity}
                            </span>
                            <span className="font-mono text-[11px] text-slate-400">
                              L{sym.start_line}–{sym.end_line}
                            </span>
                          </div>
                        </div>
                        {sym.docstring && (
                          <p className="mt-1.5 text-[11px] text-slate-400 line-clamp-2">
                            {sym.docstring}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
