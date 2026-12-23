import { API_BASE_URL, buildApiUrl } from './config/api'
import type {
  Actual,
  AgentAnalytics,
  AgentChatResponse,
  AgentConversation,
  AgentHistoryResponse,
  AgentLanguage,
  AgentRuntimeConfig,
  AgentStatus,
  AgentWhatIfComparison,
  ApplicantForm,
  AuthResponse,
  DecisionSummary,
  DocumentExtractionResult,
  Health,
  HelpArticle,
  ImportReport,
  LedgerRow,
  LlmCheck,
  Metrics,
  MultiseedBenchmark,
  NotificationFeed,
  Outcome,
  PublicMeta,
  Sim,
  SupportTicket,
  Trace,
  User,
  UserPreferences,
  Verify,
  WhatIfResponse,
} from './types'

const TOKEN_KEY = 'tc_auth_token'
const CSRF_KEY = 'tc_csrf_token'

let onUnauthorized: (() => void) | null = null
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn
}

function readStorage(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key)
  } catch {
    return null
  }
}

function writeStorage(key: string, val: string | null) {
  try {
    if (val) window.sessionStorage.setItem(key, val)
    else window.sessionStorage.removeItem(key)
  } catch {
    /* ignore restricted storage environments */
  }
}

function saveSession(res: AuthResponse) {
  writeStorage(TOKEN_KEY, res.token || null)
  writeStorage(CSRF_KEY, res.csrf_token || null)
}

export function clearStoredSession() {
  writeStorage(TOKEN_KEY, null)
  writeStorage(CSRF_KEY, null)
}

function getCookie(name: string): string | null {
  const match = document.cookie.match(new RegExp('(?:^|; )' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '=([^;]*)'))
  return match ? decodeURIComponent(match[1]) : null
}

async function call<T>(path: string, init?: RequestInit, isText = false): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase()
  const isAuthSubmit = path.startsWith('/v1/auth/login') || path.startsWith('/v1/auth/register')
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string>) ?? {}),
  }
  const token = readStorage(TOKEN_KEY)
  if (token && !isAuthSubmit && !headers.Authorization) {
    headers.Authorization = `Bearer ${token}`
  }
  if (method !== 'GET' && method !== 'HEAD') {
    const csrf = getCookie('tc_csrf') ?? readStorage(CSRF_KEY)
    if (csrf) headers['X-CSRF-Token'] = csrf
  }

  let res: Response
  try {
    res = await fetch(buildApiUrl(path), {
      credentials: 'include',
      ...init,
      headers,
    })
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err
    throw new Error(`Unable to connect to TrustChain backend (${API_BASE_URL}). Verify the backend service is running and reachable.`)
  }

  if (!res.ok) {
    if (res.status === 401 && !isAuthSubmit) {
      clearStoredSession()
      onUnauthorized?.()
    }
    let msg = res.status === 401 && !isAuthSubmit
      ? 'Session expired or invalid. Please sign in again.'
      : res.status >= 500
        ? `Backend service error (${res.status}). Please try again shortly.`
        : res.statusText || `Request failed (${res.status})`
    try {
      const contentType = res.headers.get('content-type') ?? ''
      if (contentType.includes('application/json')) {
        const body = await res.json()
        if (typeof body.detail === 'string') {
          msg = body.detail
        } else if (Array.isArray(body.detail) && body.detail[0]?.msg) {
          msg = body.detail.map((d: { loc?: string[]; msg: string }) => `${(d.loc ?? []).slice(-1)[0] ?? 'field'}: ${d.msg}`).join('; ')
        } else if (body.detail) {
          msg = JSON.stringify(body.detail)
        }
      }
    } catch {
      /* keep fallback error message */
    }
    throw new Error(msg)
  }

  if (isText) {
    return (await res.text()) as unknown as T
  }
  const contentType = res.headers.get('content-type') ?? ''
  if (!contentType.includes('application/json')) {
    throw new Error(`Unexpected response from API (${API_BASE_URL}${path}). Verify VITE_API_URL and backend routing.`)
  }
  return res.json() as Promise<T>
}

const num = (s: string): number | null => (s.trim() === '' ? null : Number(s))

export function formToApplicantPayload(f: ApplicantForm) {
  return {
    applicant_name: f.applicant_name.trim(),
    requested_amount: num(f.requested_amount),
    tenure_months: num(f.tenure_months),
    stated_income: num(f.stated_income),
    income_source: f.income_source,
    credit_score: num(f.credit_score),
    bank_avg_income: num(f.bank_avg_income),
    existing_emi: num(f.existing_emi),
    employment_years: num(f.employment_years),
    employment_source: f.employment_source,
    bounced_cheques: num(f.bounced_cheques),
    notes: f.notes,
  }
}

