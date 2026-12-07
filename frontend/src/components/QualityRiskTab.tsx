import { useEffect, useState } from 'react'
import { ShieldAlert, AlertTriangle, Info, Filter, Wand2 } from 'lucide-react'
import { api } from '../lib/api'
import type { FileOverview, FindingSummary } from '../types/api'
import { Tilt3D } from './Tilt3D'

interface QualityRiskTabProps {
  scanId: string
  files: FileOverview[]
  onOpenFile: (fileId: string, startLine?: number, endLine?: number) => void
}

export function QualityRiskTab({ scanId, files, onOpenFile }: QualityRiskTabProps) {
  const [findings, setFindings] = useState<FindingSummary[]>([])
  const [severity, setSeverity] = useState<'all' | 'high' | 'warning' | 'info'>('all')
  const [category, setCategory] = useState<string>('all')

  useEffect(() => {
    let active = true
    api.listFindings(scanId, severity, category).then((res) => active && setFindings(res))
    return () => {
      active = false
    }
  }, [scanId, severity, category])

  const fileIdByPath = new Map(files.map((f) => [f.relative_path, f.id]))

  return (
    <div className="space-y-6">
      {/* Heuristic Risk Leaderboard with Explainable Breakdown */}
      <div className="animate-card-3d panel-3d rounded-xl border border-[#1f2336] bg-[#10121c] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-violet-400" />
              <h3 className="text-sm font-semibold text-slate-100">
                Explainable Heuristic Risk Leaderboard
              </h3>
              <span className="rounded-full border border-violet-500/30 bg-violet-500/10 px-2 py-0.5 text-[10px] font-medium text-violet-300">
                Heuristic Score (Not ML)
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Scores combine Radon complexity, SLOC, NetworkX coupling, and AST heuristic findings with explicit point attribution.
            </p>
          </div>
        </div>

        <div className="space-y-3">
          {files.slice(0, 12).map((f, idx) => (
            <Tilt3D
              key={f.id}
              intensity={3}
              staggerMs={idx * 45}
              className="rounded-xl border border-[#1f2336] bg-[#0b0d16] p-4 panel-3d"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  onClick={() => onOpenFile(f.id)}
                  className="font-mono text-xs font-semibold text-sky-300 hover:underline"
                >
                  {f.relative_path}
                </button>
                <div className="flex items-center gap-3">
                  <span className="text-[11px] text-slate-400">
                    CC max {f.max_complexity} · {f.sloc} SLOC · MI {f.maintainability_index}
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 font-mono text-xs font-bold ${
                      f.risk_tier === 'high'
                        ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                        : f.risk_tier === 'medium'
                          ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                          : 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                    }`}
                  >
                    {f.risk_score} / 100
                  </span>
                  {f.finding_count > 0 && (
                    <button
                      onClick={() => onOpenFile(f.id)}
                      className="btn-3d flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/25"
                    >
                      <Wand2 className="h-3 w-3" />
                      Red Lines ({f.finding_count}) &amp; Fix
                    </button>
                  )}
                </div>
              </div>

              {/* Factor Bars */}
              <div className="mt-3 grid grid-cols-1 sm:grid-cols-5 gap-2">
                {f.risk_breakdown.map((b) => (
                  <div key={b.factor} className="rounded-lg bg-[#111422] p-2 border border-[#1c2033]">
                    <div className="flex justify-between text-[10px] text-slate-400">
                      <span className="truncate">{b.factor}</span>
                      <span className="font-mono text-slate-200 ml-1">
                        {b.points}/{b.max_points}
                      </span>
                    </div>
                    <div className="mt-1 h-1 rounded-full bg-[#1e2235] overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-violet-500 to-sky-400"
                        style={{ width: `${Math.min(100, (b.points / b.max_points) * 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-2.5 flex flex-wrap gap-2">
                {f.risk_reasons.map((r, i) => (
                  <span
                    key={i}
                    className="rounded-md bg-[#141728] px-2 py-0.5 text-[11px] text-slate-300"
                  >
                    • {r}
                  </span>
                ))}
              </div>
            </Tilt3D>
          ))}
        </div>
      </div>

      {/* Findings Table */}
      <div className="animate-card-3d panel-3d rounded-xl border border-[#1f2336] bg-[#10121c] p-5" style={{ animationDelay: '160ms' }}>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-semibold text-slate-100">
              Static & Heuristic Quality Findings ({findings.length})
            </h3>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <Filter className="h-3.5 w-3.5 text-slate-400" />
            <select
              value={severity}
              onChange={(e) => setSeverity(e.target.value as typeof severity)}
              className="rounded-lg border border-[#23283d] bg-[#08090f] px-2.5 py-1 text-slate-200"
            >
              <option value="all">All Severities</option>
              <option value="high">High</option>
              <option value="warning">Warning</option>
              <option value="info">Info</option>
            </select>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="rounded-lg border border-[#23283d] bg-[#08090f] px-2.5 py-1 text-slate-200"
            >
              <option value="all">All Categories</option>
              <option value="complexity">Complexity</option>
              <option value="maintainability">Maintainability</option>
              <option value="suspicious_pattern">Suspicious Pattern</option>
            </select>
          </div>
        </div>

        <div className="space-y-2.5">
          {findings.length === 0 ? (
            <div className="flex items-center gap-2 rounded-lg border border-[#1f2336] bg-[#0b0d16] p-4 text-xs text-slate-400">
              <Info className="h-4 w-4 text-sky-400" />
              No heuristic findings match the selected filters.
            </div>
          ) : (
            findings.map((fnd) => {
              const fid = fileIdByPath.get(fnd.relative_path)
              return (
                <div
                  key={fnd.id}
                  className="row-3d rounded-lg border border-[#1f2336] bg-[#0b0d16] p-3.5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                          fnd.severity === 'high'
                            ? 'bg-rose-500/20 text-rose-300'
                            : fnd.severity === 'warning'
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-sky-500/20 text-sky-300'
                        }`}
                      >
                        {fnd.severity}
                      </span>
                      <span className="font-mono text-violet-300">{fnd.rule_id}</span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                        {fnd.finding_kind === 'parse_error' ? 'Parse Error' : 'Heuristic Finding'}
                      </span>
                    </div>

                    {fid ? (
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => onOpenFile(fid, fnd.start_line, fnd.end_line)}
                          className="font-mono text-sky-300 hover:underline"
                        >
                          {fnd.relative_path}:{fnd.start_line}–{fnd.end_line}
                        </button>
                        <button
                          onClick={() => onOpenFile(fid, fnd.start_line, fnd.end_line)}
                          className="btn-3d flex items-center gap-1 rounded bg-rose-500/20 border border-rose-500/40 px-2 py-0.5 text-[10px] font-semibold text-rose-200 hover:bg-rose-500/30"
                        >
                          <Wand2 className="h-3 w-3" />
                          View Red Line &amp; Fix
                        </button>
                      </div>
                    ) : (
                      <span className="font-mono text-slate-400">
                        {fnd.relative_path}:{fnd.start_line}
                      </span>
                    )}
                  </div>
                  <p className="mt-2 text-slate-200">{fnd.message}</p>
                  <p className="mt-1 text-[11px] text-slate-400">
                    Recommendation: {fnd.recommendation}
                  </p>
                </div>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
