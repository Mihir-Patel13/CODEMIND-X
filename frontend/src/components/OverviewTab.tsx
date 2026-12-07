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
import type { ThemeMode } from '../types/theme'
import { Tilt3D } from './Tilt3D'

interface OverviewTabProps {
  overview: ScanOverviewResponse
  theme: ThemeMode
  onOpenFile: (fileId: string, startLine?: number, endLine?: number) => void
  onNavigateTab: (tab: 'overview' | 'explorer' | 'graph' | 'quality' | 'analyst') => void
}

const LANG_COLORS_BLACK = ['#f4f4f5', '#a1a1aa', '#71717a', '#d4d4d8', '#52525b', '#e4e4e7', '#3f3f46']
const LANG_COLORS_BLUE = ['#38bdf8', '#2563eb', '#0ea5e9', '#60a5fa', '#1d4ed8', '#7dd3fc', '#334155']

const BUCKET_COLORS_BLACK: Record<string, string> = {
  A: '#e4e4e7',
  B: '#a1a1aa',
  C: '#f59e0b',
  'D-F': '#f43f5e',
}

const BUCKET_COLORS_BLUE: Record<string, string> = {
  A: '#38bdf8',
  B: '#2563eb',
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
  return 'cm-accent-chip'
}

export function OverviewTab({ overview, theme, onOpenFile, onNavigateTab }: OverviewTabProps) {
  const isBlue = theme === 'blue-black'
  const langColors = isBlue ? LANG_COLORS_BLUE : LANG_COLORS_BLACK
  const bucketColors = isBlue ? BUCKET_COLORS_BLUE : BUCKET_COLORS_BLACK
  const kpis = [
    {
      label: 'Python Modules',
      value: overview.python_files_count,
      sub: `${overview.total_files_seen} total files scanned`,
      icon: FileCode2,
      accent: 'cm-accent-text',
    },
    {
      label: 'Source Lines (SLOC)',
      value: overview.total_sloc.toLocaleString(),
      sub: `${overview.total_classes} classes · ${overview.total_functions} funcs`,
      icon: Layers,
      accent: 'text-zinc-300',
    },
    {
      label: 'Avg / Max Complexity',
      value: `${overview.avg_complexity} / ${overview.max_complexity}`,
      sub: 'Radon cyclomatic complexity',
      icon: Activity,
      accent: 'cm-accent-text',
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
      <div className="animate-card-3d panel-3d cm-surface-card cm-border flex items-start gap-3 rounded-xl border px-4 py-3 text-xs text-zinc-300">
        <Info className="h-4 w-4 cm-accent-text shrink-0 mt-0.5" />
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
              className="cm-surface-card cm-border rounded-xl border p-4 panel-3d"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-zinc-400">{kpi.label}</span>
                <Icon className={`h-4 w-4 ${kpi.accent}`} />
              </div>
              <div className="mt-2 text-2xl font-bold tracking-tight text-zinc-100">
                {kpi.value}
              </div>
              <div className="mt-1 text-[11px] text-zinc-500">{kpi.sub}</div>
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
              className="btn-3d cm-accent-text text-xs font-medium underline"
            >
              Inspect in Dependency Graph →
            </button>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {overview.circular_dependencies.map((cycle, i) => (
              <span
                key={i}
                className="cm-surface-canvas rounded-lg border border-amber-500/30 px-2.5 py-1 font-mono text-[11px] text-amber-200"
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
            className="cm-surface-card cm-border h-full rounded-xl border p-5 panel-3d"
          >
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">Cyclomatic Complexity Distribution</h3>
              <p className="text-xs text-zinc-400">Function & method count across Radon complexity ranks</p>
            </div>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={overview.complexity_distribution}>
                <XAxis dataKey="bucket" stroke="#71717a" fontSize={11} tickLine={false} />
                <YAxis stroke="#71717a" fontSize={11} tickLine={false} allowDecimals={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: isBlue ? '#061024' : '#09090b',
                    borderColor: isBlue ? '#1d498f' : '#2c2c38',
                    borderRadius: '0.5rem',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="count" radius={[6, 6, 0, 0]}>
                  {overview.complexity_distribution.map((entry) => (
                    <Cell key={entry.bucket} fill={bucketColors[entry.rank] ?? '#a1a1aa'} />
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
            className="cm-surface-card cm-border h-full rounded-xl border p-5 panel-3d"
          >
          <div className="mb-3">
            <h3 className="text-sm font-semibold text-zinc-100">Language & File Distribution</h3>
            <p className="text-xs text-zinc-400">Detected extensions across {overview.total_files_seen} files</p>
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
                      <Cell key={idx} fill={langColors[idx % langColors.length]} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      backgroundColor: isBlue ? '#061024' : '#09090b',
                      borderColor: isBlue ? '#1d498f' : '#2c2c38',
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
                      style={{ backgroundColor: langColors[idx % langColors.length] }}
                    />
                    <span className="truncate text-zinc-200">{ls.language}</span>
                    <span className="font-mono text-[10px] text-zinc-500">{ls.extension}</span>
                  </div>
                  <span className="font-mono text-zinc-400 ml-2">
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
      <div className="animate-card-3d panel-3d cm-surface-card cm-border rounded-xl border p-5" style={{ animationDelay: '280ms' }}>
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 cm-accent-text" />
            <h3 className="text-sm font-semibold text-zinc-100">
              Heuristic Risk Leaderboard (Top Modules)
            </h3>
          </div>
          <button
            onClick={() => onNavigateTab('quality')}
            className="btn-3d cm-accent-text text-xs font-medium"
          >
            View full breakdown →
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b cm-border text-zinc-400">
              <tr>
                <th className="py-2 pr-4 font-medium">Module Path</th>
                <th className="py-2 px-3 font-medium">Heuristic Score</th>
                <th className="py-2 px-3 font-medium">Max CC</th>
                <th className="py-2 px-3 font-medium">SLOC</th>
                <th className="py-2 px-3 font-medium">Coupling (In/Out)</th>
                <th className="py-2 pl-3 font-medium">Primary Explanation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-900/70">
              {overview.top_risk_files.slice(0, 8).map((f) => (
                <tr key={f.id} className="row-3d hover:bg-white/[0.03] transition">
                  <td className="py-2.5 pr-4">
                    <button
                      onClick={() => onOpenFile(f.id)}
                      className="cm-accent-text font-mono hover:underline text-left"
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
