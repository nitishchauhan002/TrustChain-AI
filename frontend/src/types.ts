export type Decision = 'APPROVE' | 'REJECT' | 'REFER_TO_HUMAN'
export type Actual = 'REPAID' | 'DEFAULTED' | 'LATE'
export type Role = 'admin' | 'analyst'
export type SourceKind = 'live' | 'simulation' | 'dataset_import'

export interface User {
  username: string
  display_name: string
  role: Role
}

export interface Health {
  status: string
  model_version: string
  policy_version: string
  llm_enabled: boolean
  llm_feature_enabled?: boolean
  llm_configured?: boolean
  llm_provider?: string
  llm_model?: string
  auth_enabled: boolean
  open_signup: boolean
  allow_first_admin: boolean
  has_users: boolean
}

export interface LlmCheck {
  ok: boolean
  status: string
  provider: string
  model: string
  latency_ms: number | null
  detail: string
}

export interface NotesAnalysis {
  has_notes: boolean
  has_material_signal?: boolean
  score: number
  signals: { phrase: string; weight: number; polarity?: 'risk' | 'positive' }[]
  risk_factors: string[]
  positive_factors: string[]
  contradictions: string[]
  missing_information: string[]
  summary: string
  method: 'llm' | 'keyword_rules' | 'none'
  extraction_method: 'groq_llm' | 'deterministic_fallback' | 'keyword_rules' | 'none'
  provider: string
  model: string | null
  used_llm: boolean
  fallback_used: boolean
  fallback_reason?: string | null
}

export interface AuthResponse {
  token: string
  csrf_token?: string
  user: User
}

export interface Evidence {
  id: string
  field: string
  evidence_type?: string
  value: number | string
  raw_value?: number | string
  source: string
  method: 'observed' | 'inferred'
  reliability: number
  role: 'scored' | 'cross_check' | 'input'
  feature: string | null
  component: number | null
  normalized_value?: number | null
  effective: number | null
  effective_value?: number | null
  deviation: number
  weight: number
  contribution: number
  associated_conflicts?: string[]
  note: string
  extraction_method?: string
  provider?: string
  model?: string | null
  fallback_used?: boolean
  fallback_reason?: string | null
}

export interface Conflict {
  id: string
  type: string
  evidence: string[]
  actual_values?: Record<string, unknown>
  severity: number
  confidence_impact?: number
  description: string
  explanation?: string
  recommended_verification?: string
}

export interface Missing {
  field: string
  severity: 'critical' | 'important'
  importance?: 'critical' | 'important'
  reason: string
  why_it_matters?: string
  confidence_impact?: number
  blocks_automation?: boolean
}

export interface NoteLevelGap {
  raw_item: string
  field: string
  origin: string
  status: string
  structured_supplied: boolean
  required_for_current_decision: boolean
  affects_confidence: boolean
}

export interface VerificationSuggestion {
  field: string
  raw_item: string
  status: string
  status_label: string
  description: string
  required_for_current_decision: boolean
  affects_confidence: boolean
}

export interface InformationReconciliation {
  structured_missing_information: Missing[]
  note_level_information_gaps: NoteLevelGap[]
  additional_verification_suggestions: VerificationSuggestion[]
}

export interface PolicyResult {
  id: string
  description: string
  type: 'hard' | 'soft'
  metric: string
  value: number | null
  threshold: number
  op: 'gte' | 'lte'
  expected?: string
  status: 'passed' | 'violated' | 'unknown'
  explanation?: string
}

export interface ReasoningStep {
  step: number
  title: string
  detail: string
  impact: string
}

export interface GraphNode {
  id: string
  kind: 'decision' | 'source' | 'evidence' | 'policy' | 'missing'
  label: string
  meta: Record<string, unknown>
}

export interface GraphEdge {
  source: string
  target: string
  kind: 'derived_from' | 'supports' | 'contradicts' | 'violates' | 'satisfies' | 'reduces_confidence'
  relation?: string
  weight: number
  label: string
  meta?: Record<string, unknown>
}

export interface Block {
  seq: number
  hash: string
  prev_hash: string
  created_at: string
}

