export interface Series {
  name: string
  color: string
  dashed?: boolean
  points: number[]
}

export function LineChart({
  labels,
  series,
  height = 220,
  yAxisLabel,
  format = (v: number) => v.toFixed(2),
}: {
  labels: (string | number)[]
  series: Series[]
  height?: number
  yAxisLabel?: string
  format?: (v: number) => string
}) {
  const W = 560
  const padL = 52
  const padR = 16
  const padT = 16
  const padB = 30
  const all = series.flatMap((s) => s.points)
  if (!all.length) return <p className="empty">Not enough data points to plot yet.</p>

  const lo = Math.min(...all)
  const hi = Math.max(...all)
  const span = hi - lo || 0.1
  const y0 = lo - span * 0.12
  const y1 = hi + span * 0.12
  const x = (i: number) => padL + (labels.length < 2 ? (W - padL - padR) / 2 : (i / (labels.length - 1)) * (W - padL - padR))
  const y = (v: number) => padT + (1 - (v - y0) / (y1 - y0)) * (height - padT - padB)
  const ticks = [y0 + (y1 - y0) * 0.1, (y0 + y1) / 2, y1 - (y1 - y0) * 0.1]

  // Thin out x labels if many points
  const step = Math.max(1, Math.ceil(labels.length / 8))

  return (
    <div>
      <svg viewBox={`0 0 ${W} ${height}`} width="100%" role="img" aria-label={series.map((s) => s.name).join(' versus ')}>
        {ticks.map((t, idx) => (
          <g key={idx}>
            <line x1={padL} x2={W - padR} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeDasharray="3 3" />
            <text x={padL - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="var(--muted)">{format(t)}</text>
          </g>
        ))}
        {yAxisLabel && (
          <text x={12} y={padT + 10} fontSize="10.5" fill="var(--muted)">{yAxisLabel}</text>
        )}
        {labels.map((l, i) =>
          i % step === 0 || i === labels.length - 1 ? (
            <text key={i} x={x(i)} y={height - 8} textAnchor="middle" fontSize="11" fill="var(--muted)">{l}</text>
          ) : null,
        )}
        {series.map((s) => (
          <g key={s.name}>
            <polyline
              fill="none"
              stroke={s.color}
              strokeWidth="2.4"
              strokeDasharray={s.dashed ? '6 4' : undefined}
              points={s.points.map((v, i) => `${x(i)},${y(v)}`).join(' ')}
            />
            {s.points.map((v, i) => (
              <circle key={i} cx={x(i)} cy={y(v)} r="3" fill={s.color}>
                <title>{`${s.name} (${labels[i]}): ${format(v)}`}</title>
              </circle>
            ))}
          </g>
        ))}
      </svg>
      <div className="legend">
        {series.map((s) => (
          <span key={s.name}><i style={{ background: s.color, opacity: s.dashed ? 0.6 : 1 }} />{s.name}</span>
        ))}
      </div>
    </div>
  )
}
