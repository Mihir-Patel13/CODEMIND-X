export type LlmMode = 'openai' | 'gemini' | 'offline_grounded'
export type RiskTier = 'low' | 'medium' | 'high'
export type Severity = 'info' | 'warning' | 'high'

export interface HealthResponse {
  status: 'ok'
  app_name: string
  version: string
  llm_mode: LlmMode
  database_connected: boolean
  database_backend: 'sqlite' | 'postgresql'
  public_mode: boolean
  auth_required: boolean
  execution_isolation: 'static_non_executing'
}

export interface UploadedFileItem {
  relative_path: string
  content: string
}

export interface LanguageStat {
  language: string
  extension: string
  file_count: number
  percentage: number
}

export interface ComplexityBucket {
  bucket: string
  rank: string
  count: number
}

export interface RiskFactorBreakdown {
  factor: string
  points: number
  max_points: number
  detail: string
}

export interface SymbolSummary {
  id: string
  name: string
  qualified_name: string
  symbol_type: string
  start_line: number
  end_line: number
  line_count: number
  arg_count: number
  complexity: number
  signature: string
  docstring: string | null
  is_async: boolean
}

export interface FindingSummary {
  id: string
  relative_path: string
  rule_id: string
  category: string
  severity: Severity
  finding_kind: 'heuristic_finding' | 'parse_error'
  message: string
  recommendation: string
  start_line: number
  end_line: number
  symbol_name: string | null
}

export interface FileOverview {
  id: string
  relative_path: string
  module_name: string
  loc: number
  sloc: number
  comments: number
  maintainability_index: number
  avg_complexity: number
  max_complexity: number
  function_count: number
  class_count: number
  import_count: number
  in_degree: number
  out_degree: number
  pagerank: number
  risk_score: number
  risk_tier: RiskTier
  score_kind: 'heuristic_risk_score'
  risk_breakdown: RiskFactorBreakdown[]
  risk_reasons: string[]
  parse_error: string | null
  finding_count: number
}

export interface FileDetailResponse extends FileOverview {
  content: string
  imports: string[]
  symbols: SymbolSummary[]
  findings: FindingSummary[]
}

export interface ScanSummary {
  id: string
  repo_name: string
  root_path: string
  source_type: 'local' | 'github' | 'upload'
  source_url: string | null
  branch: string | null
  commit_sha: string | null
  total_files_seen: number
  python_files_count: number
  parse_error_count: number
  total_sloc: number
  total_functions: number
  total_classes: number
  avg_complexity: number
  max_complexity: number
  findings_count: number
  high_findings_count: number
  created_at: string
}

export interface ScanOverviewResponse extends ScanSummary {
  language_stats: LanguageStat[]
  complexity_distribution: ComplexityBucket[]
  circular_dependencies: string[][]
  top_risk_files: FileOverview[]
  recent_findings: FindingSummary[]
  disclaimers: string[]
}

export interface GraphNode {
  id: string
  label: string
  node_kind: 'internal' | 'external'
  risk_score: number
  risk_tier: RiskTier
  sloc: number
  max_complexity: number
  in_degree: number
  out_degree: number
  pagerank: number
  file_id: string | null
}

export interface GraphEdge {
  id: string
  source: string
  target: string
  target_kind: 'internal' | 'external'
  import_statement: string
  line_number: number
  is_cycle_edge: boolean
}

export interface DependencyGraphResponse {
  scan_id: string
  nodes: GraphNode[]
  edges: GraphEdge[]
  circular_dependencies: string[][]
  most_coupled_modules: string[]
}

export interface VerifiedCitation {
  file_path: string
  start_line: number
  end_line: number
  symbol_name: string | null
  verified: boolean
}

export interface RetrievedSnippet {
  file_path: string
  start_line: number
  end_line: number
  score: number
  reason: string
  snippet: string
}

export interface AskQuestionResponse {
  id: string
  question: string
  answer: string
  mode_used: LlmMode
  grounding_status: 'grounded' | 'insufficient_evidence'
  intent_detected: string
  citations: VerifiedCitation[]
  retrieved_snippets: RetrievedSnippet[]
  follow_ups: string[]
  unverified_citations_stripped: number
  created_at: string
}

export interface QuickLocation {
  label: string
  path: string
}

export interface DirectoryBrowseResponse {
  current_path: string
  parent_path: string | null
  directories: string[]
  quick_locations: QuickLocation[]
  drives: string[]
}

export interface FixFindingResponse {
  finding_id: string
  rule_id: string
  file_path: string
  start_line: number
  end_line: number
  original_snippet: string
  fixed_snippet: string
  fixed_full_content: string
  explanation: string
  fix_mode: 'deterministic_ast' | 'llm_assisted'
  can_apply_to_disk: boolean
}

export interface ApplyFixResponse {
  applied: boolean
  file_path: string
  message: string
}