export interface Blame {
  evidence_id: string
  field: string
  source: string
  feature: string
  contribution?: number
  reliability_at_decision?: number
  blame: number
  share: number
}

export interface Counterfactual {
  neutralized: string
  modified_evidence?: string
  original_probability?: number
  counterfactual_probability?: number
  probability_change?: number
  p_repay_without: number
  original_confidence?: number
  counterfactual_confidence?: number
  score_decision_original?: Decision
  original_score_decision?: Decision
  score_decision_without: Decision
  counterfactual_score_decision?: Decision
  original_decision?: Decision
  policy_override_unchanged?: boolean
  would_change_decision: boolean
  reconstructed_from_snapshot?: boolean
  policy_note?: string
  hypothetical_disclaimer?: string
}

export interface Attribution {
  correct: boolean | null
  prediction_correct?: boolean
  decision_matched_outcome?: boolean | null
  is_policy_override?: boolean
  error_type: string
  explanation: string
  blame: Blame[]
  top_cause: Blame | null
  counterfactual: Counterfactual | null
}

export interface Outcome {
  decision_id: string
  recorded_by?: string
  source_kind?: SourceKind
  original_model_version?: string
  original_param_version?: number
  original_prediction?: string
  actual: Actual
  actual_value: number
  decision: Decision
  decision_reason?: string
  predicted_p: number
  prediction_error?: number
  correct: boolean | null
  prediction_correct?: boolean
  calibration_recorded?: boolean
  calibration_error?: number
  attribution: Attribution
  learning: {
    param_version_before: number
    param_version_after: number
    delayed_feedback?: boolean
    residual_p_used?: number
    lr_scale?: number
    algorithm_version?: string
    weights: Record<string, number>
    reliability: Record<string, number>
    bias: number
  }
  ledger?: Block
}

export interface CalibrationInfo {
  bin_lo: number
  bin_hi: number
  bin_count: number
  min_required: number
  total_eligible_outcomes?: number
  calibrated_applied: boolean
  calibrated_confidence?: number | null
  calibration_status?: string
  observed_accuracy: number | null
  note: string
}

export interface EvidenceQualityMethodology {
  factors: string[]
  low_rule: string
  moderate_rule: string
  high_rule: string
  note: string
}

export interface EvidenceQuality {
  completeness: number
  avg_reliability: number
  raw_avg_reliability?: number
  reliability_factor: number
  conflict_penalty: number
  missing_penalty: number
  conflicts_count: number
  missing_count: number
  critical_missing_count: number
  evidence_consistency?: 'high' | 'moderate' | 'low'
  quality_tier: 'high' | 'moderate' | 'low'
  quality_reason?: string
  methodology?: EvidenceQualityMethodology
}

export interface ReliabilityIncludedItem {
  id: string
  field: string
  source: string
  reliability: number
  weight: number
}

export interface ReliabilityExcludedItem {
  id: string
  field: string
  source: string
  reliability: number
  role: string
  reason: string
}

export interface ReliabilityBreakdown {
  aggregation_method: string
  formula_description: string
  param_version: number
  included: ReliabilityIncludedItem[]
  excluded: ReliabilityExcludedItem[]
  raw_avg_reliability: number
  avg_reliability: number
  reliability_factor: number
}

