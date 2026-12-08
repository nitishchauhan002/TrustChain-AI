import { useRef, useState } from 'react'
import type { GraphEdge, GraphNode, Trace } from '../types'
import { nice, pct, signed } from './ui'

const COL: Record<GraphNode['kind'], { x: number; w: number; title: string }> = {
  source: { x: 16, w: 156, title: '1. Evidence Sources' },
  evidence: { x: 242, w: 238, title: '2. Extracted Evidence' },
  decision: { x: 558, w: 168, title: '3. Verdict' },
  policy: { x: 808, w: 174, title: '4. Policy & Gaps' },
  missing: { x: 808, w: 174, title: '4. Policy & Gaps' },
}

const STYLE: Record<GraphNode['kind'], { fill: string; stroke: string }> = {
  source: { fill: '#FFFFFF', stroke: '#64748B' },
  evidence: { fill: '#EEF2FF', stroke: '#4F46E5' },
  decision: { fill: '#0F172A', stroke: '#0F172A' },
  policy: { fill: '#FFFFFF', stroke: '#CBD5E1' },
  missing: { fill: '#FFF7ED', stroke: '#EA580C' },
}

const EDGE_STYLE: Record<GraphEdge['kind'], { color: string; dash?: string }> = {
  derived_from: { color: '#94A3B8' },
  supports: { color: '#059669' },
  contradicts: { color: '#DC2626', dash: '6 4' },
  violates: { color: '#DC2626' },
  satisfies: { color: '#94A3B8' },
  reduces_confidence: { color: '#EA580C', dash: '4 3' },
}

const H = 44
const GAP = 14
const PAD_TOP = 38

