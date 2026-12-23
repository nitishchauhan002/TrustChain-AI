import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import type { Actual, Evidence, Outcome, Trace, VerificationSuggestion } from '../types'
import { EvidenceGraph } from './EvidenceGraph'
import { complementaryPctPair, ConfirmDialog, money, nice, pct, pp, Ring, short, signed, SourceKindBadge, VERDICT } from './ui'
import { WhatIfPanel } from './WhatIfPanel'

export type DetailTab = 'overview' | 'evidence' | 'reasoning' | 'policies' | 'graph' | 'whatif' | 'outcome' | 'trace'

const formatEvidenceValue = (e: Evidence): string => {
  const raw = e.raw_value ?? e.value
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    if (e.field === 'requested_amount' || e.field === 'stated_income' || e.field === 'bank_avg_income' || e.field === 'existing_emi') {
      return `₹${money(raw)}`
    }
    if (e.field === 'employment_years') {
      const yrs = Number(raw.toFixed(4))
      return `${yrs} ${yrs === 1 ? 'year' : 'years'}`
    }
    if (e.field === 'tenure_months') {
      return `${Math.round(raw)} months`
    }
    if (e.field === 'notes_signal') {
      return signed(raw, 2)
    }
    if (e.field === 'credit_score' || e.field === 'bounced_cheques') {
      return String(Math.round(raw))
    }
    return String(raw)
  }
  return String(raw ?? '–')
}

const CONFIDENCE_TOOLTIP =
  'This score reflects prediction certainty, source reliability, conflicting evidence, and missing information. It is not a statistically verified probability that the final decision is correct.'

function OutcomeReport({ o }: { o: Outcome }) {
  const a = o.attribution
  const verdict =
    a.correct === null
      ? 'Decision was referred to human review'
      : a.error_type === 'policy_override_mismatch'
        ? 'Policy override differed from observed repayment'
        : a.correct
          ? 'Prediction matched outcome'
          : 'Prediction missed outcome'
  const L = o.learning
  const maxBlame = Math.max(0.01, ...a.blame.map((b) => b.blame))
  return (
    <div className="attrib">
      <div className="card-head-row">
        <div>
          <span className={`badge ${a.correct === true ? 'b-ok' : a.error_type === 'policy_override_mismatch' ? 'b-inf' : a.correct === false ? 'b-hard' : 'b-soft'}`}>
            {nice(a.error_type)}
          </span>
          <h4 style={{ marginTop: 6 }}>{verdict}</h4>
        </div>
        <div className="mono muted" style={{ fontSize: 12.5 }}>
          Actual: <b>{o.actual}</b> (target {o.actual_value}) · Forecast: <b>{pct(o.predicted_p, 1)}</b> ({o.original_prediction ?? (o.predicted_p >= 0.5 ? 'REPAID' : 'DEFAULTED')})
          {o.prediction_error != null && ` · err ${signed(o.prediction_error, 3)}`}
        </div>
      </div>

      <p className="muted" style={{ marginTop: 8 }}>{a.explanation}</p>

      {a.blame.some((b) => b.blame > 0) && (
        <div style={{ marginTop: 14 }}>
          <b>Potential Contributing Evidence (Model Attribution)</b>
          <p className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
            Share of log-odds signal pushing the prediction toward the incorrect outcome (model attribution only, not proven real-world causality).
          </p>
          {a.blame.filter((b) => b.blame > 0).map((b) => (
            <div className="blame" key={b.evidence_id}>
              <span>
                {nice(b.field)}{' '}
                <span className="muted">
                  ({nice(b.source)}
                  {b.reliability_at_decision != null ? `, trust ${b.reliability_at_decision.toFixed(2)}` : ''})
                </span>
              </span>
              <span className="bar"><i style={{ width: `${(b.blame / maxBlame) * 100}%` }} /></span>
              <span className="mono">{pct(b.share)}</span>
            </div>
          ))}
        </div>
      )}

      {a.counterfactual && (
        <div className="callout neutral" style={{ marginTop: 14 }}>
          <b>Counterfactual Sensitivity (Original Snapshot):</b> Neutralizing{' '}
          <code>{nice(a.counterfactual.modified_evidence ?? a.counterfactual.neutralized.replace('E-', ''))}</code> shifts repayment probability from{' '}
          <b>{pct(a.counterfactual.original_probability ?? o.predicted_p, 1)}</b> to <b>{pct(a.counterfactual.p_repay_without, 1)}</b>
          {a.counterfactual.probability_change != null && ` (${signed(a.counterfactual.probability_change * 100, 1)} pp)`}, raw confidence{' '}
          {a.counterfactual.original_confidence != null && a.counterfactual.counterfactual_confidence != null
            ? `${pct(a.counterfactual.original_confidence, 1)} → ${pct(a.counterfactual.counterfactual_confidence, 1)}, `
            : ''}
          and score-only verdict from <b>{nice(a.counterfactual.original_score_decision ?? a.counterfactual.score_decision_original ?? o.decision)}</b> to{' '}
          <b>{nice(a.counterfactual.score_decision_without)}</b>
          {a.counterfactual.would_change_decision ? ' — flips score call' : ' — score call unchanged'}.{' '}
          {a.counterfactual.policy_note && <span className="muted">{a.counterfactual.policy_note} </span>}
          {a.counterfactual.hypothetical_disclaimer && <span className="muted">{a.counterfactual.hypothetical_disclaimer}</span>}
        </div>
      )}

      <div style={{ marginTop: 14 }}>
        <b>Online Learning Update</b>{' '}
        <span className="mono muted">
          (v{L.param_version_before} → v{L.param_version_after}
          {L.delayed_feedback ? ` · delayed residual p=${L.residual_p_used?.toFixed(3)}` : ''}
          {L.lr_scale != null ? ` · lr scale ${L.lr_scale.toFixed(3)}` : ''})
        </span>
        <div className="delta" style={{ marginTop: 4 }}>
          {[
            `bias ${signed(L.bias, 4)}`,
            ...Object.entries(L.weights).map(([k, v]) => `${nice(k)} weight ${signed(v, 4)}`),
            ...Object.entries(L.reliability).map(([k, v]) => `${nice(k)} reliability ${signed(v, 4)}`),
          ].join(' · ')}
        </div>
      </div>
    </div>
  )
}

