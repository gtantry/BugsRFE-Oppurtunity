type Slice = {
  label: string
  value: number
  color: string
}

const COLORS = ['#356854', '#4a8a6c', '#6aa584', '#8bbf9c', '#a8d4b8', '#2d4f40', '#5c7f70', '#7a9e8d']

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) }
}

function arcPath(cx: number, cy: number, r: number, startAngle: number, endAngle: number) {
  const start = polarToCartesian(cx, cy, r, endAngle)
  const end = polarToCartesian(cx, cy, r, startAngle)
  const largeArc = endAngle - startAngle <= 180 ? 0 : 1
  return `M ${cx} ${cy} L ${start.x} ${start.y} A ${r} ${r} 0 ${largeArc} 0 ${end.x} ${end.y} Z`
}

type Props = {
  slices: Array<{ label: string; value: number }>
  title?: string
}

export function PieChart({ slices, title }: Props) {
  const total = slices.reduce((sum, s) => sum + s.value, 0)
  const colored: Slice[] = slices.map((s, i) => ({
    ...s,
    color: COLORS[i % COLORS.length],
  }))

  let angle = 0
  const paths =
    total === 0
      ? []
      : colored.map((slice) => {
          const sweep = (slice.value / total) * 360
          const start = angle
          const end = angle + sweep
          angle = end
          // Full circle special-case
          if (slice.value === total) {
            return {
              ...slice,
              d: `M 100 100 m -80 0 a 80 80 0 1 0 160 0 a 80 80 0 1 0 -160 0`,
            }
          }
          return { ...slice, d: arcPath(100, 100, 80, start, end) }
        })

  return (
    <div className="pie-wrap">
      {title ? <h4 className="chart-title">{title}</h4> : null}
      <div className="pie-body">
        <svg viewBox="0 0 200 200" className="pie-svg" aria-label={title || 'Pie chart'}>
          {total === 0 ? (
            <circle cx="100" cy="100" r="80" fill="#e8eef0" />
          ) : (
            paths.map((p) => <path key={p.label} d={p.d} fill={p.color} stroke="#fff" strokeWidth="1" />)
          )}
        </svg>
        <ul className="pie-legend">
          {colored.map((s) => (
            <li key={s.label}>
              <span className="swatch" style={{ background: s.color }} />
              <span className="legend-label">{s.label}</span>
              <span className="legend-value">
                {s.value} ({total === 0 ? 0 : Math.round((s.value / total) * 1000) / 10}%)
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