export function EvidenceGraph({ graph }: { graph: Trace['graph'] }) {
  const [zoom, setZoom] = useState(1)
  const [showTextual, setShowTextual] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedEdgeIdx, setSelectedEdgeIdx] = useState<number | null>(null)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<{ active: boolean; x: number; y: number; sl: number; st: number }>({
    active: false,
    x: 0,
    y: 0,
    sl: 0,
    st: 0,
  })

  const cols: Record<'source' | 'evidence' | 'decision' | 'right', GraphNode[]> = {
    source: [],
    evidence: [],
    decision: [],
    right: [],
  }
  graph.nodes.forEach((n) => {
    if (n.kind === 'policy' || n.kind === 'missing') cols.right.push(n)
    else cols[n.kind].push(n)
  })
  const rows = Math.max(1, ...Object.values(cols).map((c) => c.length))
  const height = PAD_TOP + rows * (H + GAP) + 18
  const width = 1000

  const pos: Record<string, { x: number; y: number; w: number }> = {}
  ;(Object.entries(cols) as [keyof typeof cols, GraphNode[]][]).forEach(([colKey, list]) => {
    const total = list.length * (H + GAP) - GAP
    const start = PAD_TOP + (height - PAD_TOP - 18 - total) / 2
    list.forEach((n, i) => {
      const c = colKey === 'right' ? COL.policy : COL[colKey]
      pos[n.id] = { x: c.x, y: start + i * (H + GAP), w: c.w }
    })
  })

  const nodeById = Object.fromEntries(graph.nodes.map((n) => [n.id, n]))
  const selectedNode = selectedId ? nodeById[selectedId] ?? null : null
  const selectedEdge = selectedEdgeIdx != null ? graph.edges[selectedEdgeIdx] ?? null : null

  const path = (e: GraphEdge) => {
    const a = pos[e.source]
    const b = pos[e.target]
    if (!a || !b) return null
    const ay = a.y + H / 2
    const by = b.y + H / 2
    if (nodeById[e.source]?.kind === 'evidence' && nodeById[e.target]?.kind === 'evidence') {
      const x = a.x + a.w
      const arc = Math.max(44, Math.abs(by - ay) * 0.42)
      return { d: `M${x},${ay} C${x + arc},${ay} ${x + arc},${by} ${x},${by}`, lx: x + arc * 0.72, ly: (ay + by) / 2 }
    }
    const sk = nodeById[e.source]?.kind
    if (sk === 'policy' || sk === 'missing') {
      const x1 = a.x
      const x2 = b.x + b.w
      return { d: `M${x1},${ay} C${x1 - 38},${ay} ${x2 + 38},${by} ${x2},${by}`, lx: (x1 + x2) / 2, ly: (ay + by) / 2 - 5 }
    }
    const x1 = a.x + a.w
    const x2 = b.x
    return { d: `M${x1},${ay} C${x1 + 42},${ay} ${x2 - 42},${by} ${x2},${by}`, lx: (x1 + x2) / 2, ly: (ay + by) / 2 - 5 }
  }

  const trunc = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

  const colHeaders: { x: number; w: number; title: string }[] = [
    COL.source,
    COL.evidence,
    COL.decision,
    COL.policy,
  ]

  return (
    <div>
      <div className="graph-toolbar">
        <div className="action-row">
          <button type="button" className="btn ghost btn-sm" onClick={() => setZoom((z) => Math.max(0.7, +(z - 0.15).toFixed(2)))}>
            Zoom −
          </button>
          <span className="mono muted" style={{ alignSelf: 'center' }}>{Math.round(zoom * 100)}%</span>
          <button type="button" className="btn ghost btn-sm" onClick={() => setZoom((z) => Math.min(1.6, +(z + 0.15).toFixed(2)))}>
            Zoom +
          </button>
          <button type="button" className="btn ghost btn-sm" onClick={() => { setZoom(1); if (wrapRef.current) wrapRef.current.scrollTo(0, 0) }}>
            Fit / Reset
          </button>
        </div>
        <div className="action-row">
          <span className="muted" style={{ fontSize: 12 }}>Click any node to inspect · Drag to pan</span>
          <button type="button" className="btn ghost btn-sm" onClick={() => setShowTextual((s) => !s)}>
            {showTextual ? 'Hide Textual Breakdown' : 'Accessible Textual Breakdown'}
          </button>
        </div>
      </div>

      <div
        ref={wrapRef}
        className="graphwrap"
        onMouseDown={(ev) => {
          if (!wrapRef.current) return
          dragRef.current = { active: true, x: ev.clientX, y: ev.clientY, sl: wrapRef.current.scrollLeft, st: wrapRef.current.scrollTop }
        }}
        onMouseMove={(ev) => {
          if (!dragRef.current.active || !wrapRef.current) return
          wrapRef.current.scrollLeft = dragRef.current.sl - (ev.clientX - dragRef.current.x)
          wrapRef.current.scrollTop = dragRef.current.st - (ev.clientY - dragRef.current.y)
        }}
        onMouseUp={() => { dragRef.current.active = false }}
        onMouseLeave={() => { dragRef.current.active = false }}
      >
        <svg
          style={{ width: `${Math.round(width * zoom)}px`, minWidth: '100%', height: 'auto', display: 'block' }}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="Interactive evidence graph linking sources, evidence items, missing info, policy rules, conflicts, and final decision"
        >
          <defs>
            <marker id="arrow-sup" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto">
              <path d="M0,1 L9,5 L0,9 z" fill="#059669" />
            </marker>
            <marker id="arrow-con" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto">
              <path d="M0,1 L9,5 L0,9 z" fill="#DC2626" />
            </marker>
            <marker id="arrow-neu" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto">
              <path d="M0,1 L9,5 L0,9 z" fill="#94A3B8" />
            </marker>
            <marker id="arrow-warn" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto">
              <path d="M0,1 L9,5 L0,9 z" fill="#EA580C" />
            </marker>
          </defs>

          {colHeaders.map((c) => (
            <text key={c.title} x={c.x + c.w / 2} y={20} textAnchor="middle" fontSize="11.5" fontWeight="600" fill="#64748B">
              {c.title}
            </text>
          ))}

          {graph.edges.map((e, i) => {
            const p = path(e)
            if (!p) return null
            const s = EDGE_STYLE[e.kind] ?? EDGE_STYLE.derived_from
            const w = e.kind === 'supports' || e.kind === 'contradicts' ? 1.6 + Math.min(2.8, e.weight * 2.2) : 1.4
            const marker =
              e.kind === 'supports'
                ? 'url(#arrow-sup)'
                : e.kind === 'contradicts' || e.kind === 'violates'
                  ? 'url(#arrow-con)'
                  : e.kind === 'reduces_confidence'
                    ? 'url(#arrow-warn)'
                    : 'url(#arrow-neu)'
            const isEdgeSelected = selectedEdgeIdx === i
            const highlighted = selectedEdgeIdx != null
              ? isEdgeSelected
              : selectedId
                ? e.source === selectedId || e.target === selectedId
                : true
            const hasDetails = Boolean(e.meta && Object.keys(e.meta).length > 0) || e.kind === 'contradicts'
            return (
              <g
                key={i}
                opacity={highlighted ? 0.95 : 0.28}
                style={{ cursor: hasDetails ? 'pointer' : 'default' }}
                tabIndex={hasDetails ? 0 : undefined}
                role={hasDetails ? 'button' : undefined}
                aria-label={hasDetails ? `${e.relation ?? nice(e.kind)}: ${e.label || e.source}` : undefined}
                onClick={
                  hasDetails
                    ? () => {
                        setSelectedId(null)
                        setSelectedEdgeIdx((cur) => (cur === i ? null : i))
                      }
                    : undefined
                }
                onKeyDown={
                  hasDetails
                    ? (ev) => {
                        if (ev.key === 'Enter' || ev.key === ' ') {
                          ev.preventDefault()
                          setSelectedId(null)
                          setSelectedEdgeIdx((cur) => (cur === i ? null : i))
                        }
                      }
                    : undefined
                }
              >
                {hasDetails && <path d={p.d} fill="none" stroke="transparent" strokeWidth={14} />}
                <path d={p.d} fill="none" stroke={s.color} strokeWidth={isEdgeSelected ? w + 1.5 : w} strokeDasharray={s.dash} markerEnd={marker} />
                {e.label && (
                  <text x={p.lx} y={p.ly} textAnchor="middle" fontSize="10" fontWeight="600" fill={s.color}>
                    {e.label}
                  </text>
                )}
              </g>
            )
          })}

          {graph.nodes.map((n) => {
            const p = pos[n.id]
            if (!p) return null
            const st = STYLE[n.kind] ?? STYLE.policy
            const violated = n.kind === 'policy' && n.meta.status === 'violated'
            const passed = n.kind === 'policy' && n.meta.status === 'passed'
            const inferred = n.kind === 'evidence' && n.meta.method === 'inferred'
            const isCritMissing = n.kind === 'missing' && n.meta.severity === 'critical'
            const isSelected = selectedId === n.id
            const fill = violated ? '#FEF2F2' : passed ? '#ECFDF5' : inferred ? '#FFFBEB' : isCritMissing ? '#FEF2F2' : st.fill
            const stroke = isSelected
              ? '#4F46E5'
              : violated || isCritMissing
                ? '#DC2626'
                : passed
                  ? '#059669'
                  : inferred
                    ? '#D97706'
                    : st.stroke
            const textColor = n.kind === 'decision' ? '#FFFFFF' : '#0F172A'

            let sub = ''
            if (n.kind === 'source' && typeof n.meta.reliability === 'number') sub = `trust ${(n.meta.reliability * 100).toFixed(0)}%`
            if (n.kind === 'evidence') {
              const ex = n.meta.extraction_method === 'groq_llm'
                ? ' (Groq)'
                : n.meta.fallback_used
                  ? ' (fallback)'
                  : n.meta.method === 'inferred'
                    ? ' (rules)'
                    : ''
              sub = `${String(n.meta.method ?? '')}${ex} · ${String(n.meta.role ?? '').replace('_', ' ')}`
            }
            if (n.kind === 'decision' && typeof n.meta.p_repay === 'number') sub = `p(repay) ${(n.meta.p_repay * 100).toFixed(1)}%`
            if (n.kind === 'policy') sub = `${String(n.meta.type ?? '')} · ${String(n.meta.status ?? '')}`
            if (n.kind === 'missing') sub = `${String(n.meta.severity ?? '')} · −${Number(n.meta.confidence_impact ?? 0).toFixed(2)}`

            return (
              <g
                key={n.id}
                role="button"
                tabIndex={0}
                aria-label={`${n.kind}: ${n.label}`}
                aria-pressed={isSelected}
                style={{ cursor: 'pointer' }}
                onClick={() => {
                  setSelectedEdgeIdx(null)
                  setSelectedId((cur) => (cur === n.id ? null : n.id))
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    setSelectedEdgeIdx(null)
                    setSelectedId((cur) => (cur === n.id ? null : n.id))
                  }
                }}
              >
                <rect
                  x={p.x}
                  y={p.y}
                  width={p.w}
                  height={H}
                  rx="8"
                  fill={fill}
                  stroke={stroke}
                  strokeWidth={isSelected ? 3 : violated ? 2 : 1.5}
                  strokeDasharray={n.kind === 'missing' ? '5 3' : undefined}
                />
                <text x={p.x + p.w / 2} y={p.y + (sub ? 17 : 25)} textAnchor="middle" fontSize="12" fontWeight="600" fill={textColor}>
                  {trunc(n.label, n.kind === 'evidence' ? 28 : 22)}
                </text>
                {sub && (
                  <text x={p.x + p.w / 2} y={p.y + 32} textAnchor="middle" fontSize="10" fill={n.kind === 'decision' ? '#CBD5E1' : '#64748B'}>
                    {trunc(sub, 30)}
                  </text>
                )}
                <title>{`${n.label}${sub ? ` (${sub})` : ''}`}</title>
              </g>
            )
          })}
        </svg>
      </div>

      {selectedEdge && (
        <div className="callout warn-callout" style={{ marginTop: 12 }} role="region" aria-label="Selected graph edge details">
          <div className="card-head-row" style={{ marginBottom: 6 }}>
            <div>
              <span className="badge b-hard">{selectedEdge.kind === 'contradicts' ? 'Conflict Edge' : nice(selectedEdge.kind)}</span>{' '}
              <b>{String(selectedEdge.meta?.conflict_id ?? (selectedEdge.label || `${nodeById[selectedEdge.source]?.label} ↔ ${nodeById[selectedEdge.target]?.label}`))}</b>
            </div>
            <button type="button" className="btn ghost btn-sm" onClick={() => setSelectedEdgeIdx(null)}>Close</button>
          </div>
          <div style={{ fontSize: 13 }}>
            {selectedEdge.meta?.explanation ? (
              <p>{String(selectedEdge.meta.explanation)}</p>
            ) : selectedEdge.meta?.description ? (
              <p>{String(selectedEdge.meta.description)}</p>
            ) : (
              <p>{nodeById[selectedEdge.source]?.label ?? selectedEdge.source} → {nodeById[selectedEdge.target]?.label ?? selectedEdge.target} ({selectedEdge.label || `weight ${selectedEdge.weight.toFixed(2)}`})</p>
            )}
            <div className="kv-grid" style={{ marginTop: 6 }}>
              <div><span className="muted">Severity / Weight</span><div className="mono">{Number(selectedEdge.meta?.severity ?? selectedEdge.weight).toFixed(2)}</div></div>
              {selectedEdge.meta?.confidence_impact != null && (
                <div><span className="muted">Confidence Impact</span><div className="mono">−{(Number(selectedEdge.meta.confidence_impact) * 100).toFixed(1)} pp</div></div>
              )}
              {Boolean(selectedEdge.meta?.actual_values) && (
                <div>
                  <span className="muted">Actual Values</span>
                  <div className="mono" style={{ fontSize: 12 }}>
                    {Object.entries(selectedEdge.meta?.actual_values as Record<string, unknown>)
                      .map(([k, v]) => `${nice(k)}: ${String(v)}`)
                      .join(' · ')}
                  </div>
                </div>
              )}
            </div>
            {Boolean(selectedEdge.meta?.recommended_verification) && (
              <div className="muted" style={{ marginTop: 6 }}>
                <b>Verify:</b> {String(selectedEdge.meta?.recommended_verification)}
              </div>
            )}
          </div>
        </div>
      )}

      {selectedNode && (
        <div className="callout info" style={{ marginTop: 12 }} role="region" aria-label="Selected graph node details">
          <div className="card-head-row" style={{ marginBottom: 6 }}>
            <div>
              <span className="badge b-chain">{nice(selectedNode.kind)}</span>{' '}
              <b>{selectedNode.label}</b>
            </div>
            <button type="button" className="btn ghost btn-sm" onClick={() => setSelectedId(null)}>Close</button>
          </div>
          {selectedNode.kind === 'evidence' && (
            <div className="kv-grid" style={{ marginTop: 6 }}>
              <div><span className="muted">Source</span><div>{nice(String(selectedNode.meta.source ?? '–'))}</div></div>
              <div><span className="muted">Reliability</span><div className="mono">{pct(Number(selectedNode.meta.reliability ?? 0))}</div></div>
              <div><span className="muted">Classification</span><div>{String(selectedNode.meta.method ?? 'observed')} ({String(selectedNode.meta.role ?? '')})</div></div>
              <div><span className="muted">Contribution</span><div className="mono">{signed(Number(selectedNode.meta.contribution ?? 0), 3)}</div></div>
              {selectedNode.meta.normalized_value != null && (
                <div><span className="muted">Normalized → Effective</span><div className="mono">{Number(selectedNode.meta.normalized_value).toFixed(2)} → {Number(selectedNode.meta.effective_value ?? 0.5).toFixed(2)}</div></div>
              )}
              {Array.isArray(selectedNode.meta.associated_conflicts) && selectedNode.meta.associated_conflicts.length > 0 && (
                <div><span className="muted">Conflicts</span><div className="mono">{(selectedNode.meta.associated_conflicts as string[]).join(', ')}</div></div>
              )}
            </div>
          )}
          {selectedNode.kind === 'source' && (
            <div className="muted">Source trust weight: <b className="mono">{pct(Number(selectedNode.meta.reliability ?? 0))}</b></div>
          )}
          {selectedNode.kind === 'policy' && (
            <div className="muted">
              <b>{String(selectedNode.meta.description ?? '')}</b> — {String(selectedNode.meta.explanation ?? '')}
            </div>
          )}
          {selectedNode.kind === 'missing' && (
            <div className="muted">
              Severity: <b>{String(selectedNode.meta.severity ?? '')}</b> · Confidence impact: <b className="mono">−{Number(selectedNode.meta.confidence_impact ?? 0).toFixed(2)}</b> · {String(selectedNode.meta.reason ?? '')}
            </div>
          )}
          {selectedNode.kind === 'decision' && (
            <div className="muted">
              Verdict: <b>{String(selectedNode.meta.decision ?? '')}</b> · Predicted outcome: <b>{String(selectedNode.meta.predicted_outcome ?? '')}</b> (repay {pct(Number(selectedNode.meta.p_repay ?? 0), 1)}, default {pct(Number(selectedNode.meta.default_probability ?? 0), 1)})
            </div>
          )}
        </div>
      )}

      <div className="legend">
        <span><i style={{ background: '#059669' }} />Supports decision / Passed policy</span>
        <span><i style={{ background: '#DC2626' }} />Pushes against / Violated policy</span>
        <span><i style={{ background: '#DC2626', opacity: 0.65 }} />Conflict between evidence (dashed)</span>
        <span><i style={{ background: '#EA580C' }} />Missing info penalty (dashed)</span>
        <span><i style={{ background: '#D97706' }} />Inferred evidence (amber)</span>
        <span><i style={{ background: '#94A3B8' }} />Derived from source</span>
      </div>

      {showTextual && (
        <div className="tablewrap" style={{ marginTop: 14 }}>
          <table>
            <thead>
              <tr><th>From</th><th>Relation</th><th>To</th><th>Weight / Label</th></tr>
            </thead>
            <tbody>
              {graph.edges.map((e, i) => {
                const hasDetails = Boolean(e.meta && Object.keys(e.meta).length > 0) || e.kind === 'contradicts'
                return (
                  <tr
                    key={i}
                    className={hasDetails ? (selectedEdgeIdx === i ? 'row-click row-changed' : 'row-click') : undefined}
                    onClick={
                      hasDetails
                        ? () => {
                            setSelectedId(null)
                            setSelectedEdgeIdx((cur) => (cur === i ? null : i))
                          }
                        : undefined
                    }
                  >
                    <td>{nodeById[e.source]?.label ?? e.source}</td>
                    <td><span className="badge b-unk">{e.relation ?? nice(e.kind)}</span></td>
                    <td>{nodeById[e.target]?.label ?? e.target}</td>
                    <td className="mono">{e.label || e.weight.toFixed(2)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