export function DecisionView({
  trace,
  onChanged,
  requestedTab = null,
  externalWhatIf = null,
}: {
  trace: Trace
  onChanged: (t: Trace) => void
  requestedTab?: { seq: number; tab: DetailTab } | null
  externalWhatIf?: { seq: number; changes: Record<string, unknown> } | null
}) {
  const [tab, setTab] = useState<DetailTab>('overview')
  const lastTabSeqRef = useRef<number>(0)

  useEffect(() => {
    if (!requestedTab || requestedTab.seq <= lastTabSeqRef.current) return
    lastTabSeqRef.current = requestedTab.seq
    setTab(requestedTab.tab)
  }, [requestedTab])
  const [pendingOutcome, setPendingOutcome] = useState<Actual | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const v = VERDICT[trace.decision]
  const outcome = trace.outcome ?? null
  const c = trace.confidence
  const scored = trace.evidence.filter((e) => e.role === 'scored')
  const maxAbsContrib = Math.max(0.25, ...scored.map((e) => Math.abs(e.contribution)))

  // Always compute complementary percentages from underlying repayment probability so they total exactly 100.0%
  const rawRepayProb = trace.prediction.raw_repayment_probability ?? trace.prediction.p_repay
  const probPair = complementaryPctPair(rawRepayProb, 1)
  const predCertPct = rawRepayProb >= 0.5 ? probPair.repay : probPair.def
  const calInfo = c.calibration_info
  const isCalibrated = Boolean(calInfo?.calibrated_applied)
  const ringStatusLine = c.policy_override_applied ? 'Policy Override' : isCalibrated ? 'Calibrated Est.' : 'Uncalibrated'

  // Structured missing info is strictly separated from reconciled note-level verification suggestions
  const structuredMissing = trace.information_reconciliation?.structured_missing_information ?? trace.missing
  const verificationSuggestions: VerificationSuggestion[] =
    trace.information_reconciliation?.additional_verification_suggestions ??
    (trace.notes_analysis?.missing_information ?? []).map((item) => ({
      field: 'general_supporting_review',
      raw_item: item,
      status: 'optional_note_suggestion',
      status_label: 'Derived from underwriter notes',
      description: `Review supporting documentation regarding "${item}" (optional).`,
      required_for_current_decision: false,
      affects_confidence: false,
    }))

  const confirmRecord = async () => {
    if (!pendingOutcome) return
    setBusy(true)
    setErr('')
    try {
      const o = await api.outcome(trace.decision_id, pendingOutcome)
      onChanged({ ...trace, outcome: o })
      setPendingOutcome(null)
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const downloadPdf = async () => {
    setErr('')
    try {
      await api.downloadDecisionPdf(trace.decision_id)
    } catch (e) {
      setErr((e as Error).message)
    }
  }

  const download = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(trace, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `${trace.decision_id}.trace.json`
    link.click()
    URL.revokeObjectURL(url)
  }

  const tabs: [DetailTab, string][] = [
    ['overview', 'Decision Overview'],
    ['evidence', `Evidence (${trace.evidence.length})`],
    ['reasoning', 'Reasoning Path'],
    ['policies', `Policies & Conflicts (${trace.conflicts.length})`],
    ['graph', 'Evidence Graph'],
    ['whatif', 'What-If Analysis'],
    ['outcome', outcome ? 'Outcome & Learning ✓' : 'Outcome & Learning'],
    ['trace', 'Audit Trace'],
  ]

  const topPos = [...scored].filter((e) => e.contribution > 0).sort((a, b) => b.contribution - a.contribution)
  const topNeg = [...scored].filter((e) => e.contribution < 0).sort((a, b) => a.contribution - b.contribution)
  const calSamples = calInfo?.bin_count ?? 0
  const calRequired = calInfo?.min_required ?? 8
  const calRatioPct = Math.min(100, Math.round((calSamples / Math.max(1, calRequired)) * 100))

  return (
    <div className="stack">
      <section className="card verdict" style={{ ['--c' as string]: v.color, ['--w' as string]: v.wash, ['--b' as string]: v.border }}>
        <Ring
          value={c.final}
          color={v.color}
          subtitle={c.policy_override_applied ? 'Policy Certainty' : 'Decision Confidence'}
          statusLine={ringStatusLine}
          tooltip={CONFIDENCE_TOOLTIP}
        />
        <div className="verdict-body">
          <div className="verdict-top">
            <div>
              <div className="verdict-eyebrow">
                <span className="mono">{trace.decision_id}</span>
                <span>·</span>
                <span>{String(trace.applicant.applicant_name ?? 'Applicant')}</span>
                <SourceKindBadge kind={trace.source_kind} />
                {trace.decision_detail?.basis && (
                  <span className="badge b-unk">{nice(trace.decision_detail.basis.toLowerCase())}</span>
                )}
              </div>
              <h2>{v.label}</h2>
            </div>
            <div className="action-row">
              <button type="button" className="btn ghost btn-sm" onClick={() => void downloadPdf()}>
                Download PDF Report
              </button>
              <button type="button" className="btn ghost btn-sm" onClick={() => window.print()}>
                Print Report
              </button>
              <button type="button" className="btn ghost btn-sm" onClick={download}>
                Download JSON Trace
              </button>
            </div>
          </div>

          <p className="sum">{trace.summary}</p>

          {trace.decision_detail?.model_vs_decision_note && (
            <div className="callout info" style={{ marginTop: 10 }}>
              <strong>Model Forecast vs. Policy Decision:</strong> {trace.decision_detail.model_vs_decision_note}
            </div>
          )}

          <div className="metric-pills">
            <div className="mpill">
              <span>Repayment Forecast ({trace.prediction.predicted_outcome ?? trace.prediction.expected_outcome})</span>
              <b>{probPair.repay}</b>
              <small>
                Default: {probPair.def} · Prediction Certainty: {predCertPct}
              </small>
            </div>
            <div className="mpill" title={CONFIDENCE_TOOLTIP}>
              <span>Decision Confidence</span>
              <b>{pct(c.final, 1)}</b>
              <small>
                {c.policy_override_applied
                  ? 'Policy certainty floor (85.0%)'
                  : isCalibrated
                    ? 'Smoothed bin-calibrated estimate'
                    : 'Evidence-adjusted heuristic · Not yet statistically calibrated'}
              </small>
            </div>
            <div className="mpill">
              <span>Evidence Quality</span>
              <b style={{ textTransform: 'capitalize' }}>{trace.evidence_quality?.quality_tier ?? '–'}</b>
              <small>
                {trace.evidence_quality
                  ? `Completeness ${pct(trace.evidence_quality.completeness, 0)} · Avg trust ${c.avg_reliability.toFixed(2)} · Conflicts ${trace.evidence_quality.conflicts_count}`
                  : `Avg trust ${c.avg_reliability.toFixed(2)}`}
              </small>
            </div>
            <div className="mpill">
              <span>Audit Block</span>
              <b className="mono">#{trace.ledger.seq}</b>
              <small className="mono">{short(trace.ledger.hash)}</small>
            </div>
          </div>

          <div className="meta">
            <span>Model <b>{trace.model_version}</b> (params v{trace.param_version})</span>
            <span>Policy <b>{trace.policy_version}</b></span>
            <span>Decided by <b>{trace.decided_by ?? 'system'}</b></span>
            <span>{new Date(trace.created_at).toLocaleString()}</span>
          </div>
        </div>
      </section>

      <div className="subtabs" role="tablist" aria-label="Decision analysis sections">
        {tabs.map(([k, label]) => (
          <button
            key={k}
            role="tab"
            type="button"
            aria-selected={tab === k}
            className={`subtab ${tab === k ? 'active' : ''}`}
            onClick={() => setTab(k)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="stack">
          <div className="two">
            <section className="card">
              <h3>Why This Decision Was Made</h3>
              <p style={{ marginBottom: 10 }}>{trace.summary}</p>
              {trace.decision_detail?.decision_basis && (
                <div className="basis-strip">
                  <span className="muted">Decision Basis:</span>{' '}
                  <b>{nice(trace.decision_detail.decision_basis.toLowerCase())}</b>
                  {trace.decision_detail.contributing_factors && trace.decision_detail.contributing_factors.length > 0 && (
                    <ul className="compact-list" style={{ marginTop: 6 }}>
                      {trace.decision_detail.contributing_factors.map((cf, idx) => (
                        <li key={idx}>{cf}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              <div className="callout neutral" style={{ marginTop: 10 }}>
                <strong>Repayment Probability vs. Decision Confidence:</strong>{' '}
                Repayment probability (<b>{probPair.repay}</b>; complementary default probability <b>{probPair.def}</b>) estimates likelihood of repayment.{' '}
                Decision confidence (<b>{pct(c.final, 1)}</b>) reflects prediction certainty, source reliability, conflicts, and missing data — it is not a statistically verified probability that the final decision is correct.
              </div>

              <div style={{ marginTop: 14 }}>
                <div className="driver-grid">
                  <div>
                    <span className="muted" style={{ fontSize: 12.5, fontWeight: 600 }}>Strongest Supporting Evidence</span>
                    {topPos.length === 0 ? (
                      <p className="muted" style={{ fontSize: 13, marginTop: 4 }}>No positive score drivers present.</p>
                    ) : (
                      <div className="driver-list">
                        {topPos.slice(0, 3).map((e) => (
                          <div className="driver-item pos-driver" key={e.id}>
                            <div className="driver-head">
                              <b>{nice(e.field)}</b>
                              <span className="mono pos">{signed(e.contribution, 2)}</span>
                            </div>
                            <div className="muted" style={{ fontSize: 12 }}>
                              Source: {nice(e.source)} (trust {e.reliability.toFixed(2)})
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <span className="muted" style={{ fontSize: 12.5, fontWeight: 600 }}>Negative Evidence Contributions</span>
                    {topNeg.length === 0 ? (
                      <p className="muted" style={{ fontSize: 13, marginTop: 6 }}>
                        No significant negative evidence contributions identified.
                      </p>
                    ) : (
                      <div className="driver-list">
                        {topNeg.slice(0, 3).map((e) => (
                          <div className="driver-item neg-driver" key={e.id}>
                            <div className="driver-head">
                              <b>{nice(e.field)}</b>
                              <span className="mono neg">{signed(e.contribution, 2)}</span>
                            </div>
                            <div className="muted" style={{ fontSize: 12 }}>
                              Source: {nice(e.source)} (trust {e.reliability.toFixed(2)})
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>
                  Contribution values represent additive log-odds adjustments to the model score, not direct percentage changes in repayment probability.
                </p>
              </div>
            </section>

            <section className="card">
              <h3>Confidence &amp; Calibration Breakdown</h3>
              <table>
                <tbody>
                  <tr><td>Model Prediction Certainty (max(p, 1−p))</td><td className="mono nowrap">{predCertPct}</td></tr>
                  <tr><td>Average Source Reliability</td><td className="mono nowrap">{c.avg_reliability.toFixed(2)}</td></tr>
                  <tr><td>Reliability Adjustment Factor</td><td className="mono nowrap">× {c.reliability_factor.toFixed(2)}</td></tr>
                  <tr>
                    <td>Conflict Penalty</td>
                    <td className={`mono nowrap ${c.conflict_penalty > 0 ? 'neg' : 'muted'}`}>
                      {c.conflict_penalty > 0 ? `−${pp(c.conflict_penalty, 1)}` : '0.0 pp'}
                    </td>
                  </tr>
                  <tr>
                    <td>Missing-Information Penalty</td>
                    <td className={`mono nowrap ${c.missing_penalty > 0 ? 'neg' : 'muted'}`}>
                      {c.missing_penalty > 0 ? `−${pp(c.missing_penalty, 1)}` : '0.0 pp'}
                    </td>
                  </tr>
                  <tr><td><b>Evidence-Adjusted Decision Confidence</b></td><td className="mono nowrap"><b>{pct(c.raw, 1)}</b></td></tr>
                  {c.policy_override_applied && (
                    <tr><td>Hard Policy Certainty Floor (action override)</td><td className="mono nowrap"><b>{pct(c.final, 1)}</b></td></tr>
                  )}
                </tbody>
              </table>

              {trace.evidence_quality && (
                <div className="cal-box" style={{ marginTop: 12 }}>
                  <div className="card-head-row" style={{ marginBottom: 6 }}>
                    <b>Evidence Quality Breakdown</b>
                    <span
                      className={`badge ${
                        trace.evidence_quality.quality_tier === 'high'
                          ? 'b-ok'
                          : trace.evidence_quality.quality_tier === 'moderate'
                            ? 'b-inf'
                            : 'b-hard'
                      }`}
                    >
                      {nice(trace.evidence_quality.quality_tier)} Quality
                    </span>
                  </div>
                  <div className="kv-grid" style={{ fontSize: 13 }}>
                    <div>
                      <span className="muted">Completeness</span>
                      <div className="mono">{pct(trace.evidence_quality.completeness, 0)}</div>
                    </div>
                    <div>
                      <span className="muted">Scored Trust</span>
                      <div className="mono">{trace.evidence_quality.avg_reliability.toFixed(2)}</div>
                    </div>
                    <div>
                      <span className="muted">Consistency</span>
                      <div style={{ textTransform: 'capitalize' }}>
                        <b>{trace.evidence_quality.evidence_consistency ?? '–'}</b> ({trace.evidence_quality.conflicts_count} conflict{trace.evidence_quality.conflicts_count === 1 ? '' : 's'})
                      </div>
                    </div>
                  </div>
                  {trace.evidence_quality.quality_reason && (
                    <p className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>{trace.evidence_quality.quality_reason}</p>
                  )}
                  {trace.evidence_quality.methodology && (
                    <details style={{ marginTop: 8 }}>
                      <summary style={{ fontSize: 12.5 }}>How Evidence Quality is rated</summary>
                      <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>
                        <div><b>High:</b> {trace.evidence_quality.methodology.high_rule}</div>
                        <div><b>Moderate:</b> {trace.evidence_quality.methodology.moderate_rule}</div>
                        <div><b>Low:</b> {trace.evidence_quality.methodology.low_rule}</div>
                        <div style={{ marginTop: 4 }}>{trace.evidence_quality.methodology.note}</div>
                      </div>
                    </details>
                  )}
                </div>
              )}

              <details style={{ marginTop: 12 }}>
                <summary style={{ fontSize: 13 }}>
                  Source Reliability Breakdown ({c.avg_reliability.toFixed(2)} weighted scored trust)
                </summary>
                {trace.reliability_breakdown ? (
                  <div style={{ marginTop: 8, fontSize: 12.5 }}>
                    <p className="muted" style={{ marginBottom: 8 }}>
                      {trace.reliability_breakdown.formula_description}{' '}
                      (Scored weighted avg: <b className="mono">{trace.reliability_breakdown.avg_reliability.toFixed(2)}</b>;{' '}
                      Unweighted avg across all supplied evidence: <b className="mono">{trace.reliability_breakdown.raw_avg_reliability.toFixed(2)}</b>;{' '}
                      Factor: <b className="mono">× {trace.reliability_breakdown.reliability_factor.toFixed(2)}</b>)
                    </p>
                    <div className="tablewrap">
                      <table>
                        <thead>
                          <tr><th>Included (Scored)</th><th>Source</th><th>Trust</th><th>Weight</th></tr>
                        </thead>
                        <tbody>
                          {trace.reliability_breakdown.included.map((item) => (
                            <tr key={item.id}>
                              <td>{nice(item.field)}</td>
                              <td>{nice(item.source)}</td>
                              <td className="mono">{item.reliability.toFixed(2)}</td>
                              <td className="mono">{item.weight.toFixed(2)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {trace.reliability_breakdown.excluded.length > 0 && (
                      <div style={{ marginTop: 10 }}>
                        <span className="muted" style={{ fontWeight: 600 }}>Excluded from Scored Average:</span>
                        <ul className="compact-list" style={{ marginTop: 4 }}>
                          {trace.reliability_breakdown.excluded.map((ex) => (
                            <li key={ex.id}>
                              <b>{nice(ex.field)}</b> ({nice(ex.source)}, trust {ex.reliability.toFixed(2)}, role <span className="mono">{ex.role}</span>): {ex.reason}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>
                    Detailed reliability breakdown unavailable for legacy snapshot.
                  </p>
                )}
              </details>

              <div className="cal-box" style={{ marginTop: 14 }}>
                <div className="card-head-row" style={{ marginBottom: 6 }}>
                  <b>Statistical Calibration</b>
                  <span className={`badge ${isCalibrated ? 'b-ok' : 'b-unk'}`}>
                    {c.calibration_status ?? (isCalibrated ? 'Calibration estimate available' : 'Insufficient historical outcomes')}
                  </span>
                </div>
                <div className="kv-grid" style={{ fontSize: 13 }}>
                  <div>
                    <span className="muted">Applicable Bin</span>
                    <div className="mono">{calInfo ? `${pct(calInfo.bin_lo)}–${pct(calInfo.bin_hi)}` : '–'}</div>
                  </div>
                  <div>
                    <span className="muted">Observed Samples in Bin</span>
                    <div className="mono">{calSamples} of {calRequired}</div>
                  </div>
                  <div>
                    <span className="muted">Confidence Basis</span>
                    <div>{isCalibrated ? 'Smoothed bin estimate' : 'Uncalibrated heuristic'}</div>
                  </div>
                </div>
                <div style={{ marginTop: 10 }}>
                  <div className="card-head-row" style={{ marginBottom: 4, fontSize: 12 }}>
                    <span className="muted">Calibration sample availability (not a measure of accuracy)</span>
                    <span className="mono">{calSamples} / {calRequired}</span>
                  </div>
                  <div
                    className="bar"
                    style={{ width: '100%', height: 8 }}
                    role="progressbar"
                    aria-label="Calibration sample availability"
                    aria-valuemin={0}
                    aria-valuemax={calRequired}
                    aria-valuenow={Math.min(calRequired, calSamples)}
                  >
                    <i style={{ width: `${calRatioPct}%` }} />
                  </div>
                </div>
              </div>
            </section>
          </div>

          <div className="two">
            <section className="card">
              <h3>Application Information &amp; Conflicts</h3>
              <div style={{ marginBottom: 12 }}>
                <span className="muted" style={{ fontSize: 12.5, fontWeight: 600 }}>Application Information (Structured Inputs)</span>
                {structuredMissing.length === 0 ? (
                  <div className="callout ok-callout" style={{ marginTop: 6 }}>
                    <b>Complete</b> — No required structured information is missing.
                  </div>
                ) : (
                  <div style={{ marginTop: 6 }}>
                    {structuredMissing.map((m) => (
                      <div className={`issue ${m.severity === 'critical' ? 'crit' : ''}`} key={m.field}>
                        <b>{nice(m.field)}</b> · {m.severity}
                        {m.confidence_impact != null && ` (−${pp(m.confidence_impact, 1)})`}
                        {m.blocks_automation && ' · blocks automation'}
                        <br />{m.why_it_matters ?? m.reason}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div style={{ marginBottom: 12 }}>
                <span className="muted" style={{ fontSize: 12.5, fontWeight: 600 }}>Conflicting Evidence</span>
                {trace.conflicts.length === 0 ? (
                  <p className="empty" style={{ marginTop: 4 }}>No conflicts detected.</p>
                ) : (
                  <div style={{ marginTop: 6 }}>
                    {trace.conflicts.map((x) => (
                      <div className="issue" key={x.id}>
                        <b>{x.id}</b> · severity {x.severity.toFixed(2)}
                        {x.confidence_impact != null && ` (−${pp(x.confidence_impact, 1)})`}
                        <br />{x.explanation ?? x.description}
                        {x.recommended_verification && (
                          <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>Verify: {x.recommended_verification}</div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {verificationSuggestions.length > 0 && (
                <div>
                  <span className="muted" style={{ fontSize: 12.5, fontWeight: 600 }}>Additional Verification Suggestions</span>
                  <p className="muted" style={{ fontSize: 12, marginTop: 2, marginBottom: 6 }}>
                    These suggestions are derived from underwriter notes and do not necessarily indicate missing application information.
                  </p>
                  {verificationSuggestions.map((s, idx) => (
                    <div className="issue neutral-issue" key={`${s.field}-${idx}`}>
                      <div className="card-head-row" style={{ marginBottom: 2 }}>
                        <b>{nice(s.field)}</b>
                        <span className="badge b-unk">{s.status_label}</span>
                      </div>
                      <span>{s.description}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="card">
              <h3>Analyst Guidance</h3>
              {trace.decision === 'REFER_TO_HUMAN' ? (
                <div>
                  <p>
                    <b>Action required:</b> Human underwriter review is required before credit disbursement.
                  </p>
                  {trace.decision_detail?.analyst_guidance && trace.decision_detail.analyst_guidance.length > 0 ? (
                    <ul className="compact-list" style={{ marginTop: 8 }}>
                      {trace.decision_detail.analyst_guidance.map((g, idx) => (
                        <li key={`${g.id}-${idx}`}>
                          <span className="mono badge b-unk" style={{ marginRight: 6 }}>{g.id}</span>
                          {g.action}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p style={{ marginTop: 6 }}>
                      {structuredMissing.some((m) => m.severity === 'critical') && 'Obtain the missing critical evidence first. '}
                      {trace.conflicts.length > 0 && 'Reconcile the conflicting income or credit signals.'}
                    </p>
                  )}
                </div>
              ) : trace.decision === 'REJECT' ? (
                <div>
                  <p>
                    Application did not satisfy automated approval criteria ({nice(trace.decision_reason.toLowerCase())}).
                    {trace.policy_evaluation?.hard_violation && ' A mandatory policy override enforces rejection regardless of repayment prediction.'}
                    {' '}Review policy checks or use What-If Analysis to explore hypothetical thresholds.
                  </p>
                  {trace.decision_detail?.analyst_guidance && trace.decision_detail.analyst_guidance.length > 0 && (
                    <ul className="compact-list" style={{ marginTop: 8 }}>
                      {trace.decision_detail.analyst_guidance.map((g, idx) => (
                        <li key={`${g.id}-${idx}`}>
                          <span className="mono badge b-unk" style={{ marginRight: 6 }}>{g.id}</span>
                          {g.action}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : (
                <p>
                  Application satisfies all evaluated hard and soft policy constraints and exceeds approval probability and confidence thresholds.
                </p>
              )}
              <details style={{ marginTop: 14 }}>
                <summary>Technical Parameter Snapshot (v{trace.param_version})</summary>
                <pre className="json" style={{ marginTop: 8 }}>{JSON.stringify(trace.params_used, null, 2)}</pre>
              </details>
            </section>
          </div>

          {trace.notes_analysis?.has_notes && (
            <section className="card notes-provenance">
              <div className="card-head-row">
                <h3>
                  AI Evidence Extraction &amp; Notes Provenance
                  <span>inferred evidence from underwriter notes · never overrides deterministic policy rules</span>
                </h3>
                <div className="action-row">
                  <span
                    className={`badge ${
                      trace.notes_analysis.extraction_method === 'groq_llm'
                        ? 'b-chain'
                        : trace.notes_analysis.fallback_used
                          ? 'b-inf'
                          : 'b-unk'
                    }`}
                  >
                    {trace.notes_analysis.extraction_method === 'groq_llm'
                      ? `Groq LLM (${trace.notes_analysis.model ?? 'configured model'})`
                      : trace.notes_analysis.fallback_used
                        ? `Deterministic Fallback (${trace.notes_analysis.fallback_reason ?? 'fallback'})`
                        : 'Deterministic Keyword Rules'}
                  </span>
                  <span className="badge b-inf">Inferred Signal: {signed(trace.notes_analysis.score, 2)}</span>
                </div>
              </div>

              <div className="kv-grid" style={{ marginBottom: 10, fontSize: 13 }}>
                <div>
                  <span className="muted">Provider</span>
                  <div style={{ textTransform: 'capitalize' }}><b>{trace.notes_analysis.provider}</b></div>
                </div>
                <div>
                  <span className="muted">Model / Engine</span>
                  <div className="mono">{trace.notes_analysis.model ?? '–'}</div>
                </div>
                <div>
                  <span className="muted">Evidence Type</span>
                  <div>Inferred</div>
                </div>
                <div>
                  <span className="muted">Extraction Method</span>
                  <div>{trace.notes_analysis.used_llm ? 'LLM' : trace.notes_analysis.fallback_used ? 'Deterministic Fallback' : 'Keyword Rules'}</div>
                </div>
              </div>

              <p className="muted" style={{ marginBottom: 10 }}>{trace.notes_analysis.summary}</p>
              <div className="kv-grid">
                <div>
                  <span className="muted">Positive Factors</span>
                  <div className="factor-chips">
                    {trace.notes_analysis.positive_factors.length
                      ? trace.notes_analysis.positive_factors.map((f, i) => <span key={i} className="badge b-obs">{f}</span>)
                      : <span className="muted">None identified in supplied notes.</span>}
                  </div>
                </div>
                <div>
                  <span className="muted">Risk Factors</span>
                  <div className="factor-chips">
                    {trace.notes_analysis.risk_factors.length
                      ? trace.notes_analysis.risk_factors.map((f, i) => <span key={i} className="badge b-hard">{f}</span>)
                      : <span className="muted">None identified in supplied notes.</span>}
                  </div>
                </div>
                {trace.notes_analysis.contradictions.length > 0 && (
                  <div>
                    <span className="muted">Note Contradictions</span>
                    <div className="factor-chips">
                      {trace.notes_analysis.contradictions.map((f, i) => <span key={i} className="badge b-inf">{f}</span>)}
                    </div>
                  </div>
                )}
              </div>

              {verificationSuggestions.length > 0 && (
                <div style={{ marginTop: 12 }}>
                  <span className="muted" style={{ fontSize: 12.5, fontWeight: 600 }}>Additional Verification Suggestions</span>
                  <p className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                    These suggestions are derived from underwriter notes and do not necessarily indicate missing application information.
                  </p>
                  <ul className="suggestion-list">
                    {verificationSuggestions.map((s, i) => (
                      <li key={i}>
                        {s.description} <span className="muted">({s.status_label})</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <p className="muted" style={{ fontSize: 12, marginTop: 10 }}>
                AI-inferred evidence is derived from supplied notes and is not independently verified. It cannot override deterministic lending policies.
              </p>
            </section>
          )}
        </div>
      )}

      {tab === 'evidence' && (
        <section className="card">
          <h3>Evidence &amp; Source Provenance <span>contribution is in log-odds toward repayment</span></h3>
          <div className="tablewrap">
            <table className="evidence-table">
              <thead>
                <tr>
                  <th>Evidence</th>
                  <th>Observed Value</th>
                  <th>Source</th>
                  <th>Kind</th>
                  <th>Reliability</th>
                  <th>Role</th>
                  <th>Contribution</th>
                </tr>
              </thead>
              <tbody>
                {trace.evidence.map((e) => {
                  const barW = e.role === 'scored' ? Math.min(100, (Math.abs(e.contribution) / maxAbsContrib) * 100) : 0
                  return (
                    <tr key={e.id}>
                      <td className="col-evidence">
                        <b className="ev-title">{nice(e.field)}</b>
                        <div className="muted ev-note">{e.note}</div>
                      </td>
                      <td className="mono nowrap ev-val">{formatEvidenceValue(e)}</td>
                      <td className="ev-source">{nice(e.source)}</td>
                      <td className="ev-kind">
                        <span className={`badge ${e.method === 'observed' ? 'b-obs' : 'b-inf'}`} title={e.method === 'observed' ? 'Directly supplied or user-entered data' : 'Inferred from free-text notes'}>
                          {e.method}
                        </span>
                        {e.extraction_method && (
                          <div style={{ marginTop: 4 }}>
                            <span className={`badge ${e.extraction_method === 'groq_llm' ? 'b-chain' : 'b-unk'}`}>
                              {e.extraction_method === 'groq_llm' ? 'Groq LLM' : e.fallback_used ? 'Fallback Rules' : 'Keyword Rules'}
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="nowrap">
                        <span className="bar"><i style={{ width: `${e.reliability * 100}%` }} /></span>{' '}
                        <span className="mono">{e.reliability.toFixed(2)}</span>
                      </td>
                      <td className="nowrap">
                        <span
                          className={`badge ${e.role === 'scored' ? 'b-chain' : 'b-unk'}`}
                          title={
                            e.role === 'scored'
                              ? 'Weighted in repayment model and Average Source Reliability'
                              : e.role === 'cross_check'
                                ? 'Cross-check reference used for conflict detection; excluded from scored weighted trust'
                                : 'Structured affordability/policy input; excluded from scored model weights'
                          }
                        >
                          {e.role === 'cross_check' ? 'Cross-check' : nice(e.role)}
                        </span>
                      </td>
                      <td className="nowrap">
                        {e.role === 'scored' ? (
                          <div className="contrib-cell">
                            <span className={`contrib ${e.contribution > 0 ? 'pos' : e.contribution < 0 ? 'neg' : ''}`}>
                              {signed(e.contribution, 3)}
                            </span>
                            <span className="bar contrib-bar">
                              <i style={{ width: `${barW}%`, background: e.contribution >= 0 ? 'var(--success)' : 'var(--danger)' }} />
                            </span>
                          </div>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="legend-box">
            <b>Role &amp; Provenance Legend:</b>{' '}
            <span><b>Scored</b> = weighted directly in the repayment score and weighted-average source reliability.</span>{' '}
            <span><b>Cross-check</b> = comparison reference for conflict detection (excluded from scored trust).</span>{' '}
            <span><b>Input</b> = policy/DTI parameter without independent logistic weight.</span>{' '}
            <span><b>Observed vs. Inferred</b> = structured user/bureau fields vs. AI-extracted note signals.</span>
          </div>
        </section>
      )}

      {tab === 'reasoning' && (
        <section className="card">
          <h3>Deterministic Reasoning Path <span>step-by-step calculation &amp; rule trace</span></h3>
          <ol className="steps">
            {trace.reasoning.map((s) => (
              <li key={s.step}>
                <span className="n">{s.step}</span>
                <div>
                  <div className="t">
                    {s.title} <span className="badge b-unk" style={{ marginLeft: 6 }}>{s.impact}</span>
                  </div>
                  <div className="muted" style={{ marginTop: 2 }}>{s.detail}</div>
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}

      {tab === 'policies' && (
        <div className="stack">
          <section className="card">
            <h3>Policy Evaluation <span>version {trace.policy_version}</span></h3>
            <div className="tablewrap">
              <table>
                <thead>
                  <tr><th>Rule</th><th>Class</th><th>Expected</th><th>Observed</th><th>Status</th><th>Explanation</th></tr>
                </thead>
                <tbody>
                  {trace.policies.map((p) => (
                    <tr key={p.id}>
                      <td><b>{p.id}</b><div className="muted" style={{ fontSize: 12.5 }}>{p.description}</div></td>
                      <td><span className={`badge ${p.type === 'hard' ? 'b-hard' : 'b-soft'}`}>{p.type}</span></td>
                      <td className="mono">{p.expected ?? `${p.op === 'gte' ? '≥' : '≤'} ${p.threshold}`}</td>
                      <td className="mono">{p.value ?? 'unknown'}</td>
                      <td>
                        <span className={`badge ${p.status === 'passed' ? 'b-ok' : p.status === 'violated' ? 'b-hard' : 'b-unk'}`}>
                          {p.status}
                        </span>
                      </td>
                      <td className="muted" style={{ fontSize: 13 }}>{p.explanation ?? '–'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <div className="two">
            <section className="card">
              <h3>Conflicting Evidence</h3>
              {trace.conflicts.length === 0 ? <p className="empty">No conflicts detected.</p> : trace.conflicts.map((x) => (
                <div className="issue" key={x.id}>
                  <b>{x.id}</b> · severity {x.severity.toFixed(2)}
                  {x.confidence_impact != null && ` (−${pp(x.confidence_impact, 1)})`}
                  {' '}· evidence: {x.evidence.map((eid) => nice(eid.replace('E-', ''))).join(', ')}
                  <br />{x.explanation ?? x.description}
                  {x.recommended_verification && (
                    <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>Verify: {x.recommended_verification}</div>
                  )}
                </div>
              ))}
            </section>
            <section className="card">
              <h3>Structured Missing Information</h3>
              {structuredMissing.length === 0 ? (
                <p className="empty">Complete — no required structured fields are missing.</p>
              ) : structuredMissing.map((m) => (
                <div className={`issue ${m.severity === 'critical' ? 'crit' : ''}`} key={m.field}>
                  <b>{nice(m.field)}</b> · {m.severity}<br />{m.why_it_matters ?? m.reason}
                </div>
              ))}
            </section>
          </div>
        </div>
      )}

      {tab === 'graph' && (
        <section className="card">
          <h3>Visual Evidence Graph <span>sources → evidence → decision ← policies &amp; missingness</span></h3>
          <EvidenceGraph graph={trace.graph} />
        </section>
      )}

      {tab === 'whatif' && <WhatIfPanel trace={trace} externalChanges={externalWhatIf} />}

      {tab === 'outcome' && (
        <section className="card">
          <h3>Actual Outcome &amp; Continuous Learning</h3>
          {outcome ? (
            <OutcomeReport o={outcome} />
          ) : (
            <>
              <p className="muted" style={{ marginBottom: 14 }}>
                Record the real-world repayment outcome once known. Outcomes can be recorded <b>once per decision</b> and permanently update
                model weights, source reliabilities, and the tamper-evident audit ledger. Note: <b>Paid Late</b> is modeled with a fractional
                target of <code>0.3</code>.
              </p>
              <div className="outcomes">
                <button type="button" className="o-btn approve" disabled={busy} onClick={() => setPendingOutcome('REPAID')}>
                  Repaid in Full (1.0)
                </button>
                <button type="button" className="o-btn refer" disabled={busy} onClick={() => setPendingOutcome('LATE')}>
                  Paid Late (0.3)
                </button>
                <button type="button" className="o-btn reject" disabled={busy} onClick={() => setPendingOutcome('DEFAULTED')}>
                  Defaulted (0.0)
                </button>
              </div>
            </>
          )}
          {err && <div className="err" role="alert">{err}</div>}
        </section>
      )}

      {tab === 'trace' && (
        <section className="card">
          <div className="card-head-row">
            <h3>Machine-Readable Audit Trace <span>immutable snapshot stored in ledger block #{trace.ledger.seq}</span></h3>
            <button type="button" className="btn btn-sm" onClick={download}>Download Complete JSON</button>
          </div>
          <div className="kv-grid" style={{ marginBottom: 14 }}>
            <div><span className="muted">Decision Hash</span><div className="mono hash-break">{trace.ledger.hash}</div></div>
            <div><span className="muted">Previous Block Hash</span><div className="mono hash-break">{trace.ledger.prev_hash}</div></div>
          </div>
          <pre className="json">{JSON.stringify(trace, null, 2)}</pre>
        </section>
      )}

      <ConfirmDialog
        open={pendingOutcome !== null}
        title="Confirm Outcome Submission"
        message={
          pendingOutcome
            ? `Permanently record outcome "${pendingOutcome}" for decision ${trace.decision_id}? This appends an immutable OUTCOME block to the audit ledger and updates model parameters. Duplicate submissions are not permitted.`
            : ''
        }
        confirmLabel={`Record ${pendingOutcome ?? ''}`}
        busy={busy}
        onConfirm={() => void confirmRecord()}
        onCancel={() => setPendingOutcome(null)}
      />
    </div>
  )
}