export interface Trace {
  schema_version?: string
  decision_id: string
  created_at: string
  model_version: string
  algorithm_version?: string
  param_version: number
  policy_version: string
  decided_by?: string
  source_kind?: SourceKind
  applicant: Record<string, unknown>
  decision: Decision
  decision_reason: string
  decision_detail?: {
    verdict: Decision
    basis: string
    decision_basis?: string
    decision_reason: string
    primary_trigger?: Record<string, unknown>
    contributing_factors?: string[]
    hard_policy_violations?: string[]
    soft_policy_violations?: string[]
    analyst_guidance?: { id: string; action: string }[]
    is_policy_override: boolean
    is_human_referral: boolean
    referral_reason: string | null
    model_vs_decision_note: string | null
    explanation: string
  }
  summary: string
  prediction: {
    p_repay: number
    repayment_probability?: number
    default_probability?: number
    raw_repayment_probability?: number
    raw_default_probability?: number
    logit: number
    expected_outcome: string
    predicted_outcome?: string
    score_candidate_verdict?: Decision
  }
  confidence: {
    prediction_confidence?: number
    raw: number
    heuristic_score?: number
    calibrated: number
    calibrated_confidence?: number | null
    calibration_status?: string
    policy_certainty?: number
    decision_confidence?: number
    final: number
    base: number
    reliability_factor: number
    conflict_penalty: number
    missing_penalty: number
    avg_reliability: number
    policy_override_applied?: boolean
    calibration_info?: CalibrationInfo
    note?: string
  }
  evidence_quality?: EvidenceQuality
  reliability_breakdown?: ReliabilityBreakdown
  evidence: Evidence[]
  notes_analysis?: NotesAnalysis
  conflicts: Conflict[]
  missing: Missing[]
  information_reconciliation?: InformationReconciliation
  policies: PolicyResult[]
  policy_evaluation?: {
    policy_version: string
    hard_violation: boolean
    soft_violation: boolean
    violated_policies: string[]
    violated_policy: string | null
    passed_count: number
    violated_count: number
    unknown_count: number
    policy_certainty: number
  }
  reasoning: ReasoningStep[]
  graph: { nodes: GraphNode[]; edges: GraphEdge[] }
  params_used: { bias: number; weights: Record<string, number>; reliability: Record<string, number> }
  ledger: Block
  outcome?: Outcome | null
}

export interface DecisionSummary {
  decision_id: string
  created_at: string
  applicant_name: string
  requested_amount?: number | null
  decision: Decision
  decision_reason?: string
  confidence: number
  p_repay: number
  source_kind?: SourceKind
  decided_by?: string
  outcome: Actual | null
  correct: boolean | null
  seq: number
}

export interface WhatIfBranch {
  decision: Decision
  reason: string
  summary?: string
  confidence: number
  p_repay: number
  conflicts: string[]
  missing: string[]
  policies?: PolicyResult[]
  evidence?: Evidence[]
  notes_analysis?: NotesAnalysis
  param_version?: number
  params_source?: string
}

export interface WhatIfResponse {
  base: WhatIfBranch
  modified: WhatIfBranch
  changes: Record<string, number | string | null>
  params_source?: string
}

export interface LedgerRow {
  seq: number
  type: 'DECISION' | 'OUTCOME'
  decision_id: string
  hash: string
  prev_hash: string
  created_at: string
  actor?: string
  source_kind?: SourceKind
  summary: string
  details?: Record<string, unknown>
}

export interface Verify {
  valid: boolean
  length: number
  broken_at: number | null
  head: string
}

export interface Params {
  version: number
  bias: number
  weights: Record<string, number>
  reliability: Record<string, number>
}

export interface SimWindow {
  upto: number
  brier_adaptive: number
  brier_frozen: number
  acc_adaptive: number
  acc_frozen: number
}

export interface Sim {
  n: number
  seed: number
  windows: SimWindow[]
  brier_frozen_last_half: number
  brier_adaptive_last_half: number
}

export interface EvalModelMetrics {
  n: number
  brier: number
  log_loss?: number
  accuracy: number
  prediction_correct_n?: number
  precision?: number | null
  recall?: number | null
  f1?: number | null
  balanced_accuracy?: number | null
  auc: number | null
  ece?: number
  confusion_matrix?: { tp: number; fp: number; tn: number; fn: number }
  referral_rate?: number
  refer_n?: number
  automated_coverage?: number
  automated_n?: number
  automated_accuracy?: number | null
  observed_outcome_agreement?: number | null
  observed_outcome_agreement_num?: number
  observed_outcome_agreement_den?: number
  approval_rate?: number
  approve_n?: number
  rejection_rate?: number
  reject_n?: number
  hard_policy_n?: number
  hard_policy_agreement?: number | null
  hard_policy_agreement_num?: number
  model_automated_n?: number
  model_automated_agreement?: number | null
  model_automated_agreement_num?: number
}

