import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import type { Metrics, Role, SourceKind } from '../types'
import { AdminAgentAnalytics } from './AdminAgentAnalytics'
import { LineChart } from './LineChart'
import { nice, pct, signed } from './ui'

type ContextTab = 'all' | SourceKind

function ParamTable({
  title,
  now,
  init,
  digits = 2,
}: {
  title: string
  now: Record<string, number>
  init: Record<string, number>
  digits?: number
}) {
  return (
    <section className="card">
      <h3>{title}</h3>
      <div className="tablewrap">
        <table>
          <thead><tr><th>Parameter</th><th>Initial</th><th>Current</th><th>Delta</th></tr></thead>
          <tbody>
            {Object.keys(init).map((k) => {
              const d = now[k] - init[k]
              return (
                <tr key={k}>
                  <td>{nice(k)}</td>
                  <td className="mono">{init[k].toFixed(digits)}</td>
                  <td className="mono"><b>{now[k].toFixed(digits)}</b></td>
                  <td className={`delta ${d > 0.005 ? 'pos' : d < -0.005 ? 'neg' : 'muted'}`}>{signed(d, digits)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}

const fmtStat = (v: number | null | undefined, fn: (n: number) => string) =>
  v == null ? 'Insufficient data' : fn(v)

export function Learning({
  version,
  role,
  onNavigate,
  initialSubTab = 'model',
}: {
  version: number
  role: Role
  onNavigate: (path: string) => void
  initialSubTab?: 'model' | 'agent'
}) {
  const [m, setM] = useState<Metrics | null>(null)
  const [ctx, setCtx] = useState<ContextTab>('all')
  const [section, setSection] = useState<'model' | 'agent'>(initialSubTab)
  const [err, setErr] = useState('')

  useEffect(() => {
    setSection(initialSubTab)
  }, [initialSubTab])

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      setM(await api.metrics(signal))
      setErr('')
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setErr((e as Error).message)
    }
  }, [])

  useEffect(() => {
    const ctrl = new AbortController()
    void load(ctrl.signal)
    return () => ctrl.abort()
  }, [load, version])

  const sim = m?.simulation
  const gain = sim && sim.brier_frozen_last_half > 0 ? 1 - sim.brier_adaptive_last_half / sim.brier_frozen_last_half : 0
  const phist = m?.param_history ?? []
  const sampleStep = Math.max(1, Math.ceil(phist.length / 20))
  const sampledHistory = phist.filter((_, i) => i % sampleStep === 0 || i === phist.length - 1)

  const sub = m && ctx !== 'all' ? m.by_source?.[ctx] : null
  const viewMetrics = sub
    ? {
        decisions: sub.decisions,
        outcomes: sub.outcomes,
        pending: sub.pending,
        accuracy: sub.accuracy,
        balanced_accuracy: sub.balanced_accuracy,
        auc: sub.auc,
        brier: sub.brier,
        log_loss: sub.log_loss,
        ece: sub.ece,
        agreement: sub.observed_outcome_agreement,
        agNum: sub.agreement_num,
        agDen: sub.agreement_den,
        approval_rate: sub.approval_rate,
        rejection_rate: sub.rejection_rate,
        referral_rate: sub.referral_rate,
        coverage: sub.automated_coverage,
        counts: sub.decision_counts,
      }
    : m
      ? {
          decisions: m.decisions,
          outcomes: m.outcomes,
          pending: m.pending,
          accuracy: m.prediction_accuracy ?? m.accuracy,
          balanced_accuracy: m.balanced_accuracy,
          auc: m.auc,
          brier: m.brier,
          log_loss: m.log_loss,
          ece: m.ece,
          agreement: m.observed_outcome_agreement,
          agNum: m.agreement_num ?? 0,
          agDen: m.agreement_den ?? 0,
          approval_rate: m.approval_rate,
          rejection_rate: m.rejection_rate,
          referral_rate: m.referral_rate,
          coverage: m.automated_coverage,
          counts: m.decision_counts ?? { APPROVE: 0, REJECT: 0, REFER_TO_HUMAN: 0 },
        }
      : null

  return (
    <div className="stack">
      <div className="pagehead-row">
        <div className="pagehead">
          <h1>Learning &amp; Model Analytics</h1>
          <p>
            Track online learning across feature weights, source reliabilities, statistical calibration, and error attribution.
            Evaluation slices separate live traffic, synthetic simulations, and CSV imports transparently.
          </p>
        </div>
        {role === 'admin' && (
          <button type="button" className="btn ghost" onClick={() => onNavigate('/dataset')}>
            Open Dataset &amp; Simulation Tools
          </button>
        )}
      </div>

      {role === 'admin' && (
        <div className="subtabs">
          <button type="button" className={`subtab ${section === 'model' ? 'active' : ''}`} onClick={() => setSection('model')}>
            Model Learning &amp; Calibration
          </button>
          <button type="button" className={`subtab ${section === 'agent' ? 'active' : ''}`} onClick={() => setSection('agent')}>
            TrustBot &amp; Support Telemetry
          </button>
        </div>
      )}

      {err && <div className="err" role="alert">{err}</div>}

      {section === 'agent' && role === 'admin' ? (
        <AdminAgentAnalytics />
      ) : !m || !viewMetrics ? (
        <p className="loading">Loading model analytics…</p>
      ) : (
        <>
          <div className="card" style={{ padding: '12px 16px' }}>
            <div className="toolbar">
              <div className="presets" role="tablist" aria-label="Evaluation context filter">
                {([
                  ['all', `All Audited Events (${m.decisions})`],
                  ['live', `Live Decisions (${m.source_counts?.live ?? 0})`],
                  ['simulation', `Synthetic Simulation (${m.source_counts?.simulation ?? 0})`],
                  ['dataset_import', `CSV Dataset Import (${m.source_counts?.dataset_import ?? 0})`],
                ] as [ContextTab, string][]).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={ctx === k}
                    className={`chip ${ctx === k ? 'active' : ''}`}
                    onClick={() => setCtx(k)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <span className="muted" style={{ fontSize: 12.5 }}>
                Calibration samples: <b>{m.calibration_samples ?? 0}</b> non-override outcomes
              </span>
            </div>
          </div>

          <div className="stats">
            <div className="stat">
              <span className="stat-label">Decisions / Outcomes</span>
              <b>{viewMetrics.decisions} / {viewMetrics.outcomes}</b>
              <span className="stat-sub">{viewMetrics.pending} awaiting outcome</span>
            </div>
            <div className="stat">
              <span className="stat-label">Prediction Accuracy</span>
              <b>{fmtStat(viewMetrics.accuracy, (v) => pct(v, 1))}</b>
              <span className="stat-sub">Balanced: {fmtStat(viewMetrics.balanced_accuracy, (v) => pct(v, 1))}</span>
            </div>
            <div className="stat">
              <span className="stat-label">ROC-AUC</span>
              <b>{fmtStat(viewMetrics.auc, (v) => v.toFixed(4))}</b>
              <span className="stat-sub">Probability ranking quality</span>
            </div>
            <div className="stat">
              <span className="stat-label">Brier / Log Loss</span>
              <b>{fmtStat(viewMetrics.brier, (v) => v.toFixed(4))}</b>
              <span className="stat-sub">Log loss: {fmtStat(viewMetrics.log_loss, (v) => v.toFixed(4))}</span>
            </div>
            <div className="stat">
              <span className="stat-label">Calibration Error (ECE)</span>
              <b>{fmtStat(viewMetrics.ece, (v) => v.toFixed(4))}</b>
              <span className="stat-sub">Bin ECE: {fmtStat(m.bin_ece, (v) => v.toFixed(4))}</span>
            </div>
            <div className="stat">
              <span className="stat-label">Outcome Agreement</span>
              <b>{fmtStat(viewMetrics.agreement, (v) => pct(v, 1))}</b>
              <span className="stat-sub">
                {viewMetrics.agDen > 0
                  ? `${viewMetrics.agNum}/${viewMetrics.agDen} automated calls`
                  : 'Insufficient automated outcomes'}
              </span>
            </div>
            <div className="stat">
              <span className="stat-label">Policy Action Mix</span>
              <b>{fmtStat(viewMetrics.coverage, (v) => pct(v, 0))} auto</b>
              <span className="stat-sub">
                {fmtStat(viewMetrics.approval_rate, (v) => pct(v, 0))} appr · {fmtStat(viewMetrics.rejection_rate, (v) => pct(v, 0))} rej · {fmtStat(viewMetrics.referral_rate, (v) => pct(v, 0))} refer
              </span>
            </div>
            <div className="stat">
              <span className="stat-label">Model Version</span>
              <b>v{m.params.version}</b>
              <span className="stat-sub">Bias {signed(m.params.bias, 3)}</span>
            </div>
          </div>

          {sim ? (
            <section className="card">
              <h3>Adaptive vs. Frozen Initial Model <span>Synthetic Portfolio ({sim.n} loans, seed {sim.seed})</span></h3>
              <p className="muted" style={{ marginBottom: 12 }}>
                Second-half Brier score:{' '}
                <b>{sim.brier_frozen_last_half.toFixed(4)}</b> (frozen) vs.{' '}
                <b>{sim.brier_adaptive_last_half.toFixed(4)}</b> (adaptive)
                {gain > 0 ? ` — ${(gain * 100).toFixed(1)}% lower Brier error.` : gain < 0 ? ` — ${Math.abs(gain * 100).toFixed(1)}% higher Brier error.` : '.'}
              </p>
              <div className="two">
                <div>
                  <b>Brier Score per 25 Loans (lower is better)</b>
                  <LineChart
                    labels={sim.windows.map((w) => w.upto)}
                    series={[
                      { name: 'Frozen initial model', color: '#94A3B8', dashed: true, points: sim.windows.map((w) => w.brier_frozen) },
                      { name: 'TrustChain adaptive', color: '#4F46E5', points: sim.windows.map((w) => w.brier_adaptive) },
                    ]}
                  />
                </div>
                <div>
                  <b>Accuracy per 25 Loans (higher is better)</b>
                  <LineChart
                    labels={sim.windows.map((w) => w.upto)}
                    format={(v) => `${(v * 100).toFixed(0)}%`}
                    series={[
                      { name: 'Frozen initial model', color: '#94A3B8', dashed: true, points: sim.windows.map((w) => w.acc_frozen) },
                      { name: 'TrustChain adaptive', color: '#059669', points: sim.windows.map((w) => w.acc_adaptive) },
                    ]}
                  />
                </div>
              </div>
            </section>
          ) : (m.windows && m.windows.length > 0) ? (
            <section className="card">
              <h3>Rolling Outcome Performance <span>per 25 recorded outcomes</span></h3>
              <div className="two">
                <div>
                  <b>Brier Score Trend (lower is better)</b>
                  <LineChart labels={m.windows.map((w) => w.upto)} series={[{ name: 'Brier score', color: '#4F46E5', points: m.windows.map((w) => w.brier) }]} />
                </div>
                <div>
                  <b>Accuracy Trend (higher is better)</b>
                  <LineChart labels={m.windows.map((w) => w.upto)} format={(v) => `${(v * 100).toFixed(0)}%`} series={[{ name: 'Accuracy', color: '#059669', points: m.windows.map((w) => w.accuracy) }]} />
                </div>
              </div>
            </section>
          ) : null}

          {sampledHistory.length >= 2 && (
            <div className="two">
              <section className="card">
                <h3>Feature Weight Evolution <span>across model updates</span></h3>
                <LineChart
                  labels={sampledHistory.map((h) => `v${h.version}`)}
                  series={[
                    { name: 'Credit', color: '#4F46E5', points: sampledHistory.map((h) => h.weights.credit) },
                    { name: 'Affordability', color: '#059669', points: sampledHistory.map((h) => h.weights.affordability) },
                    { name: 'Employment', color: '#D97706', points: sampledHistory.map((h) => h.weights.employment) },
                    { name: 'Banking', color: '#DC2626', points: sampledHistory.map((h) => h.weights.banking) },
                  ]}
                />
              </section>
              <section className="card">
                <h3>Source Reliability Evolution <span>learned trust weights</span></h3>
                <LineChart
                  labels={sampledHistory.map((h) => `v${h.version}`)}
                  series={[
                    { name: 'Credit bureau', color: '#4F46E5', points: sampledHistory.map((h) => h.reliability.credit_bureau) },
                    { name: 'Bank statement', color: '#059669', points: sampledHistory.map((h) => h.reliability.bank_statement) },
                    { name: 'HR letter', color: '#DC2626', points: sampledHistory.map((h) => h.reliability.hr_letter) },
                    { name: 'Self-declared', color: '#D97706', points: sampledHistory.map((h) => h.reliability.self_declared) },
                  ]}
                />
              </section>
            </div>
          )}

          <div className="two">
            <ParamTable title="Feature Weights (Initial vs. Current)" now={m.params.weights} init={m.initial_params.weights} />
            <ParamTable title="Source Reliabilities (Initial vs. Current)" now={m.params.reliability} init={m.initial_params.reliability} digits={3} />
          </div>

          <div className="two">
            <section className="card">
              <h3>Error Attribution Distribution</h3>
              {Object.keys(m.error_types).length === 0 ? (
                <p className="empty">Insufficient data — no outcomes recorded yet.</p>
              ) : (
                <div className="tablewrap">
                  <table>
                    <thead><tr><th>Category</th><th>Count</th></tr></thead>
                    <tbody>
                      {Object.entries(m.error_types).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
                        <tr key={k}><td>{nice(k)}</td><td className="mono">{v}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <h3 style={{ marginTop: 18 }}>Cumulative Blame by Source</h3>
              {Object.keys(m.blame_by_source).length === 0 ? (
                <p className="empty">No automated mispredictions attributed yet.</p>
              ) : (() => {
                const max = Math.max(0.01, ...Object.values(m.blame_by_source))
                return Object.entries(m.blame_by_source).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
                  <div className="blame" key={k}>
                    <span>{nice(k)}</span>
                    <span className="bar"><i style={{ width: `${(v / max) * 100}%` }} /></span>
                    <span className="mono">{v.toFixed(2)}</span>
                  </div>
                ))
              })()}
            </section>

            <section className="card">
              <h3>Confidence Calibration Bins <span>claimed confidence vs. prediction accuracy (excludes hard overrides)</span></h3>
              {m.calibration_bins.length === 0 ? (
                <p className="empty">
                  Calibration Status: Insufficient historical outcomes (requires &gt;= 8 non-policy outcomes per 10% bin for shrinkage).
                </p>
              ) : (
                <div className="tablewrap">
                  <table>
                    <thead><tr><th>Confidence Bin</th><th>Samples</th><th>Avg Claimed</th><th>Observed Acc</th><th>Status</th></tr></thead>
                    <tbody>
                      {m.calibration_bins.map((b) => (
                        <tr key={b.lo}>
                          <td className="mono">{pct(b.lo)}–{pct(b.hi)}</td>
                          <td className="mono">{b.n}</td>
                          <td className="mono">{pct(b.avg_confidence, 1)}</td>
                          <td className="mono">{pct(b.accuracy, 1)}</td>
                          <td>
                            <span className={`badge ${b.n >= 8 ? 'b-ok' : 'b-unk'}`}>
                              {b.n >= 8 ? 'Calibrated' : `Insufficient (${b.n}/8)`}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  )
}
