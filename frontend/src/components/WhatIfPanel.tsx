import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import type { Trace, WhatIfResponse } from '../types'
import { nice, pct, signed, VerdictBadge } from './ui'

type EditableField =
  | 'requested_amount'
  | 'tenure_months'
  | 'stated_income'
  | 'bank_avg_income'
  | 'credit_score'
  | 'existing_emi'
  | 'employment_years'
  | 'bounced_cheques'
  | 'income_source'
  | 'employment_source'
  | 'notes'

const str = (v: unknown) => (v == null ? '' : String(v))

export function WhatIfPanel({
  trace,
  externalChanges = null,
}: {
  trace: Trace
  externalChanges?: { seq: number; changes: Record<string, unknown> } | null
}) {
  const a = trace.applicant
  const [draft, setDraft] = useState<Record<EditableField, string>>({
    requested_amount: str(a.requested_amount),
    tenure_months: str(a.tenure_months),
    stated_income: str(a.stated_income),
    bank_avg_income: str(a.bank_avg_income),
    credit_score: str(a.credit_score),
    existing_emi: str(a.existing_emi),
    employment_years: str(a.employment_years),
    bounced_cheques: str(a.bounced_cheques),
    income_source: str(a.income_source || 'self_declared'),
    employment_source: str(a.employment_source || 'self_declared'),
    notes: str(a.notes),
  })
  const [result, setResult] = useState<WhatIfResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const lastExtSeqRef = useRef<number>(0)

  useEffect(() => {
    if (!externalChanges || externalChanges.seq <= lastExtSeqRef.current) return
    lastExtSeqRef.current = externalChanges.seq
    const patch: Partial<Record<EditableField, string>> = {}
    const sanitizedChanges: Record<string, number | string | null> = {}
    for (const [k, v] of Object.entries(externalChanges.changes)) {
      if (k === 'applicant_name') continue
      patch[k as EditableField] = v == null ? '' : String(v)
      sanitizedChanges[k] = v == null ? null : (typeof v === 'number' || typeof v === 'string' ? v : String(v))
    }
    setDraft((prev) => ({ ...prev, ...patch }))
    setErr('')
    setBusy(true)
    api.whatif(a, sanitizedChanges, trace.decision_id)
      .then(setResult)
      .catch((e) => setErr((e as Error).message))
      .finally(() => setBusy(false))
  }, [externalChanges, a, trace.decision_id])

  const computeChanges = () => {
    const changes: Record<string, number | string | null> = {}
    const numKeys: EditableField[] = [
      'requested_amount',
      'tenure_months',
      'stated_income',
      'bank_avg_income',
      'credit_score',
      'existing_emi',
      'employment_years',
      'bounced_cheques',
    ]
    for (const k of numKeys) {
      const orig = a[k] == null ? '' : String(a[k])
      const cur = draft[k].trim()
      if (cur !== orig) {
        changes[k] = cur === '' ? null : Number(cur)
      }
    }
    if (draft.income_source !== str(a.income_source || 'self_declared')) changes.income_source = draft.income_source
    if (draft.employment_source !== str(a.employment_source || 'self_declared')) changes.employment_source = draft.employment_source
    if (draft.notes !== str(a.notes)) changes.notes = draft.notes
    return changes
  }

  const runDry = async () => {
    setErr('')
    if (draft.employment_years.trim() !== '') {
      const rawEmp = draft.employment_years.trim()
      const ey = Number(rawEmp)
      if (!/^(?:\d+\.?\d*|\.\d+)$/.test(rawEmp) || !Number.isFinite(ey) || ey < 0 || ey > 50) {
        setErr('Employment years must be between 0 and 50 (e.g. 0.5 for 6 months).')
        return
      }
    }
    if (draft.credit_score.trim() !== '') {
      const cs = Number(draft.credit_score)
      if (!/^\d+$/.test(draft.credit_score.trim()) || !Number.isInteger(cs) || cs < 300 || cs > 900) {
        setErr('Credit score must be a whole number between 300 and 900.')
        return
      }
    }
    if (draft.bounced_cheques.trim() !== '') {
      const bc = Number(draft.bounced_cheques)
      if (!/^\d+$/.test(draft.bounced_cheques.trim()) || !Number.isInteger(bc) || bc < 0 || bc > 100) {
        setErr('Bounced cheques must be a whole number between 0 and 100.')
        return
      }
    }
    if (draft.tenure_months.trim() !== '') {
      const ten = Number(draft.tenure_months)
      if (!/^\d+$/.test(draft.tenure_months.trim()) || !Number.isInteger(ten) || ten < 3 || ten > 360) {
        setErr('Loan tenure must be a whole number of months between 3 and 360.')
        return
      }
    }
    setBusy(true)
    try {
      const changes = computeChanges()
      const res = await api.whatif(a, changes, trace.decision_id)
      setResult(res)
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const resetDraft = () => {
    setDraft({
      requested_amount: str(a.requested_amount),
      tenure_months: str(a.tenure_months),
      stated_income: str(a.stated_income),
      bank_avg_income: str(a.bank_avg_income),
      credit_score: str(a.credit_score),
      existing_emi: str(a.existing_emi),
      employment_years: str(a.employment_years),
      bounced_cheques: str(a.bounced_cheques),
      income_source: str(a.income_source || 'self_declared'),
      employment_source: str(a.employment_source || 'self_declared'),
      notes: str(a.notes),
    })
    setResult(null)
    setErr('')
  }

  const changes = computeChanges()
  const changeKeys = Object.keys(changes)

  return (
    <div className="stack">
      <div className="callout info">
        <strong>Hypothetical Dry Run:</strong> Experiment with input changes below. What-if simulations never write to the audit ledger,
        never record outcomes, and never modify model weights or calibration state. Evaluated using{' '}
        <b>{result?.params_source === 'original_snapshot' ? `original parameter snapshot (v${result.base.param_version})` : `original decision snapshot (v${trace.param_version})`}</b>.
      </div>

      <section className="card">
        <div className="card-head-row">
          <h3>Modify Hypothetical Inputs <span>{changeKeys.length} field(s) modified</span></h3>
          <div className="action-row">
            <button type="button" className="btn ghost btn-sm" onClick={resetDraft}>Reset Inputs</button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void runDry()}>
              {busy ? 'Simulating…' : 'Run Hypothetical Comparison'}
            </button>
          </div>
        </div>

        <div className="whatif-grid">
          <div className="field">
            <label htmlFor="wi-credit">Credit Score (300–900)</label>
            <input id="wi-credit" type="number" min={300} max={900} step="1" value={draft.credit_score} placeholder="Empty = unknown"
              onWheel={(e) => e.currentTarget.blur()}
              onChange={(e) => setDraft((p) => ({ ...p, credit_score: e.target.value }))} />
          </div>
          <div className="field">
            <label htmlFor="wi-amt">Loan Amount (INR)</label>
            <input id="wi-amt" type="number" min={1} step="any" value={draft.requested_amount}
              onWheel={(e) => e.currentTarget.blur()}
              onChange={(e) => setDraft((p) => ({ ...p, requested_amount: e.target.value }))} />
          </div>
          <div className="field">
            <label htmlFor="wi-ten">Tenure (months)</label>
            <input id="wi-ten" type="number" min={3} max={360} step="1" value={draft.tenure_months}
              onWheel={(e) => e.currentTarget.blur()}
              onChange={(e) => setDraft((p) => ({ ...p, tenure_months: e.target.value }))} />
          </div>
          <div className="field">
            <label htmlFor="wi-stated">Stated Income (INR/mo)</label>
            <input id="wi-stated" type="number" min={0} step="any" value={draft.stated_income} placeholder="Empty = unknown"
              onWheel={(e) => e.currentTarget.blur()}
              onChange={(e) => setDraft((p) => ({ ...p, stated_income: e.target.value }))} />
          </div>
          <div className="field">
            <label htmlFor="wi-bank">Bank Income (INR/mo)</label>
            <input id="wi-bank" type="number" min={0} step="any" value={draft.bank_avg_income} placeholder="Empty = unknown"
              onWheel={(e) => e.currentTarget.blur()}
              onChange={(e) => setDraft((p) => ({ ...p, bank_avg_income: e.target.value }))} />
          </div>
          <div className="field">
            <label htmlFor="wi-emi">Existing EMI (INR/mo)</label>
            <input id="wi-emi" type="number" min={0} step="any" value={draft.existing_emi} placeholder="Empty = unknown"
              onWheel={(e) => e.currentTarget.blur()}
              onChange={(e) => setDraft((p) => ({ ...p, existing_emi: e.target.value }))} />
          </div>
          <div className="field">
            <label htmlFor="wi-bc">Bounced Cheques</label>
            <input id="wi-bc" type="number" min={0} max={100} step="1" value={draft.bounced_cheques} placeholder="Empty = unknown"
              onWheel={(e) => e.currentTarget.blur()}
              onChange={(e) => setDraft((p) => ({ ...p, bounced_cheques: e.target.value }))} />
          </div>
          <div className="field">
            <label htmlFor="wi-emp">Employment Years</label>
            <input id="wi-emp" type="text" inputMode="decimal" value={draft.employment_years} placeholder="Empty = unknown (e.g. 0.5)"
              onWheel={(e) => e.currentTarget.blur()}
              onBlur={(e) => {
                if (/^\.\d+$/.test(e.target.value.trim())) {
                  setDraft((p) => ({ ...p, employment_years: `0${e.target.value.trim()}` }))
                }
              }}
              onChange={(e) => setDraft((p) => ({ ...p, employment_years: e.target.value }))} />
            <span className="field-help">
              {draft.employment_years.trim() && /^(?:\d+\.?\d*|\.\d+)$/.test(draft.employment_years.trim()) && Number(draft.employment_years) >= 0 && Number(draft.employment_years) <= 50
                ? `${Number(Number(draft.employment_years).toFixed(4))} years — ${Math.round(Number(draft.employment_years) * 12)} months`
                : 'Enter decimals like 0.5 for 6 months'}
            </span>
          </div>
          <div className="field">
            <label htmlFor="wi-isrc">Income Proof</label>
            <select id="wi-isrc" value={draft.income_source} onChange={(e) => setDraft((p) => ({ ...p, income_source: e.target.value }))}>
              <option value="salary_slip">Salary Slip</option>
              <option value="self_declared">Self-Declared Information</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="wi-esrc">Employment Proof</label>
            <select id="wi-esrc" value={draft.employment_source} onChange={(e) => setDraft((p) => ({ ...p, employment_source: e.target.value }))}>
              <option value="hr_letter">HR Employment Letter</option>
              <option value="self_declared">Self-Declared Information</option>
            </select>
          </div>
          <div className="field wide">
            <label htmlFor="wi-notes">Underwriter Notes</label>
            <input id="wi-notes" type="text" maxLength={2000} value={draft.notes} placeholder="Optional notes"
              onChange={(e) => setDraft((p) => ({ ...p, notes: e.target.value }))} />
          </div>
        </div>
        {err && <div className="err" role="alert">{err}</div>}
      </section>

      {result && (
        <section className="card">
          <div className="card-head-row">
            <h3>Side-by-Side Comparison <span>Dry Run ({result.params_source === 'original_snapshot' ? 'Original Snapshot' : 'Current Model'})</span></h3>
            {result.base.decision !== result.modified.decision ? (
              <span className="badge b-inf">Verdict Changed</span>
            ) : (
              <span className="badge b-unk">Verdict Unchanged</span>
            )}
          </div>

          <div className="two" style={{ marginTop: 12 }}>
            <div className="compare-box">
              <div className="compare-head">Original Assessment</div>
              <div className="compare-verdict"><VerdictBadge decision={result.base.decision} /></div>
              <p className="muted" style={{ fontSize: 13 }}>{result.base.summary || result.base.reason}</p>
              <div className="kv-grid" style={{ marginTop: 10 }}>
                <div><span className="muted">Repay Prob</span><div className="mono"><b>{pct(result.base.p_repay, 1)}</b></div></div>
                <div><span className="muted">Confidence</span><div className="mono"><b>{pct(result.base.confidence, 0)}</b></div></div>
                <div><span className="muted">Conflicts</span><div className="mono">{result.base.conflicts.join(', ') || 'None'}</div></div>
                <div><span className="muted">Missing</span><div className="mono">{result.base.missing.map(nice).join(', ') || 'None'}</div></div>
              </div>
            </div>

            <div className="compare-box highlight">
              <div className="compare-head">Hypothetical Assessment</div>
              <div className="compare-verdict"><VerdictBadge decision={result.modified.decision} /></div>
              <p className="muted" style={{ fontSize: 13 }}>{result.modified.summary || result.modified.reason}</p>
              <div className="kv-grid" style={{ marginTop: 10 }}>
                <div>
                  <span className="muted">Repay Prob</span>
                  <div className="mono">
                    <b>{pct(result.modified.p_repay, 1)}</b>{' '}
                    <span className={result.modified.p_repay - result.base.p_repay >= 0 ? 'pos' : 'neg'}>
                      ({signed((result.modified.p_repay - result.base.p_repay) * 100, 1)} pp)
                    </span>
                  </div>
                </div>
                <div>
                  <span className="muted">Confidence</span>
                  <div className="mono">
                    <b>{pct(result.modified.confidence, 0)}</b>{' '}
                    <span className={result.modified.confidence - result.base.confidence >= 0 ? 'pos' : 'neg'}>
                      ({signed((result.modified.confidence - result.base.confidence) * 100, 1)} pp)
                    </span>
                  </div>
                </div>
                <div><span className="muted">Conflicts</span><div className="mono">{result.modified.conflicts.join(', ') || 'None'}</div></div>
                <div><span className="muted">Missing</span><div className="mono">{result.modified.missing.map(nice).join(', ') || 'None'}</div></div>
              </div>
            </div>
          </div>

          {result.base.policies && result.modified.policies && (
            <div style={{ marginTop: 16 }}>
              <h4>Policy Status Changes</h4>
              <div className="tablewrap">
                <table>
                  <thead>
                    <tr><th>Policy</th><th>Original</th><th>Hypothetical</th></tr>
                  </thead>
                  <tbody>
                    {result.modified.policies.map((mp) => {
                      const bp = result.base.policies?.find((x) => x.id === mp.id)
                      const changed = bp && bp.status !== mp.status
                      return (
                        <tr key={mp.id} className={changed ? 'row-changed' : ''}>
                          <td><b>{mp.id}</b> <span className="muted">{mp.description}</span></td>
                          <td className="mono">{bp ? `${bp.status} (${bp.value ?? 'unknown'})` : '–'}</td>
                          <td className="mono">
                            {mp.status} ({mp.value ?? 'unknown'}) {changed && <span className="badge b-inf">Changed</span>}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {result.base.evidence && result.modified.evidence && (
            <div style={{ marginTop: 16 }}>
              <h4>Evidence Contribution Shifts</h4>
              <div className="tablewrap">
                <table>
                  <thead>
                    <tr><th>Evidence</th><th>Original Contribution</th><th>Hypothetical Contribution</th><th>Delta</th></tr>
                  </thead>
                  <tbody>
                    {result.modified.evidence.map((me) => {
                      const be = result.base.evidence?.find((x) => x.id === me.id)
                      const c1 = be?.contribution ?? 0
                      const c2 = me.contribution
                      const diff = c2 - c1
                      return (
                        <tr key={me.id} className={Math.abs(diff) > 0.001 ? 'row-changed' : ''}>
                          <td>{nice(me.field)}</td>
                          <td className="mono">{be ? (be.role === 'scored' ? signed(c1) : 'n/a') : 'added'}</td>
                          <td className="mono">{me.role === 'scored' ? signed(c2) : 'n/a'}</td>
                          <td className={`mono ${diff > 0.001 ? 'pos' : diff < -0.001 ? 'neg' : 'muted'}`}>
                            {Math.abs(diff) > 0.001 ? signed(diff) : '0.00'}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  )
}
