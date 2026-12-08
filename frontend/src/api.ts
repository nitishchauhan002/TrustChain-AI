import { API_BASE_URL, buildApiUrl } from './config/api'
import type {
  Actual,
  ApplicantForm,
  AuthResponse,
  DecisionSummary,
  Health,
  ImportReport,
  LedgerRow,
  LlmCheck,
  Metrics,
  MultiseedBenchmark,
  Outcome,
  Sim,
  Trace,
  User,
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
}
