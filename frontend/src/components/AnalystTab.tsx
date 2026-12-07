import { useEffect, useState } from 'react'
import {
  Send,
  Bot,
  Cpu,
  FileCheck2,
  Code2,
  Sparkles,
  Zap,
  Compass,
  ShieldAlert,
  Wrench,
  GitMerge,
} from 'lucide-react'
import { api } from '../lib/api'
import type { AskQuestionResponse, FileOverview, LlmMode } from '../types/api'
import { Tilt3D } from './Tilt3D'

interface AnalystTabProps {
  scanId: string
  llmMode: LlmMode
  files: FileOverview[]
  onOpenFile: (fileId: string, startLine?: number, endLine?: number) => void
}

const CAPABILITY_PROMPTS = [
  {
    label: 'Architecture & Hubs',
    icon: Compass,
    prompt: 'Trace the repository architecture, entry points, and core hub modules.',
  },
  {
    label: 'Blast Radius / Impact',
    icon: Zap,
    prompt: 'What is the blast radius and downstream impact if I modify the most coupled module?',
  },
  {
    label: 'Security & Smells',
    icon: ShieldAlert,
    prompt: 'Run a security and suspicious pattern audit across all scanned files.',
  },
  {
    label: 'Refactoring Roadmap',
    icon: Wrench,
    prompt: 'Give me a prioritized refactoring roadmap for the highest-risk modules.',
  },
  {
    label: 'Coupling & Cycles',
    icon: GitMerge,
    prompt: 'Analyze module dependencies, coupling hotspots, and any circular imports.',
  },
]

