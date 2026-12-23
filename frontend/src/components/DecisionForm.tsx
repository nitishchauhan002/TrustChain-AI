import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { ApplicantForm } from '../types'
import { DocumentUploadPanel } from './DocumentUploadPanel'

const BASE: ApplicantForm = {
  applicant_name: 'Asha Verma',
  requested_amount: '300000',
  tenure_months: '36',
  stated_income: '90000',
  income_source: 'salary_slip',
  credit_score: '780',
  bank_avg_income: '88000',
  existing_emi: '2000',
  employment_years: '5',
  employment_source: 'hr_letter',
  bounced_cheques: '0',
  notes: '',
}

const EMPTY_FORM: ApplicantForm = {
  applicant_name: '',
  requested_amount: '',
  tenure_months: '36',
  stated_income: '',
  income_source: 'self_declared',
  credit_score: '',
  bank_avg_income: '',
  existing_emi: '',
  employment_years: '',
  employment_source: 'self_declared',
  bounced_cheques: '',
  notes: '',
}

const PRESETS: { label: string; desc: string; patch: Partial<ApplicantForm> }[] = [
  { label: 'Clean applicant', desc: 'Strong bureau score, verified salary, zero bounces', patch: {} },
  {
    label: 'Conflicting evidence',
    desc: 'Stated vs bank income mismatch + high score with bounced cheques',
    patch: {
      applicant_name: 'Rohan Mehta',
      stated_income: '150000',
      bank_avg_income: '60000',
      credit_score: '760',
      bounced_cheques: '3',
      employment_years: '0.5',
      notes: 'salary delayed twice',
    },
  },
  {
    label: 'Missing information',
    desc: 'Credit score and bank verification unavailable',
    patch: { applicant_name: 'Neha Iyer', credit_score: '', existing_emi: '', bank_avg_income: '' },
  },
  {
    label: 'Policy violation',
    desc: 'Credit score below hard minimum 600',
    patch: { applicant_name: 'Karan Joshi', credit_score: '540', requested_amount: '900000' },
  },
]

const INCOME_TRUST_HINT: Record<ApplicantForm['income_source'], string> = {
  salary_slip: 'Initial source reliability: 0.85 (recorded proof type; not independently verified)',
  self_declared: 'Initial source reliability: 0.50 (unverified applicant declaration)',
}

const EMP_TRUST_HINT: Record<ApplicantForm['employment_source'], string> = {
  hr_letter: 'HR employment letter · initial reliability: 0.60 (not independently verified)',
  self_declared: 'Unverified self-declaration · initial reliability: 0.50',
}

const formatYearsMonthsHint = (raw: string): string | null => {
  const s = raw.trim()
  if (!s || !/^(?:\d+\.?\d*|\.\d+)$/.test(s)) return null
  const yrs = Number(s)
  if (!Number.isFinite(yrs) || yrs < 0 || yrs > 50) return null
  const months = Math.round(yrs * 12)
  const yrLabel = yrs === 1 ? '1 year' : `${Number(yrs.toFixed(4))} years`
  const moLabel = months === 1 ? '1 month' : `${months} months`
  return `${yrLabel} — ${moLabel}`
}

const applicantRecordToForm = (a: Record<string, unknown>): ApplicantForm => {
  const str = (v: unknown) => (v == null ? '' : String(v))
  return {
    applicant_name: str(a.applicant_name),
    requested_amount: str(a.requested_amount),
    tenure_months: str(a.tenure_months ?? '36'),
    stated_income: str(a.stated_income),
    income_source: a.income_source === 'salary_slip' ? 'salary_slip' : 'self_declared',
    credit_score: str(a.credit_score),
    bank_avg_income: str(a.bank_avg_income),
    existing_emi: str(a.existing_emi),
    employment_years: str(a.employment_years),
    employment_source: a.employment_source === 'hr_letter' ? 'hr_letter' : 'self_declared',
    bounced_cheques: str(a.bounced_cheques),
    notes: str(a.notes),
  }
}

