import { useState, type ChangeEvent } from 'react'
import { api } from '../api'
import type { EvalModelMetrics, ImportReport, MultiseedBenchmark, Sim } from '../types'
import { ConfirmDialog, pct } from './ui'

function EvalRow({ label, m }: { label: string; m: EvalModelMetrics }) {
  const agreement = m.observed_outcome_agreement !== undefined ? m.observed_outcome_agreement : m.automated_accuracy
  const agreeCount =
    m.observed_outcome_agreement_num != null && m.observed_outcome_agreement_den != null
      ? ` (${m.observed_outcome_agreement_num}/${m.observed_outcome_agreement_den})`
      : ''
  return (
    <tr>
      <td><b>{label}</b></td>
      <td className="mono">{m.brier.toFixed(4)}</td>
      <td className="mono">{m.log_loss != null ? m.log_loss.toFixed(4) : '–'}</td>
      <td className="mono">
        {pct(m.accuracy, 1)}
        {m.prediction_correct_n != null ? ` (${m.prediction_correct_n}/${m.n})` : ''}
      </td>
      <td className="mono">{m.balanced_accuracy != null ? pct(m.balanced_accuracy, 1) : 'Insufficient data'}</td>
      <td className="mono">{m.auc == null ? 'N/A (single class)' : m.auc.toFixed(4)}</td>
      <td className="mono">{m.ece != null ? m.ece.toFixed(4) : '–'}</td>
      <td className="mono">
        {m.automated_coverage != null
          ? `${pct(m.automated_coverage, 1)} (${m.automated_n ?? 0}${m.hard_policy_n != null ? `: ${m.model_automated_n ?? 0} model / ${m.hard_policy_n} policy` : ''})`
          : '100%'}
      </td>
      <td className="mono">{agreement !== undefined ? `${pct(agreement, 1)}${agreeCount}` : '–'}</td>
      <td className="mono">{m.referral_rate != null ? `${pct(m.referral_rate, 1)} (${m.refer_n ?? 0})` : '0.0%'}</td>
    </tr>
  )
}