function renderFormattedLines(text: string) {
  return text.split('\n').map((line, idx) => {
    const trimmed = line.trim()
    if (trimmed.startsWith('### ')) {
      return (
        <h4 key={idx} className="cm-accent-text mt-2 mb-1 text-sm font-bold">
          {trimmed.slice(4)}
        </h4>
      )
    }
    if (trimmed.startsWith('> ')) {
      return (
        <div
          key={idx}
          className="my-1 rounded-md border-l-2 border-amber-400 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200"
        >
          {trimmed.slice(2)}
        </div>
      )
    }
    // Render inline `code` and **bold** spans safely
    const parts = line.split(/(`[^`]+`|\*\*[^*]+\*\*)/g)
    return (
      <div key={idx} className={trimmed === '' ? 'h-2' : 'leading-relaxed'}>
        {parts.map((part, pIdx) => {
          if (part.startsWith('`') && part.endsWith('`')) {
            return (
              <code
                key={pIdx}
                className="cm-surface-elevated cm-accent-text rounded px-1.5 py-0.5 font-mono text-[11px]"
              >
                {part.slice(1, -1)}
              </code>
            )
          }
          if (part.startsWith('**') && part.endsWith('**')) {
            return (
              <strong key={pIdx} className="font-semibold text-white">
                {part.slice(2, -2)}
              </strong>
            )
          }
          return <span key={pIdx}>{part}</span>
        })}
      </div>
    )
  })
}

export function AnalystTab({ scanId, llmMode, files, onOpenFile }: AnalystTabProps) {
  const [question, setQuestion] = useState('')
  const [preferOffline, setPreferOffline] = useState(false)
  const [history, setHistory] = useState<AskQuestionResponse[]>([])
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    api.getQaHistory(scanId).then((res) => active && setHistory(res))
    return () => {
      active = false
    }
  }, [scanId])

  const fileIdByPath = new Map(files.map((f) => [f.relative_path, f.id]))

  const handleAsk = async (qText: string) => {
    const trimmed = qText.trim()
    if (!trimmed || asking) return
    setAsking(true)
    setError(null)
    try {
      const res = await api.askQuestion(scanId, trimmed, preferOffline)
      setHistory((prev) => [res, ...prev])
      setQuestion('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to analyze repository')
    } finally {
      setAsking(false)
    }
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Left: Prompt + Answers */}
      <div className="lg:col-span-8 space-y-4">
        <div className="animate-card-3d panel-3d cm-surface-card cm-border rounded-xl border p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bot className="h-4 w-4 cm-accent-text" />
              <span className="text-sm font-semibold text-zinc-100">
                CodeMind X Multi-Intent AI Analyst
              </span>
              <span className="cm-accent-chip rounded-full border px-2.5 py-0.5 text-[10px] font-medium">
                {llmMode === 'offline_grounded'
                  ? 'Grounded Static Intelligence Mode'
                  : `LLM + Graph Grounded (${llmMode.toUpperCase()})`}
              </span>
            </div>

            {llmMode !== 'offline_grounded' && (
              <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={preferOffline}
                  onChange={(e) => setPreferOffline(e.target.checked)}
                  className="rounded border-zinc-600 bg-zinc-900"
                />
                Force Static Mode
              </label>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault()
              void handleAsk(question)
            }}
            className="flex gap-2"
          >
            <input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask anything: e.g. 'What is the blast radius of changing scanner.py?' or 'Explain how risk scores work'..."
              className="cm-surface-canvas cm-border flex-1 rounded-lg border px-3.5 py-2.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={asking || !question.trim()}
              className="btn-3d cm-accent-btn flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold disabled:opacity-50 hover:opacity-95"
            >
              <Send className="h-3.5 w-3.5" />
              {asking ? 'Analyzing...' : 'Analyze'}
            </button>
          </form>

          {/* Capability Chips */}
          <div className="flex flex-wrap gap-1.5 pt-1">
            {CAPABILITY_PROMPTS.map((cap) => {
              const Icon = cap.icon
              return (
                <button
                  key={cap.label}
                  disabled={asking}
                  onClick={() => void handleAsk(cap.prompt)}
                  className="btn-3d cm-surface-panel cm-border flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] text-zinc-300 hover:text-white transition"
                >
                  <Icon className="h-3 w-3 cm-accent-text" />
                  {cap.label}
                </button>
              )
            })}
          </div>

          {error && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}
        </div>

        {/* History Feed */}
        <div className="space-y-4">
          {history.length === 0 ? (
            <div className="cm-surface-card cm-border rounded-xl border border-dashed p-8 text-center text-xs text-zinc-400">
              Click any capability pill above or ask about a module, function, blast radius, or refactoring plan. Every answer is verified against scanned source lines.
            </div>
          ) : (
            history.map((item, idx) => (
              <Tilt3D
                key={item.id}
                intensity={2.5}
                staggerMs={idx * 55}
                className="cm-surface-card cm-border rounded-xl border p-5 space-y-4 panel-3d"
              >
                <div className="flex items-start justify-between gap-3 border-b cm-border pb-3">
                  <div className="text-sm font-semibold text-zinc-100">{item.question}</div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {item.intent_detected && (
                      <span className="cm-accent-chip rounded border px-2 py-0.5 font-mono text-[10px]">
                        {item.intent_detected}
                      </span>
                    )}
                    <span className="cm-surface-elevated rounded px-2 py-0.5 font-mono text-[10px] text-zinc-300">
                      {item.mode_used}
                    </span>
                    <span
                      className={`rounded px-2 py-0.5 text-[10px] font-medium ${
                        item.grounding_status === 'grounded'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-amber-500/15 text-amber-300'
                      }`}
                    >
                      {item.grounding_status}
                    </span>
                  </div>
                </div>

                <div className="text-xs text-zinc-200 space-y-0.5">
                  {renderFormattedLines(item.answer)}
                </div>

                {/* Verified Citations */}
                {item.citations.length > 0 && (
                  <div>
                    <div className="cm-accent-text flex items-center gap-1.5 text-[11px] font-semibold mb-2">
                      <FileCheck2 className="h-3.5 w-3.5" />
                      Verified Evidence Citations (click to view source)
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {item.citations.map((cit, idx) => {
                        const fid = fileIdByPath.get(cit.file_path)
                        return (
                          <button
                            key={idx}
                            disabled={!fid}
                            onClick={() => fid && onOpenFile(fid, cit.start_line, cit.end_line)}
                            className="btn-3d cm-accent-chip rounded-md border px-2.5 py-1 font-mono text-[11px] transition"
                          >
                            {cit.file_path}:{cit.start_line}–{cit.end_line}
                            {cit.symbol_name ? ` (${cit.symbol_name})` : ''}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}

                {/* Follow-up Suggestions */}
                {item.follow_ups && item.follow_ups.length > 0 && (
                  <div className="pt-1 border-t cm-border">
                    <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-1.5">
                      Suggested Follow-ups
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {item.follow_ups.map((fu) => (
                        <button
                          key={fu}
                          disabled={asking}
                          onClick={() => void handleAsk(fu)}
                          className="btn-3d cm-accent-chip rounded-full border px-3 py-1 text-[11px] transition"
                        >
                          {fu}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Retrieved Snippets */}
                {item.retrieved_snippets.length > 0 && (
                  <details className="cm-surface-canvas cm-border rounded-lg border">
                    <summary className="cursor-pointer px-3 py-2 text-[11px] font-medium text-zinc-400 hover:text-zinc-200 flex items-center gap-2">
                      <Code2 className="h-3.5 w-3.5 cm-accent-text" />
                      Retrieved Code Context ({item.retrieved_snippets.length} snippets · 1-hop graph expanded)
                    </summary>
                    <div className="border-t cm-border p-3 space-y-3">
                      {item.retrieved_snippets.map((sn, idx) => (
                        <div key={idx} className="space-y-1">
                          <div className="cm-accent-text flex items-center justify-between text-[11px] font-mono">
                            <span>
                              {sn.file_path}:{sn.start_line}–{sn.end_line}
                            </span>
                            <span className="text-zinc-500">{sn.reason}</span>
                          </div>
                          <pre className="cm-surface-panel overflow-x-auto rounded p-2.5 font-mono text-[11px] text-zinc-300">
                            {sn.snippet}
                          </pre>
                        </div>
                      ))}
                    </div>
                  </details>
                )}
              </Tilt3D>
            ))
          )}
        </div>
      </div>

      {/* Right: Symbol Quick-Inspect & Grounding Guarantees */}
      <div className="lg:col-span-4 space-y-4">
        <div className="animate-card-3d panel-3d cm-surface-card cm-border rounded-xl border p-4 space-y-3" style={{ animationDelay: '90ms' }}>
          <div className="cm-accent-text flex items-center gap-2 text-xs font-semibold uppercase tracking-wider">
            <Sparkles className="h-4 w-4" />
            Ask About Specific Modules
          </div>
          <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
            {files.slice(0, 8).map((f) => (
              <button
                key={f.id}
                disabled={asking}
                onClick={() =>
                  void handleAsk(
                    `Explain ${f.relative_path}, its symbols, dependencies, and what breaks if it changes.`,
                  )
                }
                className="row-3d cm-surface-panel cm-border w-full flex items-center justify-between rounded-lg border px-3 py-2 text-left text-[11px] transition"
              >
                <span className="cm-accent-text font-mono truncate">{f.relative_path}</span>
                <span className="text-zinc-500 ml-2 shrink-0">Risk {f.risk_score}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="animate-card-3d panel-3d cm-surface-card cm-border rounded-xl border p-4 space-y-2 text-xs text-zinc-400" style={{ animationDelay: '160ms' }}>
          <div className="flex items-center gap-2 font-semibold text-zinc-200">
            <Cpu className="h-4 w-4 cm-accent-text" />
            Analyst Engine Capabilities
          </div>
          <p>• <strong className="text-slate-300">Blast Radius</strong>: Computes transitive downstream dependents using NetworkX.</p>
          <p>• <strong className="text-slate-300">AST Deep-Dive</strong>: Inspects function calls, raised exceptions, complexity &amp; 1-hop graph neighbors.</p>
          <p>• <strong className="text-slate-300">Prompt-Injection Safe</strong>: Code snippets are wrapped in passive data tags &amp; verified by Citation Verifier.</p>
          <p>• <strong className="text-slate-300">Zero Hallucination</strong>: Every cited path &amp; line span is checked against the scanned snapshot.</p>
        </div>
      </div>
    </div>
  )
}
