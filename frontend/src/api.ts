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

const BASE = import.meta.env.VITE_API_BASE ?? '/api'

let onUnauthorized: (() => void) | null = null
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn
}

function getCookie(name: string): string | null {
  const match = document.cookie.match(new RegExp('(?:^|; )' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '=([^;]*)'))
  return match ? decodeURIComponent(match[1]) : null
}

async function call<T>(path: string, init?: RequestInit, isText = false): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase()
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string>) ?? {}),
  }
  if (method !== 'GET' && method !== 'HEAD') {
    const csrf = getCookie('tc_csrf')
    if (csrf) headers['X-CSRF-Token'] = csrf
  }

  const res = await fetch(BASE + path, {
    credentials: 'include',
    ...init,
    headers,
  })

  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/v1/auth/login') && !path.startsWith('/v1/auth/register')) {
      onUnauthorized?.()
    }
    let msg = res.statusText || `Request failed (${res.status})`
    try {
      const body = await res.json()
      if (typeof body.detail === 'string') {
        msg = body.detail
      } else if (Array.isArray(body.detail) && body.detail[0]?.msg) {
        msg = body.detail.map((d: { loc?: string[]; msg: string }) => `${(d.loc ?? []).slice(-1)[0] ?? 'field'}: ${d.msg}`).join('; ')
      } else if (body.detail) {
        msg = JSON.stringify(body.detail)
      }
    } catch {
      /* keep status text */
    }
    throw new Error(msg)
  }

  if (isText) {
    return (await res.text()) as unknown as T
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
  register: (username: string, password: string, display_name: string) =>
    call<AuthResponse>('/v1/auth/register', { method: 'POST', body: JSON.stringify({ username, password, display_name }) }),
  login: (username: string, password: string) =>
    call<AuthResponse>('/v1/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) }),
  logout: () => call<{ status: string }>('/v1/auth/logout', { method: 'POST' }),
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
