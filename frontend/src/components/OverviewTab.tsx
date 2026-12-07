import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
} from 'recharts'
import {
  FileCode2,
  GitBranch,
  AlertTriangle,
  Activity,
  ShieldAlert,
  Layers,
  Info,
} from 'lucide-react'
import type { FileOverview, ScanOverviewResponse } from '../types/api'
import { Tilt3D } from './Tilt3D'

interface OverviewTabProps {
  overview: ScanOverviewResponse
  onOpenFile: (fileId: string, startLine?: number, endLine?: number) => void
  onNavigateTab: (tab: 'overview' | 'explorer' | 'graph' | 'quality' | 'analyst') => void
}

const LANG_COLORS = ['#8b5cf6', '#38bdf8', '#6366f1', '#22d3ee', '#a855f7', '#60a5fa', '#64748b']

const BUCKET_COLORS: Record<string, string> = {
  A: '#38bdf8',
  B: '#8b5cf6',
  C: '#f59e0b',
  'D-F': '#f43f5e',
}

function tierBadge(tier: FileOverview['risk_tier']) {
  if (tier === 'high') {
    return 'border-rose-500/40 bg-rose-500/15 text-rose-300'
  }
  if (tier === 'medium') {
    return 'border-amber-500/40 bg-amber-500/15 text-amber-300'
  }
  return 'border-sky-500/30 bg-sky-500/10 text-sky-300'
}