export const api = {
  health: (signal?: AbortSignal) => call<Health>('/health', { signal }),
  llmCheck: () => call<LlmCheck>('/v1/llm/check', { method: 'POST' }),
  register: async (username: string, password: string, display_name: string) => {
    const res = await call<AuthResponse>('/v1/auth/register', { method: 'POST', body: JSON.stringify({ username, password, display_name }) })
    saveSession(res)
    return res
  },
  login: async (username: string, password: string) => {
    const res = await call<AuthResponse>('/v1/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) })
    saveSession(res)
    return res
  },
  logout: async () => {
    try {
      return await call<{ status: string }>('/v1/auth/logout', { method: 'POST' })
    } finally {
      clearStoredSession()
    }
  },
  me: (signal?: AbortSignal) => call<User>('/v1/auth/me', { signal }),

  decide: (f: ApplicantForm) =>
    call<Trace>('/v1/decide', { method: 'POST', body: JSON.stringify(formToApplicantPayload(f)) }),
  whatif: (
    applicant: Record<string, unknown>,
    changes: Record<string, number | string | null>,
    decision_id?: string,
  ) =>
    call<WhatIfResponse>('/v1/whatif', {
      method: 'POST',
      body: JSON.stringify({ applicant, changes, decision_id }),
    }),
  trace: (id: string, signal?: AbortSignal) => call<Trace>(`/v1/trace/${encodeURIComponent(id)}`, { signal }),
  decisions: (limit = 100, offset = 0, signal?: AbortSignal) =>
    call<DecisionSummary[]>(`/v1/decisions?limit=${limit}&offset=${offset}`, { signal }),
  outcome: (decision_id: string, actual: Actual) =>
    call<Outcome>('/v1/outcome', { method: 'POST', body: JSON.stringify({ decision_id, actual }) }),

  ledger: (limit = 200, offset = 0, signal?: AbortSignal) =>
    call<LedgerRow[]>(`/v1/audit/ledger?limit=${limit}&offset=${offset}`, { signal }),
  verify: (signal?: AbortSignal) => call<Verify>('/v1/audit/verify', { signal }),
  auditCheckpoint: () =>
    call<{ valid: boolean; length: number; head_hash: string; broken_at: number | null; generated_at: string; external_anchor_note: string }>(
      '/v1/audit/checkpoint',
    ),
  metrics: (signal?: AbortSignal) => call<Metrics>('/v1/metrics', { signal }),
  policies: (signal?: AbortSignal) => call<Record<string, unknown>>('/v1/policies', { signal }),

  sampleDataset: () => call<string>('/v1/dataset/sample', undefined, true),
  importDataset: (csv: string, holdout: number, reset: boolean, seed: number) =>
    call<ImportReport>('/v1/dataset/import', {
      method: 'POST',
      body: JSON.stringify({ csv, holdout, reset, seed }),
    }),
  benchmarkDataset: (csv: string, holdout: number) =>
    call<MultiseedBenchmark>('/v1/dataset/benchmark', {
      method: 'POST',
      body: JSON.stringify({ csv, holdout, reset: false, seed: 42 }),
    }),
  simulate: (n: number, seed: number, reset = true) =>
    call<Sim>('/v1/simulate', { method: 'POST', body: JSON.stringify({ n, seed, reset }) }),
  reset: () => call<{ status: string }>('/v1/reset', { method: 'POST', body: JSON.stringify({ confirm: true }) }),

  agentStatus: (signal?: AbortSignal) => call<AgentStatus>('/v1/agent/status', { signal }),
  agentChat: (body: {
    message: string
    conversation_id?: string | null
    context: { page: string; decision_id?: string | null; active_tab?: string | null }
    language: AgentLanguage
    voice_used?: boolean
    concise?: boolean
  }) =>
    call<AgentChatResponse>('/v1/agent/chat', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  agentChatStream: async (
    body: {
      message: string
      conversation_id?: string | null
      context: { page: string; decision_id?: string | null; active_tab?: string | null }
      language: AgentLanguage
      voice_used?: boolean
      concise?: boolean
    },
    handlers: {
      onActivity?: (ev: Record<string, unknown>) => void
      onDelta?: (chunk: string) => void
      onDone?: (res: AgentChatResponse) => void
    },
    signal?: AbortSignal,
  ): Promise<AgentChatResponse> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    const token = readStorage(TOKEN_KEY)
    if (token) headers.Authorization = `Bearer ${token}`
    const csrf = getCookie('tc_csrf') ?? readStorage(CSRF_KEY)
    if (csrf) headers['X-CSRF-Token'] = csrf

    const res = await fetch(buildApiUrl('/v1/agent/chat/stream'), {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify(body),
      signal,
    })
    if (!res.ok || !res.body) {
      if (res.status === 409) {
        const direct = await api.agentChat(body)
        handlers.onDone?.(direct)
        return direct
      }
      throw new Error(`Stream failed (${res.status})`)
    }
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buf = ''
    let finalRes: AgentChatResponse | null = null
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buf += decoder.decode(value, { stream: true })
      const blocks = buf.split('\n\n')
      buf = blocks.pop() ?? ''
      for (const blk of blocks) {
        let evName = 'message'
        let dataLine = ''
        for (const ln of blk.split('\n')) {
          if (ln.startsWith('event:')) evName = ln.slice(6).trim()
          else if (ln.startsWith('data:')) dataLine += ln.slice(5).trim()
        }
        if (!dataLine) continue
        const parsed = JSON.parse(dataLine)
        if (evName === 'activity') handlers.onActivity?.(parsed)
        else if (evName === 'delta') handlers.onDelta?.(String(parsed.chunk ?? ''))
        else if (evName === 'done') {
          finalRes = parsed as AgentChatResponse
          handlers.onDone?.(finalRes)
        }
      }
    }
    if (!finalRes) throw new Error('Stream ended unexpectedly')
    return finalRes
  },
  agentWhatIfConfirm: (decision_id: string, changes: Record<string, unknown>) =>
    call<AgentWhatIfComparison>('/v1/agent/whatif-confirm', {
      method: 'POST',
      body: JSON.stringify({ decision_id, changes }),
    }),
  agentHistory: (conversationId?: string | null, signal?: AbortSignal) =>
    call<AgentHistoryResponse>(
      conversationId ? `/v1/agent/history?conversation_id=${encodeURIComponent(conversationId)}` : '/v1/agent/history',
      { signal },
    ),
  agentClearHistory: (conversationId?: string | null) =>
    call<{ deleted: number; conversation_id: string | null }>(
      conversationId ? `/v1/agent/history?conversation_id=${encodeURIComponent(conversationId)}` : '/v1/agent/history',
      { method: 'DELETE' },
    ),
  agentConversations: (q = '', signal?: AbortSignal) =>
    call<AgentConversation[]>(`/v1/agent/conversations?q=${encodeURIComponent(q)}`, { signal }),
  agentCreateConversation: (title = 'New Chat', decision_id?: string | null) =>
    call<{ conversation_id: string; title: string; decision_id?: string | null }>('/v1/agent/conversations', {
      method: 'POST',
      body: JSON.stringify({ title, decision_id: decision_id ?? null }),
    }),
  agentRenameConversation: (conversationId: string, title: string) =>
    call<{ conversation_id: string; title: string }>(
      `/v1/agent/conversations/${encodeURIComponent(conversationId)}`,
      { method: 'PATCH', body: JSON.stringify({ title }) },
    ),
  agentDeleteConversation: (conversationId: string) =>
    call<{ deleted: number; conversation_id: string }>(
      `/v1/agent/conversations/${encodeURIComponent(conversationId)}`,
      { method: 'DELETE' },
    ),
  agentFeedback: (conversation_id: string, feedback: 'up' | 'down', message_id?: number | null, request_id?: string) =>
    call<{ status: string; feedback: string }>('/v1/agent/feedback', {
      method: 'POST',
      body: JSON.stringify({ conversation_id, feedback, message_id: message_id ?? null, request_id }),
    }),
  agentPublicHelp: (message: string, language: AgentLanguage) =>
    call<AgentChatResponse>('/v1/agent/public-help', {
      method: 'POST',
      body: JSON.stringify({ message, language }),
    }),

  publicMeta: (signal?: AbortSignal) => call<PublicMeta>('/v1/public/meta', { signal }),
  helpArticles: (q = '', category = '', signal?: AbortSignal) =>
    call<{ articles: HelpArticle[] }>(`/v1/help/articles?q=${encodeURIComponent(q)}&category=${encodeURIComponent(category)}`, { signal }),
  publicContact: (body: { full_name: string; email: string; subject: string; message: string }) =>
    call<{ reference_id: string; status: string; message: string }>('/v1/support/contact', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  createTicket: (body: {
    subject: string
    category: string
    description: string
    priority: string
    contact_email: string
    attachment_name?: string | null
  }) =>
    call<SupportTicket>('/v1/support/tickets', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  myTickets: (signal?: AbortSignal) => call<SupportTicket[]>('/v1/support/tickets', { signal }),
  getTicket: (id: string, signal?: AbortSignal) => call<SupportTicket>(`/v1/support/tickets/${encodeURIComponent(id)}`, { signal }),
  addTicketMessage: (id: string, message: string) =>
    call<SupportTicket>(`/v1/support/tickets/${encodeURIComponent(id)}/messages`, {
      method: 'POST',
      body: JSON.stringify({ message }),
    }),
  updateTicketStatus: (id: string, status: string, assigned_to?: string | null) =>
    call<SupportTicket>(`/v1/support/tickets/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status, assigned_to: assigned_to ?? null }),
    }),
  adminTickets: (filters: { category?: string; status?: string; priority?: string; q?: string } = {}, signal?: AbortSignal) => {
    const sp = new URLSearchParams()
    if (filters.category) sp.set('category', filters.category)
    if (filters.status) sp.set('status', filters.status)
    if (filters.priority) sp.set('priority', filters.priority)
    if (filters.q) sp.set('q', filters.q)
    return call<SupportTicket[]>(`/v1/admin/support/tickets?${sp.toString()}`, { signal })
  },

  notifications: (signal?: AbortSignal) => call<NotificationFeed>('/v1/notifications', { signal }),
  markNotificationsRead: (id?: number) =>
    call<{ updated: number }>('/v1/notifications/read', {
      method: 'POST',
      body: JSON.stringify(id != null ? { id } : {}),
    }),

  getPreferences: (signal?: AbortSignal) => call<UserPreferences>('/v1/profile/preferences', { signal }),
  savePreferences: (prefs: UserPreferences) =>
    call<UserPreferences>('/v1/profile/preferences', { method: 'PUT', body: JSON.stringify(prefs) }),
  updateProfile: (display_name: string) =>
    call<User>('/v1/profile', { method: 'PUT', body: JSON.stringify({ display_name }) }),
  changePassword: (current_password: string, new_password: string) =>
    call<{ status: string }>('/v1/profile/change-password', {
      method: 'POST',
      body: JSON.stringify({ current_password, new_password }),
    }),

  downloadDecisionPdf: async (decisionId: string) => {
    const headers: Record<string, string> = {}
    const token = readStorage(TOKEN_KEY)
    if (token) headers.Authorization = `Bearer ${token}`
    const res = await fetch(buildApiUrl(`/v1/decisions/${encodeURIComponent(decisionId)}/report.pdf`), {
      credentials: 'include',
      headers,
    })
    if (!res.ok) throw new Error(`Unable to download PDF report (${res.status})`)
    const blob = await res.blob()
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `TrustChain-${decisionId}-Report.pdf`
    link.click()
    URL.revokeObjectURL(url)
  },

  extractDocument: async (file: File, category: string, allowExternalOcr: boolean): Promise<DocumentExtractionResult> => {
    const formData = new FormData()
    formData.append('file', file)
    formData.append('category', category)
    formData.append('allow_external_ocr', String(allowExternalOcr))
    const headers: Record<string, string> = {}
    const token = readStorage(TOKEN_KEY)
    if (token) headers.Authorization = `Bearer ${token}`
    const csrf = getCookie('tc_csrf') ?? readStorage(CSRF_KEY)
    if (csrf) headers['X-CSRF-Token'] = csrf
    const res = await fetch(buildApiUrl('/v1/documents/extract'), {
      method: 'POST',
      credentials: 'include',
      headers,
      body: formData,
    })
    if (!res.ok) {
      let msg = `Document upload failed (${res.status})`
      try {
        const j = await res.json()
        if (typeof j.detail === 'string') msg = j.detail
      } catch {
        /* ignore */
      }
      throw new Error(msg)
    }
    return res.json()
  },

  adminAgentAnalytics: (days = 30, signal?: AbortSignal) =>
    call<AgentAnalytics>(`/v1/admin/agent/analytics?days=${days}`, { signal }),
  adminAgentConfigGet: (signal?: AbortSignal) => call<AgentRuntimeConfig>('/v1/admin/agent/config', { signal }),
  adminAgentConfigPut: (cfg: AgentRuntimeConfig) =>
    call<AgentRuntimeConfig>('/v1/admin/agent/config', { method: 'PUT', body: JSON.stringify(cfg) }),
}
