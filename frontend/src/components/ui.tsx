import { useEffect } from 'react'
import type { Decision, SourceKind } from '../types'

export const VERDICT: Record<Decision, { label: string; shortLabel: string; color: string; wash: string; border: string; badge: string }> = {
  APPROVE: {
    label: 'APPROVED',
    shortLabel: 'Approved',
    color: 'var(--success)',
    wash: 'var(--success-wash)',
    border: 'var(--success-border)',
    badge: 'b-ok',
  },
  REJECT: {
    label: 'REJECTED',
    shortLabel: 'Rejected',
    color: 'var(--danger)',
    wash: 'var(--danger-wash)',
    border: 'var(--danger-border)',
    badge: 'b-hard',
  },
  REFER_TO_HUMAN: {
    label: 'HUMAN REVIEW REQUIRED',
    shortLabel: 'Human Review',
    color: 'var(--warning)',
    wash: 'var(--warning-wash)',
    border: 'var(--warning-border)',
    badge: 'b-soft',
  },
}

export const DISPLAY_LABELS: Record<string, string> = {
  credit_score: 'Credit Bureau Score',
  employment_years: 'Employment Duration',
  stated_income: 'Stated Monthly Income',
  bank_avg_income: 'Bank-Statement Income',
  existing_emi: 'Existing Monthly EMI',
  bounced_cheques: 'Bounced Cheques',
  income: 'Monthly Income',
  affordability: 'Loan Affordability',
  credit: 'Credit History',
  employment: 'Employment Stability',
  banking: 'Banking Behaviour',
  notes: 'Underwriter Notes',
  notes_signal: 'AI-Inferred Underwriter Evidence',
  notes_inferred: 'AI-Inferred Underwriter Evidence',
  self_declared: 'Self-Declared Information',
  hr_letter: 'HR Employment Letter',
  salary_slip: 'Salary Slip',
  credit_bureau: 'Credit Bureau',
  bank_statement: 'Bank Statement',
  income_verification: 'Income Documentation Verification',
  employment_verification: 'Employment Verification',
  credit_history_review: 'Detailed Credit History Review',
  existing_obligations_verification: 'Existing EMI Verification',
  banking_behaviour_review: 'Banking Behaviour Review',
}

export function Ring({
  value,
  color,
  subtitle = 'Decision Confidence',
  statusLine,
  tooltip,
}: {
  value: number
  color: string
  subtitle?: string
  statusLine?: string
  tooltip?: string
}) {
  const safe = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0
  const r = 52
  const c = 2 * Math.PI * r
  return (
    <svg
      className="ring"
      width="136"
      height="136"
      viewBox="0 0 136 136"
      role="img"
      aria-label={`${subtitle} ${Math.round(safe * 100)} percent${statusLine ? `, ${statusLine}` : ''}`}
    >
      {tooltip && <title>{tooltip}</title>}
      <circle cx="68" cy="68" r={r} fill="none" stroke="var(--border)" strokeWidth="10" />
      <circle
        cx="68"
        cy="68"
        r={r}
        fill="none"
        stroke={color}
        strokeWidth="10"
        strokeLinecap="round"
        strokeDasharray={`${c * safe} ${c}`}
        transform="rotate(-90 68 68)"
      />
      <text x="68" y={statusLine ? '58' : '64'} textAnchor="middle" fontSize="26" fill="var(--text)">
        {Math.round(safe * 100)}%
      </text>
      <text x="68" y={statusLine ? '76' : '83'} textAnchor="middle" fontSize="9.5" fill="var(--muted)" style={{ fontFamily: 'var(--sans)', fontWeight: 600 }}>
        {subtitle}
      </text>
      {statusLine && (
        <text x="68" y="90" textAnchor="middle" fontSize="9.2" fill="var(--muted)" style={{ fontFamily: 'var(--sans)', fontWeight: 500 }}>
          {statusLine}
        </text>
      )}
    </svg>
  )
}

export function VerdictBadge({ decision }: { decision: Decision }) {
  const v = VERDICT[decision]
  return <span className={`badge ${v.badge}`}>{v.shortLabel}</span>
}

export function SourceKindBadge({ kind }: { kind?: SourceKind }) {
  const k = kind ?? 'live'
  const map: Record<SourceKind, { label: string; cls: string }> = {
    live: { label: 'Live', cls: 'b-chain' },
    simulation: { label: 'Simulated', cls: 'b-unk' },
    dataset_import: { label: 'CSV Import', cls: 'b-inf' },
  }
  const item = map[k] ?? map.live
  return <span className={`badge ${item.cls}`}>{item.label}</span>
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean
  title: string
  message: string
  confirmLabel?: string
  danger?: boolean
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, busy, onCancel])

  if (!open) return null
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
      <div className="modal-card">
        <h3 id="confirm-title">{title}</h3>
        <p className="muted" style={{ marginTop: 8 }}>{message}</p>
        <div className="modal-actions">
          <button type="button" className="btn ghost" disabled={busy} onClick={onCancel}>Cancel</button>
          <button type="button" className={`btn ${danger ? 'danger' : ''}`} disabled={busy} onClick={onConfirm}>
            {busy ? 'Processing…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

export const pct = (x: number | null | undefined, d = 0): string => {
  if (x == null) return '–'
  if (!Number.isFinite(x)) return 'Invalid'
  return `${(x * 100).toFixed(d)}%`
}

export function complementaryPctPair(
  repayProb: number | null | undefined,
  decimals = 1,
): { repay: string; def: string; valid: boolean } {
  if (repayProb == null || !Number.isFinite(repayProb) || repayProb < 0 || repayProb > 1) {
    return { repay: 'Invalid', def: 'Invalid', valid: false }
  }
  const scale = Math.pow(10, decimals)
  const totalUnits = 100 * scale
  const repayUnits = Math.min(totalUnits, Math.max(0, Math.round(repayProb * totalUnits + Number.EPSILON)))
  const defUnits = totalUnits - repayUnits
  return {
    repay: `${(repayUnits / scale).toFixed(decimals)}%`,
    def: `${(defUnits / scale).toFixed(decimals)}%`,
    valid: true,
  }
}

export const pp = (x: number | null | undefined, d = 1): string => {
  if (x == null || !Number.isFinite(x)) return '–'
  const pts = x * 100
  return `${pts >= 0 ? '' : ''}${pts.toFixed(d)} pp`
}

export const short = (h: string) => (h.length > 16 ? `${h.slice(0, 8)}…${h.slice(-6)}` : h)
export const signed = (x: number, d = 2) => (!Number.isFinite(x) ? 'Invalid' : `${x >= 0 ? '+' : ''}${x.toFixed(d)}`)
export const nice = (s: string) => DISPLAY_LABELS[s] ?? s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
export const money = (n: number | null | undefined) =>
  n == null ? '–' : !Number.isFinite(n) ? 'Invalid' : new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(n)
