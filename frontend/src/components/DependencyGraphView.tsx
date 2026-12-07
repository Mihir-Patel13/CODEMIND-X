import { useEffect, useMemo, useState } from 'react'
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  MarkerType,
  useNodesState,
  type Node,
  type Edge,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { GitFork, RefreshCw, AlertTriangle } from 'lucide-react'
import { api } from '../lib/api'
import type { DependencyGraphResponse, GraphNode } from '../types/api'
import type { ThemeMode } from '../types/theme'

interface DependencyGraphViewProps {
  scanId: string
  theme: ThemeMode
  onOpenFile: (fileId: string) => void
}

function nodeBorderColor(n: GraphNode, theme: ThemeMode): string {
  if (n.node_kind === 'external') return theme === 'blue-black' ? '#1e3a8a' : '#3f3f46'
  if (n.risk_tier === 'high') return '#f43f5e'
  if (n.risk_tier === 'medium') return '#f59e0b'
  return theme === 'blue-black' ? '#38bdf8' : '#a1a1aa'
}

export function DependencyGraphView({ scanId, theme, onOpenFile }: DependencyGraphViewProps) {
  const isBlue = theme === 'blue-black'
  const [graphData, setGraphData] = useState<DependencyGraphResponse | null>(null)
  const [includeExternal, setIncludeExternal] = useState(false)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let active = true
    setLoading(true)
    api
      .getGraph(scanId, includeExternal)
      .then((res) => {
        if (active) {
          setGraphData(res)
          setSelectedNodeId(null)
        }
      })
      .finally(() => active && setLoading(false))
    return () => {
      active = false
    }
  }, [scanId, includeExternal])

  const { flowNodes, flowEdges, selectedNode, incomingEdges, outgoingEdges } = useMemo(() => {
    if (!graphData) {
      return {
        flowNodes: [] as Node[],
        flowEdges: [] as Edge[],
        selectedNode: null as GraphNode | null,
        incomingEdges: [],
        outgoingEdges: [],
      }
    }

    // Layered grid layout grouped by internal vs external and sorted by PageRank/in-degree
    const internals = [...graphData.nodes]
      .filter((n) => n.node_kind === 'internal')
      .sort((a, b) => b.in_degree + b.out_degree - (a.in_degree + a.out_degree))
    const externals = graphData.nodes.filter((n) => n.node_kind === 'external')

    const cols = Math.max(2, Math.ceil(Math.sqrt(Math.max(1, internals.length))))
    const nodesOut: Node[] = []

    internals.forEach((n, idx) => {
      const col = idx % cols
      const row = Math.floor(idx / cols)
      const isSelected = n.id === selectedNodeId
      nodesOut.push({
        id: n.id,
        position: { x: col * 250, y: row * 120 },
        data: {
          label: (
            <div className="text-left">
              <div className="font-mono text-[11px] font-semibold text-slate-100 truncate">
                {n.label}
              </div>
              <div className="text-[10px] text-slate-400 truncate">{n.id}</div>
              <div className="mt-1 flex items-center justify-between text-[10px] text-slate-300">
                <span>Risk {n.risk_score}</span>
                <span>CC {n.max_complexity}</span>
              </div>
            </div>
          ),
        },
        style: {
          width: 210,
          background: isSelected
            ? isBlue
              ? '#0d234a'
              : '#18181f'
            : isBlue
              ? '#061024'
              : '#09090c',
          border: `1.5px solid ${
            isSelected ? (isBlue ? '#38bdf8' : '#f4f4f5') : nodeBorderColor(n, theme)
          }`,
          borderRadius: '10px',
          padding: '8px 10px',
          color: '#f4f4f5',
          boxShadow: isSelected
            ? isBlue
              ? '0 0 20px rgba(56, 189, 248, 0.4)'
              : '0 0 18px rgba(244, 244, 245, 0.25)'
            : undefined,
        },
      })
    })

    const extBaseY = (Math.ceil(internals.length / cols) + 0.5) * 120
    externals.forEach((n, idx) => {
      const col = idx % (cols + 1)
      const row = Math.floor(idx / (cols + 1))
      nodesOut.push({
        id: n.id,
        position: { x: col * 210, y: extBaseY + row * 85 },
        data: {
          label: (
            <div className="font-mono text-[11px] text-slate-300 truncate">
              pkg: {n.label}
            </div>
          ),
        },
        style: {
          width: 175,
          background: isBlue ? '#040a18' : '#050507',
          color: '#a1a1aa',
          border: `1px dashed ${isBlue ? '#1e3a8a' : '#3f3f46'}`,
          borderRadius: '8px',
          padding: '6px 10px',
        },
      })
    })

    const edgesOut: Edge[] = graphData.edges.map((e) => {
      const highlighted = selectedNodeId && (e.source === selectedNodeId || e.target === selectedNodeId)
      const stroke = e.is_cycle_edge
        ? '#f43f5e'
        : highlighted
          ? isBlue
            ? '#38bdf8'
            : '#f4f4f5'
          : e.target_kind === 'external'
            ? isBlue
              ? '#1e3a8a'
              : '#3f3f46'
            : isBlue
              ? '#2563eb'
              : '#a1a1aa'

      return {
        id: e.id,
        source: e.source,
        target: e.target,
        animated: Boolean(e.is_cycle_edge || highlighted),
        style: {
          stroke,
          strokeWidth: highlighted || e.is_cycle_edge ? 2.2 : 1.2,
          opacity: selectedNodeId && !highlighted ? 0.25 : 0.85,
        },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: stroke,
          width: 16,
          height: 16,
        },
      }
    })

    const sel = graphData.nodes.find((n) => n.id === selectedNodeId) ?? null
    const inc = selectedNodeId ? graphData.edges.filter((e) => e.target === selectedNodeId) : []
    const out = selectedNodeId ? graphData.edges.filter((e) => e.source === selectedNodeId) : []

    return {
      flowNodes: nodesOut,
      flowEdges: edgesOut,
      selectedNode: sel,
      incomingEdges: inc,
      outgoingEdges: out,
    }
  }, [graphData, selectedNodeId, theme])

  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([])

  useEffect(() => {
    setNodes(flowNodes)
  }, [flowNodes, setNodes])

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="animate-card-3d panel-3d cm-surface-card cm-border flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3">
        <div className="flex items-center gap-3">
          <GitFork className="h-4 w-4 cm-accent-text" />
          <span className="text-xs font-semibold text-zinc-200">
            Interactive Dependency Graph (NetworkX + React Flow)
          </span>
          {graphData && (
            <span className="text-[11px] text-zinc-400">
              {graphData.nodes.length} nodes · {graphData.edges.length} edges
            </span>
          )}
        </div>

        <div className="flex items-center gap-4 text-xs">
          <label className="flex items-center gap-2 text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={includeExternal}
              onChange={(e) => setIncludeExternal(e.target.checked)}
              className="rounded border-zinc-600 bg-zinc-900"
            />
            Show external packages
          </label>
          <div className="hidden sm:flex items-center gap-3 text-[11px] text-zinc-400">
            <span className="flex items-center gap-1">
              <span className={`h-2 w-2 rounded-full ${isBlue ? 'bg-sky-400' : 'bg-zinc-300'}`} /> Low
            </span>
            <span className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-amber-400" /> Med
            </span>
            <span className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-rose-500" /> High / Cycle
            </span>
          </div>
        </div>
      </div>

      {/* Main Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-9 panel-3d cm-surface-canvas cm-border h-[68vh] rounded-xl border overflow-hidden relative">
          {loading ? (
            <div className="flex h-full items-center justify-center gap-2 text-xs text-zinc-400">
              <RefreshCw className="h-4 w-4 animate-spin cm-accent-text" />
              Building dependency graph...
            </div>
          ) : nodes.length === 0 ? (
            <div className="flex h-full items-center justify-center text-xs text-zinc-500">
              No Python modules found to visualize.
            </div>
          ) : (
            <ReactFlow
              nodes={nodes}
              edges={flowEdges}
              onNodesChange={onNodesChange}
              fitView
              onNodeClick={(_, node) => setSelectedNodeId(node.id)}
              onPaneClick={() => setSelectedNodeId(null)}
            >
              <Background color={isBlue ? '#153263' : '#27272a'} gap={20} size={1} />
              <Controls />
              <MiniMap
                nodeColor={(n) =>
                  n.id.startsWith('ext:')
                    ? isBlue
                      ? '#1e3a8a'
                      : '#3f3f46'
                    : isBlue
                      ? '#38bdf8'
                      : '#e4e4e7'
                }
              />
            </ReactFlow>
          )}
        </div>

        {/* Node & Coupling Inspector */}
        <div
          className="lg:col-span-3 animate-card-3d panel-3d cm-surface-card cm-border h-[68vh] overflow-y-auto rounded-xl border p-4 space-y-4"
          style={{ animationDelay: '140ms' }}
        >
          {selectedNode ? (
            <>
              <div>
                <div className="cm-accent-text text-[11px] uppercase tracking-wider font-semibold">
                  Selected Module
                </div>
                <div className="mt-1 font-mono text-xs font-semibold text-zinc-100 break-all">
                  {selectedNode.id}
                </div>
                {selectedNode.file_id && (
                  <button
                    onClick={() => onOpenFile(selectedNode.file_id!)}
                    className="btn-3d cm-accent-chip mt-2 rounded-md border px-2.5 py-1 text-[11px]"
                  >
                    Inspect Source →
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="cm-surface-canvas cm-border rounded-lg border p-2">
                  <div className="text-[10px] text-zinc-400">Imported By</div>
                  <div className="font-mono font-bold text-zinc-100">{incomingEdges.length}</div>
                </div>
                <div className="cm-surface-canvas cm-border rounded-lg border p-2">
                  <div className="text-[10px] text-zinc-400">Imports</div>
                  <div className="font-mono font-bold text-zinc-100">{outgoingEdges.length}</div>
                </div>
              </div>

              <div>
                <div className="text-[11px] font-semibold text-zinc-400 mb-1.5">
                  Outgoing Imports ({outgoingEdges.length})
                </div>
                <div className="space-y-1">
                  {outgoingEdges.map((e) => (
                    <div
                      key={e.id}
                      className="cm-surface-canvas cm-border cm-accent-text rounded border px-2 py-1 font-mono text-[11px] truncate"
                      title={e.import_statement}
                    >
                      → {e.target}
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-[11px] font-semibold text-zinc-400 mb-1.5">
                  Dependents ({incomingEdges.length})
                </div>
                <div className="space-y-1">
                  {incomingEdges.map((e) => (
                    <div
                      key={e.id}
                      className="cm-surface-canvas cm-border rounded border px-2 py-1 font-mono text-[11px] text-zinc-300 truncate"
                    >
                      ← {e.source}
                    </div>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-4">
              <div className="text-xs text-zinc-400">
                Click any node in the graph to highlight its dependencies and inspect imports.
              </div>
              {graphData && graphData.most_coupled_modules.length > 0 && (
                <div>
                  <div className="cm-accent-text text-[11px] font-semibold uppercase tracking-wider mb-2">
                    Most Coupled Modules
                  </div>
                  <div className="space-y-1.5">
                    {graphData.most_coupled_modules.map((m) => (
                      <button
                        key={m}
                        onClick={() => setSelectedNodeId(m)}
                        className="row-3d cm-surface-panel cm-border w-full text-left rounded-lg border px-2.5 py-1.5 font-mono text-[11px] text-zinc-200 truncate"
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {graphData && graphData.circular_dependencies.length > 0 && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-rose-300 mb-1">
                    <AlertTriangle className="h-3.5 w-3.5" /> Cycles Detected
                  </div>
                  {graphData.circular_dependencies.map((c, i) => (
                    <div key={i} className="font-mono text-[11px] text-rose-200 mt-1">
                      {c.join(' ⇄ ')}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
