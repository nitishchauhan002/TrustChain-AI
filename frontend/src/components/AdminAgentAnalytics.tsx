import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api } from '../api'
import type { AgentAnalytics, AgentRuntimeConfig } from '../types'
import { nice } from './ui'

export function AdminAgentAnalytics() {
  const [days, setDays] = useState(30)
  const [data, setData] = useState<AgentAnalytics | null>(null)
  const [cfg, setCfg] = useState<AgentRuntimeConfig | null>(null)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await api.adminAgentAnalytics(days, signal)
      setData(res)
      setCfg(res.runtime_config)
      setErr('')
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setErr((e as Error).message)
    }
  }, [days])

  useEffect(() => {
    const ctrl = new AbortController()
    void load(ctrl.signal)
    return () => ctrl.abort()
  }, [load])

  const saveCfg = async (e: FormEvent) => {
    e.preventDefault()
    if (!cfg) return
    setBusy(true)
    setErr('')
    setMsg('')
    try {
      const updated = await api.adminAgentConfigPut(cfg)
      setCfg(updated)
      setMsg('Agent runtime configuration updated and saved.')
    } catch (e2) {
      setErr((e2 as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const maxTool = Math.max(1, ...Object.values(data?.tool_counts ?? { none: 1 }))

  return (
    <div className="stack">
      <div className="card-head-row">
        <div>
          <h3>TrustBot Agent &amp; Support Telemetry (Admin Only)</h3>
          <p className="muted" style={{ fontSize: 13 }}>Actual measured usage, latencies, tokens, guardrails, and runtime flags (never fabricated).</p>
        </div>
        <select className="search-input" style={{ minWidth: 140 }} value={days} onChange={(e) => setDays(Number(e.target.value))}>
          <option value={7}>Last 7 Days</option>
          <option value={30}>Last 30 Days</option>
          <option value={90}>Last 90 Days</option>
        </select>
      </div>

      {err && <div className="err" role="alert">{err}</div>}
      {msg && <div className="callout info" role="status">{msg}</div>}

      {!data ? (
        <div className="card loading">Loading agent telemetry…</div>
      ) : (
        <>
          <div className="stats">
            <div className="stat"><span>Conversations</span><b>{data.total_conversations}</b><small>{data.total_messages} messages</small></div>
            <div className="stat"><span>Agent Requests</span><b>{data.total_requests}</b><small>{data.active_users} active user(s)</small></div>
            <div className="stat"><span>Latency (Avg / p95)</span><b>{data.avg_latency_ms} ms</b><small>p50 {data.p50_latency_ms} ms · p95 {data.p95_latency_ms} ms</small></div>
            <div className="stat"><span>Groq Token Usage</span><b>{data.token_usage.total_tokens.toLocaleString()}</b><small>In {data.token_usage.prompt_tokens} · Out {data.token_usage.completion_tokens}</small></div>
            <div className="stat"><span>Guardrails &amp; Fallback</span><b>{data.blocked_actions} blocked</b><small>{data.fallback_responses} fallback · {data.rate_limit_events} rate-limit</small></div>
            <div className="stat"><span>Voice &amp; Feedback</span><b>{data.voice_interactions} voice</b><small>👍 {data.feedback_counts.up} · 👎 {data.feedback_counts.down}</small></div>
          </div>

          <div className="two">
            <section className="card">
              <h3>Tool Execution Breakdown</h3>
              {Object.keys(data.tool_counts).length === 0 ? (
                <p className="empty" style={{ marginTop: 10 }}>No recorded tool executions in this date window yet.</p>
              ) : (
                <div style={{ marginTop: 10 }}>
                  {Object.entries(data.tool_counts).sort((a, b) => b[1] - a[1]).map(([tool, cnt]) => (
                    <div className="blame" key={tool}>
                      <span>{nice(tool)}</span>
                      <span className="bar"><i style={{ width: `${(cnt / maxTool) * 100}%` }} /></span>
                      <span className="mono">{cnt}</span>
                    </div>
                  ))}
                </div>
              )}

              <h4 style={{ marginTop: 16 }}>Support Tickets Overview</h4>
              {Object.keys(data.support_tickets).length === 0 ? (
                <p className="empty" style={{ marginTop: 6 }}>No support tickets created yet.</p>
              ) : (
                <div className="kv-grid" style={{ marginTop: 8 }}>
                  {Object.entries(data.support_tickets).map(([st, cnt]) => (
                    <div key={st} className="mpill">
                      <span>{nice(st)}</span>
                      <b>{cnt}</b>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {cfg && (
              <section className="card">
                <h3>Runtime Feature Flags &amp; Limits</h3>
                <form className="stack" style={{ marginTop: 10 }} onSubmit={(e) => void saveCfg(e)}>
                  <label className="check-label"><input type="checkbox" checked={cfg.agent_enabled} onChange={(e) => setCfg({ ...cfg, agent_enabled: e.target.checked })} />Enable TrustBot AI Assistant</label>
                  <label className="check-label"><input type="checkbox" checked={cfg.agent_streaming} onChange={(e) => setCfg({ ...cfg, agent_streaming: e.target.checked })} />Enable SSE Response Streaming</label>
                  <label className="check-label"><input type="checkbox" checked={cfg.voice_enabled} onChange={(e) => setCfg({ ...cfg, voice_enabled: e.target.checked })} />Enable Browser Voice Controls</label>
                  <label className="check-label"><input type="checkbox" checked={cfg.documents_enabled} onChange={(e) => setCfg({ ...cfg, documents_enabled: e.target.checked })} />Enable Document Intelligence Uploads</label>
                  <label className="check-label"><input type="checkbox" checked={cfg.reports_enabled} onChange={(e) => setCfg({ ...cfg, reports_enabled: e.target.checked })} />Enable PDF Decision Reports</label>
                  <div className="form">
                    <div className="field">
                      <label>Max History Turns</label>
                      <input type="number" min={2} max={40} value={cfg.max_history} onChange={(e) => setCfg({ ...cfg, max_history: Number(e.target.value) })} />
                    </div>
                    <div className="field">
                      <label>Rate Limit (req / min)</label>
                      <input type="number" min={5} max={300} value={cfg.rate_limit_per_min} onChange={(e) => setCfg({ ...cfg, rate_limit_per_min: Number(e.target.value) })} />
                    </div>
                  </div>
                  <button type="submit" className="btn btn-sm" disabled={busy}>{busy ? 'Saving…' : 'Save Runtime Configuration'}</button>
                </form>
              </section>
            )}
          </div>
        </>
      )}
    </div>
  )
}
