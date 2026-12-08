import { Fragment, useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import type { LedgerRow, Verify } from '../types'
import { short, SourceKindBadge } from './ui'

export function Ledger({
  onOpen,
  version,
  onVerified,
}: {
  onOpen: (id: string) => void
  version: number
  onVerified?: (v: Verify) => void
}) {
  const [rows, setRows] = useState<LedgerRow[] | null>(null)
  const [ver, setVer] = useState<Verify | null>(null)
  const [filterType, setFilterType] = useState<'ALL' | 'DECISION' | 'OUTCOME'>('ALL')
  const [search, setSearch] = useState('')
  const [expandedSeq, setExpandedSeq] = useState<number | null>(null)
  const [copiedHash, setCopiedHash] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const load = useCallback(async (signal?: AbortSignal) => {
    setBusy(true)
    try {
      const [r, v] = await Promise.all([api.ledger(250, 0, signal), api.verify(signal)])
      setRows(r)
      setVer(v)
      onVerified?.(v)
      setErr('')
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setErr((e as Error).message)
    } finally {
      setBusy(false)
    }
  }, [onVerified])

  useEffect(() => {
    const ctrl = new AbortController()
    void load(ctrl.signal)
    return () => ctrl.abort()
  }, [load, version])

  const copyHash = async (h: string) => {
    try {
      await navigator.clipboard.writeText(h)
      setCopiedHash(h)
      setTimeout(() => setCopiedHash((cur) => (cur === h ? null : cur)), 1800)
    } catch {
      /* ignore clipboard failures */
    }
  }

  const exportCheckpoint = async () => {
    try {
      const ck = await api.auditCheckpoint()
      const url = URL.createObjectURL(new Blob([JSON.stringify(ck, null, 2)], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url
      link.download = `trustchain-checkpoint-seq-${ck.length}.json`
      link.click()
      URL.revokeObjectURL(url)
    } catch (e) {
      setErr((e as Error).message)
    }
  }

  const filtered = (rows ?? []).filter((r) => {
    if (filterType !== 'ALL' && r.type !== filterType) return false
    if (search.trim()) {
      const q = search.trim().toLowerCase()
      return (
        r.decision_id.toLowerCase().includes(q) ||
        (r.actor ?? '').toLowerCase().includes(q) ||
        r.hash.toLowerCase().includes(q) ||
        r.summary.toLowerCase().includes(q)
      )
    }
    return true
  })

  const decBlocks = (rows ?? []).filter((r) => r.type === 'DECISION').length
  const outBlocks = (rows ?? []).filter((r) => r.type === 'OUTCOME').length

  return (
    <div className="stack">
      <div className="pagehead-row">
        <div className="pagehead">
          <h1>Tamper-Evident Audit Ledger</h1>
          <p>
            Append-only SHA-256 hash-chained log of every decision and outcome. Any modification to a historical record breaks subsequent
            hashes. (Note: a full DB attacker could rewrite the entire chain without an external trusted anchor.)
          </p>
        </div>
        <button type="button" className="btn" disabled={busy} onClick={() => void load()}>
          {busy ? 'Verifying…' : 'Verify Integrity'}
        </button>
      </div>

      {ver && (
        <div className={`card ${ver.valid ? 'integrity-ok' : 'integrity-bad'}`}>
          <div className="stats" style={{ marginBottom: 0 }}>
            <div className="stat">
              <span className="stat-label">Chain Status</span>
              <b className={ver.valid ? 'pos' : 'neg'}>{ver.valid ? 'Intact' : `Tampering at #${ver.broken_at}`}</b>
              <span className="stat-sub">{ver.valid ? 'All hashes verified from genesis' : 'Hash mismatch detected'}</span>
            </div>
            <div className="stat">
              <span className="stat-label">Total Blocks</span>
              <b>{ver.length}</b>
              <span className="stat-sub">Loaded latest {rows?.length ?? 0}</span>
            </div>
            <div className="stat">
              <span className="stat-label">Decision Blocks</span>
              <b>{decBlocks}</b>
              <span className="stat-sub">Immutable decision snapshots</span>
            </div>
            <div className="stat">
              <span className="stat-label">Outcome Blocks</span>
              <b>{outBlocks}</b>
              <span className="stat-sub">Recorded outcome feedbacks</span>
            </div>
          </div>
          <div className="head-hash-row">
            <span className="muted">Latest Head Hash:</span>
            <code className="mono">{short(ver.head)}</code>
            <button type="button" className="btn ghost btn-sm" onClick={() => void copyHash(ver.head)}>
              {copiedHash === ver.head ? 'Copied ✓' : 'Copy Full Hash'}
            </button>
            <button type="button" className="btn ghost btn-sm" onClick={() => void exportCheckpoint()}>
              Export Checkpoint JSON
            </button>
          </div>
        </div>
      )}

      {err && <div className="err" role="alert">{err}</div>}

      <section className="card">
        <div className="toolbar">
          <div className="presets" style={{ marginBottom: 0 }}>
            {(['ALL', 'DECISION', 'OUTCOME'] as const).map((t) => (
              <button
                key={t}
                type="button"
                className={`chip ${filterType === t ? 'active' : ''}`}
                onClick={() => setFilterType(t)}
              >
                {t === 'ALL' ? 'All Blocks' : t === 'DECISION' ? 'Decisions' : 'Outcomes'}
              </button>
            ))}
          </div>
          <input
            type="search"
            className="search-input"
            placeholder="Filter by Decision ID, actor, or hash…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Filter audit blocks"
          />
        </div>

        {!rows ? (
          <p className="loading">Loading audit ledger…</p>
        ) : filtered.length === 0 ? (
          <p className="empty" style={{ marginTop: 12 }}>
            {rows.length === 0 ? 'No blocks recorded yet. Create a decision or run an admin dataset evaluation.' : 'No matching audit blocks.'}
          </p>
        ) : (
          <div className="tablewrap" style={{ marginTop: 12 }}>
            <table>
              <thead>
                <tr>
                  <th>Block</th>
                  <th>Type</th>
                  <th>Decision ID</th>
                  <th>Actor &amp; Source</th>
                  <th>Summary</th>
                  <th>Hashes</th>
                  <th>Timestamp</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => {
                  const isBroken = ver && !ver.valid && ver.broken_at === r.seq
                  const expanded = expandedSeq === r.seq
                  return (
                    <Fragment key={r.seq}>
                      <tr className={isBroken ? 'row-broken' : ''}>
                        <td className="mono"><b>#{r.seq}</b></td>
                        <td>
                          <span className={`badge ${r.type === 'DECISION' ? 'b-chain' : 'b-inf'}`}>{r.type}</span>
                        </td>
                        <td className="mono">
                          <button type="button" className="link-btn mono" onClick={() => onOpen(r.decision_id)}>
                            {r.decision_id}
                          </button>
                        </td>
                        <td>
                          <div>{r.actor ?? 'system'}</div>
                          <SourceKindBadge kind={r.source_kind} />
                        </td>
                        <td>{r.summary}</td>
                        <td className="mono" style={{ fontSize: 11.5 }}>
                          <div>
                            <span className="muted">H:</span> {short(r.hash)}{' '}
                            <button type="button" className="link-btn" onClick={() => void copyHash(r.hash)}>
                              {copiedHash === r.hash ? '✓' : 'copy'}
                            </button>
                          </div>
                          <div className="muted"><span className="muted">P:</span> {short(r.prev_hash)}</div>
                        </td>
                        <td className="muted" style={{ fontSize: 12.5 }}>{new Date(r.created_at).toLocaleString()}</td>
                        <td>
                          <div className="action-row">
                            <button type="button" className="btn ghost btn-sm" onClick={() => setExpandedSeq(expanded ? null : r.seq)}>
                              {expanded ? 'Hide' : 'Payload'}
                            </button>
                            <button type="button" className="btn ghost btn-sm" onClick={() => onOpen(r.decision_id)}>
                              Trace
                            </button>
                          </div>
                        </td>
                      </tr>
                      {expanded && (
                        <tr key={`${r.seq}-exp`} className="payload-row">
                          <td colSpan={8}>
                            <div className="payload-box">
                              <div><b>Full Hash:</b> <code className="mono">{r.hash}</code></div>
                              <div><b>Prev Hash:</b> <code className="mono">{r.prev_hash}</code></div>
                              <pre className="json" style={{ marginTop: 8, maxHeight: 220 }}>{JSON.stringify(r.details ?? {}, null, 2)}</pre>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
