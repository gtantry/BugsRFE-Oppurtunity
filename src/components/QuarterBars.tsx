type Props = {
  title: string
  months: Array<{ month: string; bugs: number; rfes: number }>
}

export function QuarterBars({ title, months }: Props) {
  const max = Math.max(1, ...months.flatMap((m) => [m.bugs, m.rfes]))

  return (
    <div className="bars-wrap">
      <h4 className="chart-title">{title}</h4>
      <div className="bars-grid">
        {months.map((m) => (
          <div key={m.month} className="bar-month">
            <div className="bar-pair">
              <div
                className="bar bar-bugs"
                style={{ height: `${(m.bugs / max) * 100}%` }}
                title={`Bugs ${m.bugs}`}
              />
              <div
                className="bar bar-rfes"
                style={{ height: `${(m.rfes / max) * 100}%` }}
                title={`RFE ${m.rfes}`}
              />
            </div>
            <div className="bar-label">{m.month}</div>
            <div className="bar-counts">
              {m.bugs}/{m.rfes}
            </div>
          </div>
        ))}
      </div>
      <div className="bars-legend">
        <span>
          <i className="swatch bugs" /> Bugs
        </span>
        <span>
          <i className="swatch rfes" /> RFE
        </span>
      </div>
    </div>
  )
}
