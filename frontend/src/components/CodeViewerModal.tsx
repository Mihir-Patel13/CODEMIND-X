import { useEffect, useMemo, useRef, useState } from 'react'
import {
  X,
  AlertTriangle,
  Code2,
  ShieldAlert,
  Cpu,
  Wand2,
  Copy,
  Check,
  Save,
  Loader2,
  Eye,
} from 'lucide-react'
import { api } from '../lib/api'
import type { FileDetailResponse, FindingSummary, FixFindingResponse } from '../types/api'

interface CodeViewerModalProps {
  scanId: string
  file: FileDetailResponse | null
  highlightStart?: number
  highlightEnd?: number
  loading?: boolean
  onClose: () => void
  onAppliedToDisk?: () => void
}

export function CodeViewerModal({
  scanId,
  file,
  highlightStart,
  highlightEnd,
  loading,
  onClose,
  onAppliedToDisk,
}: CodeViewerModalProps) {
  const targetLineRef = useRef<HTMLDivElement | null>(null)
  const [activeFix, setActiveFix] = useState<FixFindingResponse | null>(null)
  const [fixingId, setFixingId] = useState<string | null>(null)
  const [fixError, setFixError] = useState<string | null>(null)
  const [copiedKey, setCopiedKey] = useState<'snippet' | 'full' | null>(null)
  const [previewFixedFile, setPreviewFixedFile] = useState(false)
  const [savingDisk, setSavingDisk] = useState(false)
  const [saveMessage, setSaveMessage] = useState<string | null>(null)

  useEffect(() => {
    setActiveFix(null)
    setFixingId(null)
    setFixError(null)
    setCopiedKey(null)
    setPreviewFixedFile(false)
    setSaveMessage(null)
  }, [file?.id])

  useEffect(() => {
    if (file && highlightStart && targetLineRef.current) {
      targetLineRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }, [file, highlightStart])

  const displayedContent = useMemo(() => {
    if (!file) return ''
    if (previewFixedFile && activeFix) {
      return activeFix.fixed_full_content
    }
    return file.content
  }, [file, previewFixedFile, activeFix])

  const lines = useMemo(
    () => (displayedContent ? displayedContent.split(/\r?\n/) : []),
    [displayedContent],
  )

  // Map each 1-indexed line number to any heuristic findings covering that line
  const findingsByLine = useMemo(() => {
    const map = new Map<number, FindingSummary[]>()
    if (!file || previewFixedFile) return map
    for (const fnd of file.findings) {
      for (let ln = fnd.start_line; ln <= fnd.end_line; ln++) {
        const list = map.get(ln) ?? []
        list.push(fnd)
        map.set(ln, list)
      }
    }
    return map
  }, [file, previewFixedFile])

  // Map start_line -> findings starting at that exact line (to render inline Fix chip once per finding)
  const findingsStartingAtLine = useMemo(() => {
    const map = new Map<number, FindingSummary[]>()
    if (!file || previewFixedFile) return map
    for (const fnd of file.findings) {
      const list = map.get(fnd.start_line) ?? []
      list.push(fnd)
      map.set(fnd.start_line, list)
    }
    return map
  }, [file, previewFixedFile])

  const handleGenerateFix = async (finding: FindingSummary) => {
    if (!file) return
    setFixingId(finding.id)
    setFixError(null)
    setSaveMessage(null)
    try {
      const res = await api.fixFinding(scanId, file.id, finding.id)
      setActiveFix(res)
      setPreviewFixedFile(false)
    } catch (err) {
      setFixError(err instanceof Error ? err.message : 'Unable to generate fix')
    } finally {
      setFixingId(null)
    }
  }

  const handleCopy = async (text: string, key: 'snippet' | 'full') => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedKey(key)
      setTimeout(() => setCopiedKey(null), 2200)
    } catch {
      setFixError('Clipboard permission denied in browser; select and copy manually.')
    }
  }

  const handleApplyToDisk = async () => {
    if (!file || !activeFix) return
    setSavingDisk(true)
    setFixError(null)
    try {
      const res = await api.applyFixToDisk(scanId, file.id, activeFix.fixed_full_content)
      setSaveMessage(res.message)
      setPreviewFixedFile(true)
      onAppliedToDisk?.()
    } catch (err) {
      setFixError(err instanceof Error ? err.message : 'Failed to save fix to disk')
    } finally {
      setSavingDisk(false)
    }
  }

  if (!file && !loading) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 perspective-1400">
      <div className="animate-modal-3d panel-3d flex h-[88vh] w-full max-w-7xl flex-col rounded-xl border border-[#24283d] bg-[#0b0d16] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1f2336] bg-[#10121c] px-5 py-3.5">
          <div className="flex items-center gap-3 min-w-0">
            <Code2 className="h-5 w-5 text-sky-400 shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-mono text-sm font-semibold text-slate-100 truncate">
                  {file?.relative_path ?? 'Loading file...'}
                </span>
                {file && file.findings.length > 0 && (
                  <span className="rounded-full border border-rose-500/45 bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-300">
                    {file.findings.length} Red-Lined Risk Issue{file.findings.length > 1 ? 's' : ''}
                  </span>
                )}
                {activeFix && previewFixedFile && (
                  <span className="rounded-full border border-emerald-500/45 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                    Fixed Preview Active
                  </span>
                )}
              </div>
              {file && (
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400 mt-0.5">
                  <span>{file.sloc} SLOC</span>
                  <span>Max CC: {file.max_complexity}</span>
                  <span>MI: {file.maintainability_index}</span>
                  <span className="text-violet-300">
                    Heuristic Risk: {file.risk_score}/100 ({file.risk_tier.toUpperCase()})
                  </span>
                </div>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {activeFix && (
              <button
                onClick={() => setPreviewFixedFile((p) => !p)}
                className={`btn-3d flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                  previewFixedFile
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                    : 'border-[#272c44] bg-[#141726] text-slate-300 hover:text-white'
                }`}
              >
                <Eye className="h-3.5 w-3.5" />
                {previewFixedFile ? 'Showing Fixed Code' : 'Preview Fixed File'}
              </button>
            )}
            <button
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        {loading || !file ? (
          <div className="flex flex-1 items-center justify-center text-sm text-slate-400">
            Loading file details...
          </div>
        ) : (
          <div className="grid flex-1 grid-cols-1 lg:grid-cols-12 overflow-hidden">
            {/* Code Panel */}
            <div className="lg:col-span-7 overflow-auto border-r border-[#1f2336] bg-[#08090f] p-3 font-mono text-xs">
              {file.parse_error && (
                <div className="mb-3 flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-rose-200">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>{file.parse_error}</span>
                </div>
              )}

              {lines.map((lineText, idx) => {
                const ln = idx + 1
                const lineFindings = findingsByLine.get(ln) ?? []
                const startFindings = findingsStartingAtLine.get(ln) ?? []
                const hasRedRisk = lineFindings.length > 0
                const inCitationRange =
                  highlightStart !== undefined &&
                  ln >= highlightStart &&
                  ln <= (highlightEnd ?? highlightStart)
                const isFixedTargetLine =
                  previewFixedFile &&
                  activeFix &&
                  ln >= activeFix.start_line &&
                  ln < activeFix.start_line + activeFix.fixed_snippet.split('\n').length

                return (
                  <div key={ln} ref={ln === highlightStart ? targetLineRef : undefined}>
                    {/* Inline Red Diagnostic Banner right above flagged start line */}
                    {startFindings.map((sf) => (
                      <div
                        key={sf.id}
                        className="my-1 ml-10 flex flex-wrap items-center justify-between gap-2 rounded-md border border-rose-500/40 bg-rose-950/50 px-2.5 py-1 text-[11px] font-sans"
                      >
                        <div className="flex items-center gap-2 text-rose-200 min-w-0">
                          <AlertTriangle className="h-3.5 w-3.5 text-rose-400 shrink-0" />
                          <span className="font-mono font-semibold text-rose-300">{sf.rule_id}</span>
                          <span className="truncate">{sf.message}</span>
                        </div>
                        <button
                          onClick={() => void handleGenerateFix(sf)}
                          disabled={fixingId === sf.id}
                          className="btn-3d flex items-center gap-1 rounded bg-gradient-to-r from-rose-600 to-violet-600 px-2.5 py-0.5 text-[11px] font-semibold text-white hover:opacity-95 shrink-0"
                        >
                          {fixingId === sf.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Wand2 className="h-3 w-3" />
                          )}
                          {fixingId === sf.id ? 'Fixing...' : 'Fix'}
                        </button>
                      </div>
                    ))}

                    <div
                      className={`flex gap-3 px-2 py-0.5 rounded ${
                        isFixedTargetLine
                          ? 'border-l-4 border-emerald-500 bg-emerald-500/15'
                          : hasRedRisk
                            ? 'border-l-4 border-rose-500 bg-rose-500/15'
                            : inCitationRange
                              ? 'border-l-2 border-violet-400 bg-violet-500/20'
                              : 'hover:bg-[#131624]'
                      }`}
                    >
                      <span
                        className={`w-10 shrink-0 select-none text-right ${
                          hasRedRisk
                            ? 'font-bold text-rose-400'
                            : isFixedTargetLine
                              ? 'font-bold text-emerald-400'
                              : 'text-slate-500'
                        }`}
                      >
                        {ln}
                      </span>
                      <pre
                        className={`whitespace-pre-wrap break-all ${
                          hasRedRisk
                            ? 'text-rose-100 underline decoration-rose-500 decoration-wavy decoration-1 underline-offset-4'
                            : isFixedTargetLine
                              ? 'text-emerald-100'
                              : 'text-slate-200'
                        }`}
                      >
                        {lineText || ' '}
                      </pre>
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Right Sidebar: Fix Panel + Findings + Risk Breakdown */}
            <div className="lg:col-span-5 overflow-y-auto bg-[#0d0f19] p-4 space-y-5">
              {fixError && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                  {fixError}
                </div>
              )}

              {/* Active Fix & Copy Card */}
              {activeFix && (
                <div className="rounded-xl border border-emerald-500/40 bg-[#0b1318] p-4 space-y-3 shadow-lg">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Wand2 className="h-4 w-4 text-emerald-400" />
                      <span className="text-xs font-bold text-emerald-300">
                        Generated Fix · {activeFix.rule_id}
                      </span>
                    </div>
                    <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                      {activeFix.fix_mode}
                    </span>
                  </div>

                  <p className="text-xs text-slate-300 leading-relaxed">{activeFix.explanation}</p>

                  {/* Before / After Diff */}
                  <div className="space-y-2 rounded-lg border border-[#1f2638] bg-[#07090e] p-2.5 font-mono text-[11px] overflow-x-auto">
                    <div className="text-[10px] uppercase tracking-wider text-rose-400 font-sans font-semibold">
                      - Original (L{activeFix.start_line}–{activeFix.end_line})
                    </div>
                    <pre className="text-rose-200/90 bg-rose-500/10 rounded p-2 whitespace-pre-wrap">
                      {activeFix.original_snippet}
                    </pre>
                    <div className="text-[10px] uppercase tracking-wider text-emerald-400 font-sans font-semibold">
                      + Fixed Replacement
                    </div>
                    <pre className="text-emerald-200 bg-emerald-500/10 rounded p-2 whitespace-pre-wrap">
                      {activeFix.fixed_snippet}
                    </pre>
                  </div>

                  {/* Copy & Apply Actions */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => void handleCopy(activeFix.fixed_snippet, 'snippet')}
                      className="flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-emerald-600 to-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:opacity-95"
                    >
                      {copiedKey === 'snippet' ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedKey === 'snippet' ? 'Copied Fix!' : 'Copy Fixed Code'}
                    </button>

                    <button
                      onClick={() => void handleCopy(activeFix.fixed_full_content, 'full')}
                      className="flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-xs font-medium text-sky-300 hover:bg-sky-500/20"
                    >
                      {copiedKey === 'full' ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedKey === 'full' ? 'Copied Full File!' : 'Copy Full Fixed File'}
                    </button>

                    {activeFix.can_apply_to_disk && (
                      <button
                        onClick={() => void handleApplyToDisk()}
                        disabled={savingDisk}
                        className="flex items-center gap-1.5 rounded-lg border border-violet-500/40 bg-violet-500/15 px-3 py-1.5 text-xs font-medium text-violet-200 hover:bg-violet-500/25 disabled:opacity-50"
                      >
                        <Save className="h-3.5 w-3.5" />
                        {savingDisk ? 'Saving...' : 'Save to Disk'}
                      </button>
                    )}
                  </div>

                  {saveMessage && (
                    <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-200">
                      {saveMessage}
                    </div>
                  )}
                </div>
              )}

              {/* Red-Lined Heuristic Findings List with Fix buttons */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <div className="text-xs font-semibold uppercase tracking-wider text-rose-400">
                    Red-Lined Heuristic Issues ({file.findings.length})
                  </div>
                </div>
                {file.findings.length === 0 ? (
                  <div className="rounded-lg border border-[#1f2336] bg-[#121524] p-3 text-xs text-slate-400">
                    No red-lined heuristic findings in this file.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {file.findings.map((fnd) => (
                      <div
                        key={fnd.id}
                        className={`rounded-lg border p-3 text-xs transition ${
                          activeFix?.finding_id === fnd.id
                            ? 'border-emerald-500/50 bg-emerald-500/5'
                            : 'border-rose-500/35 bg-rose-500/5'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="h-2 w-2 rounded-full bg-rose-500" />
                            <span className="font-mono text-[11px] font-semibold text-rose-300">
                              {fnd.rule_id}
                            </span>
                            <span className="font-mono text-[11px] text-slate-400">
                              L{fnd.start_line}–{fnd.end_line}
                            </span>
                          </div>
                          <button
                            onClick={() => void handleGenerateFix(fnd)}
                            disabled={fixingId === fnd.id}
                            className="flex items-center gap-1 rounded-md bg-gradient-to-r from-rose-600 to-violet-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:opacity-95 disabled:opacity-50"
                          >
                            {fixingId === fnd.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Wand2 className="h-3 w-3" />
                            )}
                            {fixingId === fnd.id ? 'Fixing...' : 'Fix'}
                          </button>
                        </div>
                        <p className="mt-1.5 text-slate-200">{fnd.message}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Risk Factors */}
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-violet-300 mb-2">
                  <ShieldAlert className="h-4 w-4" />
                  Heuristic Risk Breakdown
                </div>
                <div className="space-y-2">
                  {file.risk_breakdown.map((rf) => (
                    <div key={rf.factor} className="rounded-lg border border-[#1f2336] bg-[#121524] p-2.5">
                      <div className="flex justify-between text-xs font-medium text-slate-200">
                        <span>{rf.factor}</span>
                        <span className="font-mono text-sky-300">
                          {rf.points}/{rf.max_points}
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 w-full rounded-full bg-[#1e2235] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-violet-500 to-sky-400"
                          style={{ width: `${Math.min(100, (rf.points / rf.max_points) * 100)}%` }}
                        />
                      </div>
                      <div className="mt-1 text-[11px] text-slate-400">{rf.detail}</div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Symbols */}
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-sky-300 mb-2">
                  <Cpu className="h-4 w-4" />
                  Extracted Symbols ({file.symbols.length})
                </div>
                <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                  {file.symbols.length === 0 ? (
                    <div className="text-xs text-slate-500">No classes or functions extracted.</div>
                  ) : (
                    file.symbols.map((sym) => (
                      <div
                        key={sym.id}
                        className="rounded-lg border border-[#1f2336] bg-[#121524] px-2.5 py-2 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-medium text-slate-100 truncate">
                            {sym.name}
                          </span>
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                            {sym.symbol_type} · CC {sym.complexity}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          Lines {sym.start_line}–{sym.end_line} ({sym.line_count} lines)
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
