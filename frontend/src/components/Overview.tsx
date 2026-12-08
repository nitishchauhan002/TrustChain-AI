import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import type { DecisionSummary, Health, LlmCheck, Metrics, Role, Verify } from '../types'
import { money, pct, SourceKindBadge, VerdictBadge } from './ui'

export function Overview({
  version,
  health,
  userRole,
  onNavigate,
  onOpenDecision,
  onVerifyAudit,
}: {
  version: number
  health: Health | null
  userRole: Role
  onNavigate: (path: string) => void
  onOpenDecision: (id: string) => void
  onVerifyAudit: () => void
}) {
  const [metrics, setMetrics] = useState<Metrics | null>(null)
  const [recent, setRecent] = useState<DecisionSummary[] | null>(null)
  const [verify, setVerify] = useState<Verify | null>(null)
  const [llmCheck, setLlmCheck] = useState<LlmCheck | null>(null)
  const [busyLlm, setBusyLlm] = useState(false)
  const [err, setErr] = useState('')
  const [busyVerify, setBusyVerify] = useState(false)

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const [m, d, v] = await Promise.all([api.metrics(signal), api.decisions(15, 0, signal), api.verify(signal)])
      setMetrics(m)
      setRecent(d)
      setVerify(v)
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

  const runVerify = async () => {
    setBusyVerify(true)
    try {
      setVerify(await api.verify())
      onVerifyAudit()
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusyVerify(false)
    }
  }

  const runLlmCheck = async () => {
    setBusyLlm(true)
    setErr('')
    try {
      setLlmCheck(await api.llmCheck())
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusyLlm(false)
    }
  }

  const counts = metrics?.decision_counts ?? { APPROVE: 0, REJECT: 0, REFER_TO_HUMAN: 0 }
  const totalDec = metrics?.decisions ?? 0
  const approvePct = totalDec ? (counts.APPROVE / totalDec) * 100 : 0
  const rejectPct = totalDec ? (counts.REJECT / totalDec) * 100 : 0
  const referPct = totalDec ? (counts.REFER_TO_HUMAN / totalDec) * 100 : 0

  return (
    <div className="stack">
      <div className="pagehead-row">
        <div className="pagehead">
          <h1>Decision Intelligence Overview</h1>
          <p>Real-time visibility across credit decisions, uncertainty referrals, online learning, and ledger verification.</p>
        </div>
        <div className="action-row">
          <button type="button" className="btn ghost" disabled={busyVerify} onClick={() => void runVerify()}>
            {busyVerify ? 'Verifying…' : 'Verify Audit Ledger'}
          </button>
          <button type="button" className="btn" onClick={() => onNavigate('/decide')}>
            + New Decision
          </button>
        </div>
      </div>

      {err && <div className="err" role="alert">{err}</div>}

      {!metrics ? (
        <div className="stats">
          {Array.from({ length: 6 }).map((_, i) => (
            <div className="stat skeleton" key={i}><div className="sk-line" /><div className="sk-line short" /></div>
          ))}
        </div>
      ) : (
        <>
          <div className="stats">
            <div className="stat">
              <span className="stat-label">Total Decisions</span>
              <b>{metrics.decisions}</b>
              <span className="stat-sub">
                {metrics.source_counts?.live ?? 0} live · {metrics.source_counts?.simulation ?? 0} sim · {metrics.source_counts?.dataset_import ?? 0} CSV
              </span>
            </div>
            <div className="stat stat-approve">
              <span className="stat-label">Approved</span>
              <b>{counts.APPROVE}</b>
              <span className="stat-sub">{totalDec ? `${approvePct.toFixed(0)}% of total` : 'No decisions yet'}</span>
            </div>
            <div className="stat stat-reject">
              <span className="stat-label">Rejected</span>
              <b>{counts.REJECT}</b>
              <span className="stat-sub">{totalDec ? `${rejectPct.toFixed(0)}% of total` : 'No decisions yet'}</span>
            </div>
            <div className="stat stat-refer">
              <span className="stat-label">Human Review</span>
              <b>{counts.REFER_TO_HUMAN}</b>
              <span className="stat-sub">{totalDec ? `${referPct.toFixed(0)}% referred` : 'No decisions yet'}</span>
            </div>
            <div className="stat">
              <span className="stat-label">Recorded Outcomes</span>
              <b>{metrics.outcomes}</b>
              <span className="stat-sub">{metrics.pending} awaiting feedback</span>
            </div>
            <div className="stat">
              <span className="stat-label">Model Version</span>
              <b>v{metrics.params.version}</b>
              <span className="stat-sub">Policy {health?.policy_version ?? '–'}</span>
            </div>
            <div className="stat">
              <span className="stat-label">Audit Integrity</span>
              <b className={verify?.valid ? 'pos' : verify ? 'neg' : ''}>
                {verify ? (verify.valid ? 'Intact' : `Broken #${verify.broken_at}`) : '–'}
              </b>
              <span className="stat-sub">{verify ? `${verify.length} chained blocks` : 'Checking…'}</span>
            </div>
            <div className="stat">
              <span className="stat-label">Observed Accuracy</span>
              <b>{pct(metrics.accuracy, 1)}</b>
              <span className="stat-sub">Brier {metrics.brier != null ? metrics.brier.toFixed(3) : '–'}</span>
            </div>
          </div>

          <div className="two">
            <section className="card">
              <h3>Decision Distribution <span>across all recorded applications</span></h3>
              {totalDec === 0 ? (
                <p className="empty">No decisions recorded yet. Run a new loan assessment to populate distribution metrics.</p>
              ) : (
                <div>
                  <div className="dist-bar" role="img" aria-label={`Approved ${counts.APPROVE}, Referred ${counts.REFER_TO_HUMAN}, Rejected ${counts.REJECT}`}>
                    {approvePct > 0 && <div className="dist-seg approve" style={{ width: `${approvePct}%` }} title={`Approved: ${counts.APPROVE}`} />}
                    {referPct > 0 && <div className="dist-seg refer" style={{ width: `${referPct}%` }} title={`Human Review: ${counts.REFER_TO_HUMAN}`} />}
                    {rejectPct > 0 && <div className="dist-seg reject" style={{ width: `${rejectPct}%` }} title={`Rejected: ${counts.REJECT}`} />}
                  </div>
                  <div className="dist-legend">
                    <span><i className="dot approve" /> Approved ({counts.APPROVE})</span>
                    <span><i className="dot refer" /> Human Review ({counts.REFER_TO_HUMAN})</span>
                    <span><i className="dot reject" /> Rejected ({counts.REJECT})</span>
                  </div>
                </div>
              )}
            </section>

            <section className="card">
              <h3>Learning &amp; Calibration Summary <span>from verified outcomes</span></h3>
              {metrics.outcomes === 0 ? (
                <p className="empty">No actual outcomes recorded yet. Record loan outcomes on any decision to trigger online learning and error attribution.</p>
              ) : (
                <div className="kv-grid">
                  <div>
                    <span className="muted">Brier Score (lower is better)</span>
                    <div className="kv-val mono">{metrics.brier?.toFixed(4) ?? '–'}</div>
                  </div>
                  <div>
                    <span className="muted">Expected Calibration Error</span>
                    <div className="kv-val mono">{metrics.ece?.toFixed(4) ?? '–'}</div>
                  </div>
                  <div>
                    <span className="muted">Outcome Referral Rate</span>
                    <div className="kv-val mono">{pct(metrics.referral_rate, 1)}</div>
                  </div>
                  <div>
                    <span className="muted">Model Updates Applied</span>
                    <div className="kv-val mono">{metrics.params.version} step(s)</div>
                  </div>
                </div>
              )}
            </section>
          </div>

          <section className="card">
            <div className="card-head-row">
              <h3>
                AI Notes Extraction Status{' '}
                <span>optional untrusted note analysis; core scoring &amp; policy remain 100% deterministic</span>
              </h3>
              {userRole === 'admin' && (
                <button type="button" className="btn ghost btn-sm" disabled={busyLlm} onClick={() => void runLlmCheck()}>
                  {busyLlm ? 'Testing Groq…' : 'Verify Groq Connection'}
                </button>
              )}
            </div>
            <div className="kv-grid">
              <div>
                <span className="muted">Configured Provider</span>
                <div className="kv-val" style={{ fontSize: 15 }}>
                  {health?.llm_enabled ? `Groq (${health.llm_provider ?? 'groq'})` : 'Deterministic Rules'}
                </div>
              </div>
              <div>
                <span className="muted">Model / Fallback</span>
                <div className="kv-val mono" style={{ fontSize: 14 }}>
                  {health?.llm_enabled ? (health.llm_model ?? 'openai/gpt-oss-120b') : 'keyword-rules-v1'}
                </div>
              </div>
              <div>
                <span className="muted">Configuration State</span>
                <div style={{ marginTop: 4 }}>
                  {health?.llm_enabled ? (
                    <span className="badge b-obs">Groq AI Configured</span>
                  ) : health?.llm_feature_enabled === false ? (
                    <span className="badge b-unk">LLM Disabled (Rules Active)</span>
                  ) : (
                    <span className="badge b-inf">Deterministic Mode (No Key)</span>
                  )}
                </div>
              </div>
              {llmCheck && (
                <div>
                  <span className="muted">Live Connectivity Check</span>
                  <div style={{ marginTop: 4 }}>
                    <span className={`badge ${llmCheck.ok ? 'b-obs' : 'b-inf'}`}>
                      {llmCheck.ok ? `Groq AI Verified (${llmCheck.latency_ms ?? 0} ms)` : 'Fallback Active'}
                    </span>
                    <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{llmCheck.detail}</div>
                  </div>
                </div>
              )}
            </div>
          </section>
        </>
      )}

      <section className="card">
        <div className="card-head-row">
          <h3>Recent Decisions <span>click any row to inspect its full explainable trace</span></h3>
          <button type="button" className="btn ghost btn-sm" onClick={() => onNavigate('/ledger')}>
            Open Audit Ledger
          </button>
        </div>
        {!recent ? (
          <p className="loading">Loading recent decisions…</p>
        ) : recent.length === 0 ? (
          <div className="empty-box">
            <p>No loan decisions have been recorded yet.</p>
            <button type="button" className="btn" onClick={() => onNavigate('/decide')}>Create First Decision</button>
          </div>
        ) : (
          <div className="tablewrap">
            <table>
              <thead>
                <tr>
                  <th>Decision ID</th>
                  <th>Applicant</th>
                  <th>Amount</th>
                  <th>Source</th>
                  <th>Verdict</th>
                  <th>Repay Prob</th>
                  <th>Confidence</th>
                  <th>Actual Outcome</th>
                  <th>Created</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((r) => (
                  <tr key={r.decision_id} className="row-click" onClick={() => onOpenDecision(r.decision_id)}>
                    <td className="mono">
                      <button
                        type="button"
                        className="link-btn mono"
                        onClick={(e) => {
                          e.stopPropagation()
                          onOpenDecision(r.decision_id)
                        }}
                      >
                        {r.decision_id}
                      </button>
                    </td>
                    <td><b>{r.applicant_name}</b></td>
                    <td className="mono">{money(r.requested_amount)}</td>
                    <td><SourceKindBadge kind={r.source_kind} /></td>
                    <td><VerdictBadge decision={r.decision} /></td>
                    <td className="mono">{pct(r.p_repay, 1)}</td>
                    <td className="mono">{pct(r.confidence, 0)}</td>
                    <td>
                      {r.outcome ? (
                        <span className={`badge ${r.correct === true ? 'b-ok' : r.correct === false ? 'b-hard' : 'b-soft'}`}>
                          {r.outcome}
                        </span>
                      ) : (
                        <span className="muted">Pending</span>
                      )}
                    </td>
                    <td className="muted" style={{ fontSize: 12.5 }}>{new Date(r.created_at).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