export function DatasetEval({ onChanged }: { onChanged: () => void }) {
  const [csvText, setCsvText] = useState('')
  const [fileName, setFileName] = useState('')
  const [holdout, setHoldout] = useState(0.2)
  const [seed, setSeed] = useState(42)
  const [resetBefore, setResetBefore] = useState(true)
  const [importRep, setImportRep] = useState<ImportReport | null>(null)
  const [multiRep, setMultiRep] = useState<MultiseedBenchmark | null>(null)

  const [simN, setSimN] = useState(300)
  const [simSeed, setSimSeed] = useState(7)
  const [simRep, setSimRep] = useState<Sim | null>(null)

  const [busy, setBusy] = useState<'import' | 'benchmark' | 'sample' | 'sim' | 'reset' | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')

  const handleFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setFileName(file.name)
    const text = await file.text()
    setCsvText(text)
    setErr('')
  }

  const downloadSample = async () => {
    setBusy('sample')
    setErr('')
    try {
      const text = await api.sampleDataset()
      const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
      const link = document.createElement('a')
      link.href = url
      link.download = 'sample_loans.csv'
      link.click()
      URL.revokeObjectURL(url)
      setMsg('Downloaded sample_loans.csv (400 synthetic rows).')
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const loadSampleIntoEditor = async () => {
    setBusy('sample')
    setErr('')
    try {
      const text = await api.sampleDataset()
      setCsvText(text)
      setFileName('sample_loans.csv')
      setMsg('Loaded bundled sample_loans.csv into evaluator.')
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const runImport = async () => {
    if (!csvText.trim()) {
      setErr('Please upload or paste a CSV dataset first.')
      return
    }
    setBusy('import')
    setErr('')
    setMsg('')
    try {
      const rep = await api.importDataset(csvText, holdout, resetBefore, seed)
      setImportRep(rep)
      onChanged()
      setMsg(`Evaluated ${rep.rows_total} rows (${rep.learned_from} trained, ${rep.held_out} held out).`)
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const runBenchmark = async () => {
    if (!csvText.trim()) {
      setErr('Please upload or paste a CSV dataset first.')
      return
    }
    setBusy('benchmark')
    setErr('')
    setMsg('')
    try {
      const rep = await api.benchmarkDataset(csvText, holdout || 0.2)
      setMultiRep(rep)
      setMsg(`Completed isolated 3-seed benchmark (seeds ${rep.seeds.join(', ')}) on ${rep.rows_total} rows without altering the live ledger.`)
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const runSim = async () => {
    setBusy('sim')
    setErr('')
    setMsg('')
    try {
      const rep = await api.simulate(simN, simSeed, true)
      setSimRep(rep)
      onChanged()
      setMsg(`Synthetic simulation complete (${rep.n} loans). View full curves in Learning & Analytics.`)
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const doReset = async () => {
    setBusy('reset')
    setErr('')
    setMsg('')
    try {
      await api.reset()
      setImportRep(null)
      setSimRep(null)
      setConfirmReset(false)
      onChanged()
      setMsg('System reset complete: ledger, learned parameters, and calibration history cleared.')
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const ev = importRep?.evaluation

  return (
    <div className="stack">
      <div className="pagehead">
        <h1>Dataset Evaluation &amp; Admin Controls</h1>
        <p>
          Scientifically honest train/holdout evaluation: rows are shuffled deterministically, training rows update the live model and ledger,
          and holdout rows are strictly isolated from learning and calibration.
        </p>
      </div>

      {err && <div className="err" role="alert">{err}</div>}
      {msg && <div className="callout info" role="status">{msg}</div>}

      <section className="card">
        <div className="card-head-row">
          <h3>CSV Dataset Import &amp; Holdout Benchmark</h3>
          <div className="action-row">
            <button type="button" className="btn ghost btn-sm" disabled={busy !== null} onClick={() => void downloadSample()}>
              Download Sample CSV
            </button>
            <button type="button" className="btn ghost btn-sm" disabled={busy !== null} onClick={() => void loadSampleIntoEditor()}>
              Load Sample CSV
            </button>
          </div>
        </div>

        <p className="muted" style={{ marginBottom: 12 }}>
          Required columns: <code>requested_amount</code>, <code>tenure_months</code>, <code>outcome</code> (<code>REPAID</code>,{' '}
          <code>DEFAULTED</code>, <code>LATE</code>, or <code>1</code>/<code>0</code>). Optional: <code>applicant_name</code>,{' '}
          <code>stated_income</code>, <code>income_source</code>, <code>credit_score</code>, <code>bank_avg_income</code>,{' '}
          <code>existing_emi</code>, <code>employment_years</code>, <code>employment_source</code>, <code>bounced_cheques</code>,{' '}
          <code>notes</code>. Minimum 20 valid rows.
        </p>

        <div className="two">
          <div className="field">
            <label htmlFor="csv-file">Upload CSV File {fileName && <span className="mono muted">({fileName})</span>}</label>
            <input id="csv-file" type="file" accept=".csv,text/csv" onChange={(e) => void handleFile(e)} />
          </div>
          <div className="form" style={{ alignItems: 'end' }}>
            <div className="field">
              <label htmlFor="ds-holdout">Holdout Split: <b>{Math.round(holdout * 100)}%</b></label>
              <input id="ds-holdout" type="range" min={0} max={0.5} step={0.05} value={holdout} onChange={(e) => setHoldout(Number(e.target.value))} />
            </div>
            <div className="field">
              <label htmlFor="ds-seed">Random Seed</label>
              <input id="ds-seed" type="number" min={0} max={10000000} value={seed} onChange={(e) => setSeed(Number(e.target.value))} />
            </div>
          </div>
        </div>

        <div className="field" style={{ marginTop: 12 }}>
          <label htmlFor="csv-paste">CSV Content Preview / Paste</label>
          <textarea
            id="csv-paste"
            rows={5}
            className="mono"
            placeholder="Paste CSV text here or upload a file above…"
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
          />
        </div>

        <div className="toolbar" style={{ marginTop: 12 }}>
          <label className="check-label">
            <input type="checkbox" checked={resetBefore} onChange={(e) => setResetBefore(e.target.checked)} />
            Reset ledger &amp; model weights before import (recommended for clean benchmark)
          </label>
          <div className="action-row">
            <button type="button" className="btn ghost" disabled={busy !== null} onClick={() => void runBenchmark()}>
              {busy === 'benchmark' ? 'Running 3-Seed Benchmark…' : 'Multi-Seed Benchmark (Isolated)'}
            </button>
            <button type="button" className="btn" disabled={busy !== null} onClick={() => void runImport()}>
              {busy === 'import' ? 'Running Holdout Evaluation…' : 'Import & Evaluate'}
            </button>
          </div>
        </div>

        {importRep && (
          <div style={{ marginTop: 18 }}>
            <div className="stats">
              <div className="stat"><span className="stat-label">Valid Rows</span><b>{importRep.rows_total}</b><span className="stat-sub">{importRep.rows_skipped} skipped</span></div>
              <div className="stat"><span className="stat-label">Trained On</span><b>{importRep.learned_from}</b><span className="stat-sub">Model now v{importRep.param_version}</span></div>
              <div className="stat"><span className="stat-label">Holdout Set</span><b>{importRep.held_out}</b><span className="stat-sub">Never learned from</span></div>
              <div className="stat"><span className="stat-label">Overall Repay Rate</span><b>{pct(importRep.repay_rate, 1)}</b><span className="stat-sub">Seed {importRep.seed ?? seed}</span></div>
            </div>

            {importRep.skipped_examples.length > 0 && (
              <div className="issue" style={{ marginBottom: 12 }}>
                <b>Parse notes / skipped examples:</b> {importRep.skipped_examples.join(' · ')}
              </div>
            )}

            {ev ? (
              <div>
                <h4>Held-Out Evaluation Comparison (n = {ev.n})</h4>
                <p className="muted" style={{ fontSize: 13, marginBottom: 8 }}>
                  Baseline predicts the training set base rate ({ev.train_repay_rate != null ? pct(ev.train_repay_rate, 1) : '–'}) for all holdout rows.{' '}
                  <b>Repayment Prediction</b> (<code>Brier</code>, <code>Pred Acc</code>, <code>AUC</code>, <code>ECE</code>) evaluates raw <code>p(repay)</code>;{' '}
                  <b>Policy-Gated Decisions</b> (<code>Auto Coverage</code>, <code>Outcome Agreement</code>, <code>Referral Rate</code>) separate automated Approve/Reject calls from human referrals and hard-policy overrides (strict rules can reject borrowers who historically repaid on proxy datasets).
                </p>
                <div className="tablewrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Model</th>
                        <th>Brier ↓</th>
                        <th>Log Loss ↓</th>
                        <th>Pred Acc ↑</th>
                        <th>Bal Acc ↑</th>
                        <th>AUC ↑</th>
                        <th>ECE ↓</th>
                        <th>Auto Coverage</th>
                        <th>Outcome Agreement</th>
                        <th>Referral Rate</th>
                      </tr>
                    </thead>
                    <tbody>
                      <EvalRow label="TrustChain Learned" m={ev.learned} />
                      <EvalRow label="Frozen Initial Model" m={ev.frozen} />
                      <EvalRow label="Trivial Training Baseline" m={ev.baseline} />
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <p className="muted">Holdout split was 0%, so no isolated holdout evaluation was run.</p>
            )}
          </div>
        )}

        {multiRep && (
          <div style={{ marginTop: 18 }}>
            <h4>Multi-Seed Isolated Aggregate (Seeds {multiRep.seeds.join(', ')}, Holdout {Math.round(multiRep.holdout * 100)}%)</h4>
            <p className="muted" style={{ fontSize: 13, marginBottom: 8 }}>
              Reported as <code>mean ± std</code> across {multiRep.seeds.length} deterministic shuffles.
            </p>
            <div className="tablewrap">
              <table>
                <thead>
                  <tr>
                    <th>Model</th>
                    <th>Brier ↓</th>
                    <th>Log Loss ↓</th>
                    <th>Pred Acc ↑</th>
                    <th>Bal Acc ↑</th>
                    <th>AUC ↑</th>
                    <th>ECE ↓</th>
                    <th>Auto Coverage</th>
                    <th>Outcome Agreement</th>
                    <th>Referral Rate</th>
                  </tr>
                </thead>
                <tbody>
                  {([
                    ['TrustChain Learned', multiRep.aggregate.learned],
                    ['Frozen Initial Model', multiRep.aggregate.frozen],
                    ['Trivial Baseline', multiRep.aggregate.baseline],
                  ] as const).map(([label, agg]) => {
                    const fmt = (k: string, isPct = false) => {
                      const s = agg[k]
                      if (!s) return '–'
                      return isPct
                        ? `${(s.mean * 100).toFixed(1)}% ± ${(s.std * 100).toFixed(1)}%`
                        : `${s.mean.toFixed(4)} ± ${s.std.toFixed(4)}`
                    }
                    return (
                      <tr key={label}>
                        <td><b>{label}</b></td>
                        <td className="mono">{fmt('brier')}</td>
                        <td className="mono">{fmt('log_loss')}</td>
                        <td className="mono">{fmt('accuracy', true)}</td>
                        <td className="mono">{fmt('balanced_accuracy', true)}</td>
                        <td className="mono">{fmt('auc')}</td>
                        <td className="mono">{fmt('ece')}</td>
                        <td className="mono">{fmt('automated_coverage', true)}</td>
                        <td className="mono">{fmt('observed_outcome_agreement', true)}</td>
                        <td className="mono">{fmt('referral_rate', true)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      <div className="two">
        <section className="card">
          <h3>Synthetic Portfolio Simulation</h3>
          <p className="muted" style={{ marginBottom: 12 }}>
            Generates synthetic loans where bounced cheques carry higher true risk and HR-letter employment claims are noisy.
            Running a simulation resets existing ledger data and records simulated decisions and outcomes.
          </p>
          <div className="form">
            <div className="field">
              <label htmlFor="sim-n">Loans to Simulate: <b>{simN}</b></label>
              <input id="sim-n" type="range" min={50} max={600} step={50} value={simN} onChange={(e) => setSimN(Number(e.target.value))} />
            </div>
            <div className="field">
              <label htmlFor="sim-seed">Simulation Seed</label>
              <input id="sim-seed" type="number" min={0} max={10000000} value={simSeed} onChange={(e) => setSimSeed(Number(e.target.value))} />
            </div>
          </div>
          <div style={{ marginTop: 14 }}>
            <button type="button" className="btn" disabled={busy !== null} onClick={() => void runSim()}>
              {busy === 'sim' ? 'Simulating Portfolio…' : 'Run Synthetic Simulation'}
            </button>
          </div>
          {simRep && (
            <div className="callout neutral" style={{ marginTop: 12 }}>
              Simulated <b>{simRep.n}</b> loans: Frozen 2nd-half Brier <b>{simRep.brier_frozen_last_half.toFixed(4)}</b> vs Adaptive{' '}
              <b>{simRep.brier_adaptive_last_half.toFixed(4)}</b>.
            </div>
          )}
        </section>

        <section className="card danger-zone">
          <h3>System Reset (Admin Danger Zone)</h3>
          <p className="muted" style={{ marginBottom: 14 }}>
            Permanently wipes all decisions, recorded outcomes, audit ledger blocks, learned model weights, and calibration history.
            Registered user accounts and signing keys are preserved.
          </p>
          <button type="button" className="btn danger" disabled={busy !== null} onClick={() => setConfirmReset(true)}>
            Reset Ledger &amp; Model State
          </button>
        </section>
      </div>

      <ConfirmDialog
        open={confirmReset}
        title="Confirm Full System Reset"
        message="This will permanently delete all audit ledger blocks, decision traces, recorded outcomes, and learned model parameters. User accounts are preserved. This action cannot be undone."
        confirmLabel="Yes, Reset System"
        danger
        busy={busy === 'reset'}
        onConfirm={() => void doReset()}
        onCancel={() => setConfirmReset(false)}
      />
    </div>
  )
}