export function DecisionForm({
  busy,
  hasActiveTrace = false,
  isModifiedSinceTrace = false,
  initialApplicant = null,
  hydrateKey = '',
  externalDraft = null,
  onFormChange,
  onSubmit,
}: {
  busy: boolean
  hasActiveTrace?: boolean
  isModifiedSinceTrace?: boolean
  initialApplicant?: Record<string, unknown> | null
  hydrateKey?: string
  externalDraft?: { seq: number; fields: Partial<ApplicantForm> } | null
  onFormChange?: (f: ApplicantForm) => void
  onSubmit: (f: ApplicantForm) => void
}) {
  const [f, setF] = useState<ApplicantForm>(BASE)
  const [activePreset, setActivePreset] = useState<string>('Clean applicant')
  const [formErr, setFormErr] = useState('')
  const lastHydratedRef = useRef<string>('')
  const lastDraftSeqRef = useRef<number>(0)

  useEffect(() => {
    if (!hydrateKey || !initialApplicant || lastHydratedRef.current === hydrateKey) return
    lastHydratedRef.current = hydrateKey
    setF(applicantRecordToForm(initialApplicant))
    setActivePreset('')
    setFormErr('')
  }, [hydrateKey, initialApplicant])

  useEffect(() => {
    if (!externalDraft || externalDraft.seq <= lastDraftSeqRef.current) return
    lastDraftSeqRef.current = externalDraft.seq
    setF((prev) => ({ ...prev, ...externalDraft.fields }))
    setActivePreset('')
    setFormErr('')
  }, [externalDraft])

  useEffect(() => {
    onFormChange?.(f)
  }, [f, onFormChange])

  const set = <K extends keyof ApplicantForm>(k: K, v: ApplicantForm[K]) => {
    setActivePreset('')
    setF((p) => ({ ...p, [k]: v }))
  }

  const applyForm = (next: ApplicantForm, presetName: string) => {
    setF(next)
    setActivePreset(presetName)
    setFormErr('')
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    setFormErr('')
    if (!f.applicant_name.trim()) {
      setFormErr('Applicant name is required.')
      return
    }
    const amt = Number(f.requested_amount)
    if (!f.requested_amount.trim() || !Number.isFinite(amt) || amt <= 0 || amt > 1e9) {
      setFormErr('Loan amount must be between 1 and 1,000,000,000.')
      return
    }
    const ten = Number(f.tenure_months)
    if (!f.tenure_months.trim() || !Number.isInteger(ten) || ten < 3 || ten > 360) {
      setFormErr('Loan tenure must be a whole number of months between 3 and 360.')
      return
    }
    if (f.credit_score.trim() !== '') {
      const cs = Number(f.credit_score)
      if (!/^\d+$/.test(f.credit_score.trim()) || !Number.isInteger(cs) || cs < 300 || cs > 900) {
        setFormErr('Credit score must be a whole number between 300 and 900.')
        return
      }
    }
    if (f.employment_years.trim() !== '') {
      const rawEmp = f.employment_years.trim()
      const ey = Number(rawEmp)
      if (!/^(?:\d+\.?\d*|\.\d+)$/.test(rawEmp) || !Number.isFinite(ey) || ey < 0 || ey > 50) {
        setFormErr('Employment duration must be between 0 and 50 years (e.g. 0.5 for 6 months).')
        return
      }
    }
    if (f.bounced_cheques.trim() !== '') {
      const bc = Number(f.bounced_cheques)
      if (!/^\d+$/.test(f.bounced_cheques.trim()) || !Number.isInteger(bc) || bc < 0 || bc > 100) {
        setFormErr('Bounced cheques must be a whole number between 0 and 100.')
        return
      }
    }
    for (const [k, label] of [
      ['stated_income', 'Stated monthly income'],
      ['bank_avg_income', 'Bank-statement income'],
      ['existing_emi', 'Existing monthly EMI'],
    ] as const) {
      if (f[k].trim() !== '') {
        const val = Number(f[k])
        if (!Number.isFinite(val) || val < 0) {
          setFormErr(`${label} must be a non-negative number.`)
          return
        }
      }
    }
    onSubmit(f)
  }

  const numField = (
    k: keyof ApplicantForm,
    label: string,
    opts?: {
      unit?: string
      hint?: string
      required?: boolean
      min?: number
      max?: number
      step?: string
      decimalText?: boolean
      helpText?: string
    },
  ) => (
    <div className="field">
      <label htmlFor={`df-${k}`}>
        {label} {opts?.unit && <span className="unit">({opts.unit})</span>}
        {opts?.required ? <span className="req" title="Required">*</span> : <span className="opt">optional</span>}
      </label>
      <input
        id={`df-${k}`}
        type={opts?.decimalText ? 'text' : 'number'}
        inputMode="decimal"
        min={opts?.decimalText ? undefined : (opts?.min ?? 0)}
        max={opts?.decimalText ? undefined : opts?.max}
        step={opts?.decimalText ? undefined : (opts?.step ?? 'any')}
        required={opts?.required}
        value={f[k]}
        aria-describedby={opts?.helpText ? `df-${k}-help` : undefined}
        placeholder={opts?.hint ?? 'Leave blank if unknown'}
        onWheel={(e) => e.currentTarget.blur()}
        onBlur={(e) => {
          if (opts?.decimalText && /^\.\d+$/.test(e.target.value.trim())) {
            set(k, `0${e.target.value.trim()}` as never)
          }
        }}
        onChange={(e) => set(k, e.target.value as never)}
      />
      {opts?.helpText && <span id={`df-${k}-help`} className="field-help">{opts.helpText}</span>}
    </div>
  )

  return (
    <form className="card form-card" onSubmit={handleSubmit} noValidate>
      <div className="card-head-row">
        <div>
          <h3>Loan Application</h3>
          {hasActiveTrace && (
            <span className={`badge ${isModifiedSinceTrace ? 'b-inf' : 'b-ok'}`} style={{ marginTop: 4 }}>
              {isModifiedSinceTrace ? 'Unsaved form edits' : 'Matches displayed decision'}
            </span>
          )}
        </div>
        <button
          type="button"
          className="btn ghost btn-sm"
          onClick={() => applyForm(EMPTY_FORM, '')}
        >
          Clear Form
        </button>
      </div>

      <div className="preset-box">
        <span className="preset-label">Sample Scenarios (populates form inputs):</span>
        <div className="presets" role="group" aria-label="Sample applicant scenarios">
          {PRESETS.map((p) => (
            <button
              type="button"
              key={p.label}
              title={p.desc}
              aria-pressed={activePreset === p.label}
              className={`chip ${activePreset === p.label ? 'active' : ''}`}
              onClick={() => applyForm({ ...BASE, ...p.patch }, p.label)}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <DocumentUploadPanel
        onApplyExtracted={(fields) => {
          setF((prev) => ({ ...prev, ...fields }))
          setActivePreset('')
          setFormErr('')
        }}
      />

      <div className="form-section">
        <div className="form-section-title">1. Applicant Information</div>
        <div className="form">
          <div className="field wide">
            <label htmlFor="df-name">Applicant Full Name <span className="req">*</span></label>
            <input
              id="df-name"
              required
              maxLength={80}
              placeholder="e.g. Rahul Sharma"
              value={f.applicant_name}
              onChange={(e) => set('applicant_name', e.target.value)}
            />
          </div>
        </div>
      </div>

      <DocumentUploadPanel
        onApplyExtracted={(fields) => {
          setF((prev) => ({ ...prev, ...fields }))
          setActivePreset('')
          setFormErr('')
        }}
      />

      <div className="form-section">
        <div className="form-section-title">2. Loan Details</div>
        <div className="form">
          {numField('requested_amount', 'Loan Amount', { unit: 'INR', hint: 'e.g. 300000', required: true, min: 1, max: 1e9 })}
          {numField('tenure_months', 'Loan Tenure', { unit: 'months', hint: '3–360', required: true, min: 3, max: 360, step: '1' })}
        </div>
      </div>

      <DocumentUploadPanel
        onApplyExtracted={(fields) => {
          setF((prev) => ({ ...prev, ...fields }))
          setActivePreset('')
          setFormErr('')
        }}
      />

      <div className="form-section">
        <div className="form-section-title">3. Income &amp; Affordability</div>
        <div className="form">
          {numField('stated_income', 'Stated Monthly Income', { unit: 'INR/mo', hint: 'e.g. 85000' })}
          <div className="field">
            <label htmlFor="df-isrc">Income Proof Type</label>
            <select
              id="df-isrc"
              aria-describedby="df-isrc-help"
              value={f.income_source}
              onChange={(e) => set('income_source', e.target.value as ApplicantForm['income_source'])}
            >
              <option value="salary_slip">Salary Slip</option>
              <option value="self_declared">Self-Declared</option>
            </select>
            <span id="df-isrc-help" className="field-help">{INCOME_TRUST_HINT[f.income_source]}</span>
          </div>
          {numField('bank_avg_income', 'Bank-Statement Income', { unit: 'INR/mo', hint: 'Avg monthly credit' })}
          {numField('existing_emi', 'Existing Monthly EMI', { unit: 'INR/mo', hint: 'e.g. 5000' })}
        </div>
      </div>

      <DocumentUploadPanel
        onApplyExtracted={(fields) => {
          setF((prev) => ({ ...prev, ...fields }))
          setActivePreset('')
          setFormErr('')
        }}
      />

      <div className="form-section">
        <div className="form-section-title">4. Credit &amp; Banking Behavior</div>
        <div className="form">
          {numField('credit_score', 'Credit Bureau Score', { unit: '300–900', hint: 'e.g. 780', min: 300, max: 900, step: '1' })}
          {numField('bounced_cheques', 'Bounced Cheques', { unit: 'last 12m', hint: 'e.g. 0', min: 0, max: 100, step: '1' })}
        </div>
      </div>

      <DocumentUploadPanel
        onApplyExtracted={(fields) => {
          setF((prev) => ({ ...prev, ...fields }))
          setActivePreset('')
          setFormErr('')
        }}
      />

      <div className="form-section">
        <div className="form-section-title">5. Employment Information</div>
        <div className="form">
          {numField('employment_years', 'Employment Duration', {
            unit: 'years',
            hint: 'e.g. 0.5 or 7',
            min: 0,
            max: 50,
            decimalText: true,
            helpText: formatYearsMonthsHint(f.employment_years)
              ? `${formatYearsMonthsHint(f.employment_years)} · Example: Enter 0.5 for six months of employment.`
              : 'Example: Enter 0.5 for six months of employment.',
          })}
          <div className="field">
            <label htmlFor="df-esrc">Employment Proof Type</label>
            <select
              id="df-esrc"
              aria-describedby="df-esrc-help"
              value={f.employment_source}
              onChange={(e) => set('employment_source', e.target.value as ApplicantForm['employment_source'])}
            >
              <option value="hr_letter">HR Letter</option>
              <option value="self_declared">Self-Declared</option>
            </select>
            <span id="df-esrc-help" className="field-help">{EMP_TRUST_HINT[f.employment_source]}</span>
          </div>
        </div>
      </div>

      <DocumentUploadPanel
        onApplyExtracted={(fields) => {
          setF((prev) => ({ ...prev, ...fields }))
          setActivePreset('')
          setFormErr('')
        }}
      />

      <div className="form-section">
        <div className="form-section-title">6. Additional Evidence (Inferred)</div>
        <div className="form">
          <div className="field wide">
            <label htmlFor="df-notes">Underwriter Notes <span className="opt">optional · Groq AI + deterministic fallback</span></label>
            <textarea
              id="df-notes"
              maxLength={2000}
              value={f.notes}
              placeholder='Free text, e.g. "salary delayed twice" or "long-term customer with collateral". Extracted as inferred evidence (never overrides policy).'
              onChange={(e) => set('notes', e.target.value)}
            />
          </div>
        </div>
      </div>

      {formErr && <div className="err" role="alert">{formErr}</div>}

      <div style={{ marginTop: 16 }}>
        <button className="btn btn-block" disabled={busy} type="submit">
          {busy ? 'Analyzing Application…' : 'Analyze Application'}
        </button>
      </div>
    </form>
  )
}