export interface MetricAggStat {
  mean: number
  std: number
  min: number
  max: number
}

export interface MultiseedBenchmark {
  rows_total: number
  rows_skipped: number
  holdout: number
  seeds: number[]
  aggregate: {
    learned: Record<string, MetricAggStat | null>
    frozen: Record<string, MetricAggStat | null>
    baseline: Record<string, MetricAggStat | null>
  }
  per_seed: {
    seed: number
    train_n: number
    holdout_n: number
    calib_n: number
    final_version: number
    evaluation: NonNullable<ImportReport['evaluation']>
  }[]
}

export interface ImportReport {
  rows_total: number
  rows_skipped: number
  skipped_examples: string[]
  learned_from: number
  calib_samples_n?: number
  held_out: number
  seed?: number
  holdout?: number
  param_version: number
  repay_rate: number
  evaluation: {
    learned: EvalModelMetrics
    frozen: EvalModelMetrics
    baseline: EvalModelMetrics
    n: number
    calib_samples_n?: number
    train_repay_rate?: number
    holdout_repay_rate?: number
  } | null
}

export interface SourceSubsetMetrics {
  decisions: number
  outcomes: number
  pending: number
  accuracy: number | null
  balanced_accuracy: number | null
  precision: number | null
  recall: number | null
  f1: number | null
  auc: number | null
  brier: number | null
  log_loss: number | null
  ece: number | null
  observed_outcome_agreement: number | null
  agreement_num: number
  agreement_den: number
  referral_rate: number | null
  approval_rate: number | null
  rejection_rate: number | null
  automated_coverage: number | null
  decision_counts: Record<Decision, number>
}

export interface Metrics {
  decisions: number
  outcomes: number
  pending: number
  accuracy: number | null
  prediction_accuracy?: number | null
  balanced_accuracy?: number | null
  precision?: number | null
  recall?: number | null
  f1?: number | null
  auc?: number | null
  brier: number | null
  log_loss?: number | null
  ece: number | null
  bin_ece?: number | null
  observed_outcome_agreement?: number | null
  agreement_num?: number
  agreement_den?: number
  approval_rate?: number | null
  rejection_rate?: number | null
  automated_coverage?: number | null
  referral_rate: number | null
  calibration_eligible_outcomes?: number
  calibration_samples?: number
  error_types: Record<string, number>
  blame_by_source: Record<string, number>
  calibration_bins: { lo: number; hi: number; n: number; avg_confidence: number; accuracy: number }[]
  windows?: { upto: number; brier: number; accuracy: number }[]
  decision_counts?: Record<Decision, number>
  source_counts?: Record<string, number>
  by_source?: Record<SourceKind, SourceSubsetMetrics>
  params: Params
  initial_params: Params
  param_history?: Params[]
  simulation: Sim | null
  last_import?: ImportReport | null
}

export interface ApplicantForm {
  applicant_name: string
  requested_amount: string
  tenure_months: string
  stated_income: string
  income_source: 'salary_slip' | 'self_declared'
  credit_score: string
  bank_avg_income: string
  existing_emi: string
  employment_years: string
  employment_source: 'hr_letter' | 'self_declared'
  bounced_cheques: string
  notes: string
}

export type AgentLanguage = 'auto' | 'en' | 'hi' | 'hinglish'

export interface AgentAction {
  type: 'navigate' | 'apply_form_draft' | 'confirm_whatif' | 'download_report'
  label: string
  target?: string
  path?: string
  tab?: string
  payload?: Record<string, unknown>
}

export interface AgentActivity {
  request_id: string
  latency_ms: number
  model: string
  data_source: string
  fallback_used: boolean
  tools_executed: { name: string; status: string }[]
}

export interface AgentStatus {
  enabled: boolean
  streaming?: boolean
  voice_enabled?: boolean
  llm_ready: boolean
  provider: string
  model: string
  max_history: number
  supported_languages: AgentLanguage[]
  voice_mode: string
}