export function OverviewTab({ overview, onOpenFile, onNavigateTab }: OverviewTabProps) {
  const kpis = [
    {
      label: 'Python Modules',
      value: overview.python_files_count,
      sub: `${overview.total_files_seen} total files scanned`,
      icon: FileCode2,
      accent: 'text-sky-400',
    },
    {
      label: 'Source Lines (SLOC)',
      value: overview.total_sloc.toLocaleString(),
      sub: `${overview.total_classes} classes · ${overview.total_functions} funcs`,
      icon: Layers,
      accent: 'text-violet-400',
    },
    {
      label: 'Avg / Max Complexity',
      value: `${overview.avg_complexity} / ${overview.max_complexity}`,
      sub: 'Radon cyclomatic complexity',
      icon: Activity,
      accent: 'text-sky-400',
    },
    {
      label: 'Heuristic Findings',
      value: overview.findings_count,
      sub: `${overview.high_findings_count} high · ${overview.parse_error_count} parse errs`,
      icon: AlertTriangle,
      accent: overview.high_findings_count > 0 ? 'text-amber-400' : 'text-emerald-400',
    },
  ]

  return (
    <div className="space-y-6">
      {/* Truthfulness Disclaimer Banner */}
      <div className="animate-card-3d panel-3d flex items-start gap-3 rounded-xl border border-violet-500/25 bg-violet-500/5 px-4 py-3 text-xs text-slate-300">
        <Info className="h-4 w-4 text-violet-400 shrink-0 mt-0.5" />
        <div className="space-y-1">
          {overview.disclaimers.map((d) => (
            <p key={d}>{d}</p>
          ))}
        </div>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {kpis.map((kpi, idx) => {
          const Icon = kpi.icon
          return (
            <Tilt3D
              key={kpi.label}
              intensity={9}
              staggerMs={idx * 70}
              className="rounded-xl border border-[#1f2336] bg-[#10121c] p-4 panel-3d"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-400">{kpi.label}</span>
                <Icon className={`h-4 w-4 ${kpi.accent}`} />
              </div>
              <div className="mt-2 text-2xl font-bold tracking-tight text-slate-100">
                {kpi.value}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">{kpi.sub}</div>
            </Tilt3D>
          )
        })}
      </div>

      {/* Circular Dependencies Alert */}
      {overview.circular_dependencies.length > 0 && (
        <div
          className="animate-card-3d panel-3d rounded-xl border border-amber-500/30 bg-amber-500/10 p-4"
          style={{ animationDelay: '220ms' }}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-amber-300">
              <GitBranch className="h-4 w-4" />
              {overview.circular_dependencies.length} Circular Dependency Group(s) Detected
            </div>
            <button
              onClick={() => onNavigateTab('graph')}
              className="btn-3d text-xs font-medium text-sky-300 hover:text-sky-200 underline"
            >
              Inspect in Dependency Graph →
            </button>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {overview.circular_dependencies.map((cycle, i) => (
              <span
                key={i}
                className="rounded-lg border border-amber-500/30 bg-[#0d0f18] px-2.5 py-1 font-mono text-[11px] text-amber-200"
              >
                {cycle.join(' ⇄ ')}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Complexity Distribution */}
        <div className="lg:col-span-7">
          <Tilt3D
            intensity={4}
            staggerMs={160}
            className="h-full rounded-xl border border-[#1f2336] bg-[#10121c] p-5 panel-3d"
          >
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">Cyclomatic Complexity Distribution</h3>
              <p className="text-xs text-slate-400">Function & method count across Radon complexity ranks</p>
            </div>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={overview.complexity_distribution}>
                <XAxis dataKey="bucket" stroke="#64748b" fontSize={11} tickLine={false} />
                <YAxis stroke="#64748b" fontSize={11} tickLine={false} allowDecimals={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0b0d16',
                    borderColor: '#24283d',
                    borderRadius: '0.5rem',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="count" radius={[6, 6, 0, 0]}>
                  {overview.complexity_distribution.map((entry) => (
                    <Cell key={entry.bucket} fill={BUCKET_COLORS[entry.rank] ?? '#8b5cf6'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          </Tilt3D>
        </div>

        {/* Language & File Stats */}
        <div className="lg:col-span-5">
          <Tilt3D
            intensity={4}
            staggerMs={230}
            className="h-full rounded-xl border border-[#1f2336] bg-[#10121c] p-5 panel-3d"
          >
          <div className="mb-3">
            <h3 className="text-sm font-semibold text-slate-100">Language & File Distribution</h3>
            <p className="text-xs text-slate-400">Detected extensions across {overview.total_files_seen} files</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 items-center gap-3">
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={overview.language_stats.slice(0, 6)}
                    dataKey="file_count"
                    nameKey="language"
                    innerRadius={45}
                    outerRadius={76}
                    paddingAngle={3}
                  >
                    {overview.language_stats.slice(0, 6).map((_, idx) => (
                      <Cell key={idx} fill={LANG_COLORS[idx % LANG_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0b0d16',
                      borderColor: '#24283d',
                      borderRadius: '0.5rem',
                      fontSize: '12px',
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
              {overview.language_stats.map((ls, idx) => (
                <div key={`${ls.language}-${ls.extension}`} className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="h-2.5 w-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: LANG_COLORS[idx % LANG_COLORS.length] }}
                    />
                    <span className="truncate text-slate-200">{ls.language}</span>
                    <span className="font-mono text-[10px] text-slate-500">{ls.extension}</span>
                  </div>
                  <span className="font-mono text-slate-400 ml-2">
                    {ls.file_count} ({ls.percentage}%)
                  </span>
                </div>
              ))}
            </div>
          </div>
          </Tilt3D>
        </div>
      </div>

      {/* Top Heuristic Risk Leaderboard */}
      <div className="animate-card-3d panel-3d rounded-xl border border-[#1f2336] bg-[#10121c] p-5" style={{ animationDelay: '280ms' }}>
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-violet-400" />
            <h3 className="text-sm font-semibold text-slate-100">
              Heuristic Risk Leaderboard (Top Modules)
            </h3>
          </div>
          <button
            onClick={() => onNavigateTab('quality')}
            className="btn-3d text-xs font-medium text-sky-400 hover:text-sky-300"
          >
            View full breakdown →
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#1f2336] text-slate-400">
              <tr>
                <th className="py-2 pr-4 font-medium">Module Path</th>
                <th className="py-2 px-3 font-medium">Heuristic Score</th>
                <th className="py-2 px-3 font-medium">Max CC</th>
                <th className="py-2 px-3 font-medium">SLOC</th>
                <th className="py-2 px-3 font-medium">Coupling (In/Out)</th>
                <th className="py-2 pl-3 font-medium">Primary Explanation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#171a29]">
              {overview.top_risk_files.slice(0, 8).map((f) => (
                <tr key={f.id} className="row-3d hover:bg-[#151828] transition">
                  <td className="py-2.5 pr-4">
                    <button
                      onClick={() => onOpenFile(f.id)}
                      className="font-mono text-sky-300 hover:text-sky-200 hover:underline text-left"
                    >
                      {f.relative_path}
                    </button>
                  </td>
                  <td className="py-2.5 px-3">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold ${tierBadge(
                        f.risk_tier,
                      )}`}
                    >
                      {f.risk_score} · {f.risk_tier.toUpperCase()}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 font-mono text-slate-200">{f.max_complexity}</td>
                  <td className="py-2.5 px-3 font-mono text-slate-300">{f.sloc}</td>
                  <td className="py-2.5 px-3 font-mono text-slate-400">
                    {f.in_degree} / {f.out_degree}
                  </td>
                  <td className="py-2.5 pl-3 text-slate-300 max-w-md truncate">
                    {f.risk_reasons[0] ?? 'Low complexity'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