export interface AgentChatResponse {
  message: string
  language: 'en' | 'hi' | 'hinglish'
  suggested_questions: string[]
  actions: AgentAction[]
  sources: string[]
  conversation_id?: string
  message_id?: number | null
  request_id?: string
  mode: string
  fallback_used: boolean
  fallback_reason?: string | null
  has_financial_data?: boolean
  token_usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number } | null
  activity?: AgentActivity
}

export interface AgentConversation {
  conversation_id: string
  title: string
  decision_id?: string | null
  created_at: string
  updated_at: string
  message_count: number
}

export interface AgentWhatIfComparison {
  decision_id: string
  dry_run: boolean
  ledger_mutated: boolean
  changes: Record<string, unknown>
  base: {
    requested_amount?: number
    credit_score?: number | null
    existing_emi?: number | null
    p_repay: number
    confidence: number
    decision: Decision
  }
  modified: {
    requested_amount?: number
    credit_score?: number | null
    existing_emi?: number | null
    p_repay: number
    confidence: number
    decision: Decision
  }
}

export interface HelpArticle {
  id: string
  category: string
  category_label: string
  title: string
  summary: string
  body: string
}

export interface SupportTicket {
  ticket_id: string
  username: string | null
  full_name: string
  contact_email: string
  subject: string
  category: string
  description: string
  priority: 'low' | 'medium' | 'high' | 'urgent'
  status: 'open' | 'in_progress' | 'awaiting_user' | 'resolved' | 'closed'
  assigned_to: string | null
  is_public: boolean
  created_at: string
  updated_at: string
  messages?: {
    id: number
    sender_username: string
    sender_role: string
    message: string
    attachment_name: string | null
    created_at: string
  }[]
}

export interface NotificationItem {
  id: number
  category: string
  title: string
  message: string
  link_path: string
  is_read: boolean
  created_at: string
}

export interface NotificationFeed {
  unread_count: number
  items: NotificationItem[]
}

export interface UserPreferences {
  language: AgentLanguage
  voice_rate: number
  voice_name: string
  auto_speak: boolean
  theme: 'light' | 'dark'
  notifications_enabled: boolean
  tour_completed: boolean
  save_history: boolean
  updated_at?: string | null
}

export interface ExtractedDocumentItem {
  field: string
  label: string
  value: string | number
  page: number
  extraction_method: string
  uncertainty: string
  verification_status: string
  source_document: string
}

export interface DocumentExtractionResult {
  filename: string
  file_type: string
  document_category: string
  page_count: number
  extraction_mode: string
  verification_status: string
  authenticity_note: string
  ocr_note?: string | null
  extracted_items: ExtractedDocumentItem[]
  text_preview: string
  temporary_file_cleaned: boolean
}

export interface PublicMeta {
  product_name: string
  product_version: string
  tagline: string
  github_url: string
  contact_email?: string | null
  team: {
    name: string
    role: string
    bio?: string
    avatar_url?: string
    github?: string
    linkedin?: string
  }[]
  disclaimer: string
}

export interface AgentRuntimeConfig {
  agent_enabled: boolean
  agent_streaming: boolean
  voice_enabled: boolean
  documents_enabled: boolean
  support_enabled: boolean
  reports_enabled: boolean
  max_history: number
  rate_limit_per_min: number
}

export interface AgentAnalytics {
  days: number
  total_conversations: number
  total_messages: number
  total_requests: number
  active_users: number
  successful_requests: number
  failed_requests: number
  blocked_actions: number
  rate_limit_events: number
  fallback_responses: number
  voice_interactions: number
  avg_latency_ms: number
  p50_latency_ms: number
  p95_latency_ms: number
  token_usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number }
  tool_counts: Record<string, number>
  feedback_counts: { up: number; down: number }
  support_tickets: Record<string, number>
  daily_trend: { date: string; requests: number }[]
  runtime_config: AgentRuntimeConfig
}

export interface AgentHistoryMessage {
  id: number
  role: 'user' | 'assistant'
  content: string
  language: string
  meta?: Record<string, unknown>
  created_at: string
}

export interface AgentHistoryResponse {
  conversation_id: string | null
  messages: AgentHistoryMessage[]
}
