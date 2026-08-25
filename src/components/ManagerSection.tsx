import { useState } from 'react'
import type { ReactNode } from 'react'
import type { ManagerGroup, PeriodCounts } from '../api'

type Props = {
  group: ManagerGroup
  defaultOpen?: boolean
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const

function emptyPeriod(): PeriodCounts {
  return {
    months: Array.from({ length: 12 }, () => 0),
    quarters: [0, 0, 0, 0],
    total: 0,
  }
}

function asPeriod(value: PeriodCounts | number | undefined): PeriodCounts {
  if (!value || typeof value === 'number') return emptyPeriod()
  return value
}

function PeriodCells({ period }: { period: PeriodCounts }) {
  const cells: ReactNode[] = []
  for (let q = 0; q < 4; q++) {
    for (let m = 0; m < 3; m++) {
      const idx = q * 3 + m
      cells.push(
        <td key={`m-${idx}`} className="num">
          {period.months[idx] ?? 0}
        </td>,
      )
    }
    cells.push(
      <td key={`q-${q}`} className="num quarter-cell">
        {period.quarters[q] ?? 0}
      </td>,
    )
  }
  cells.push(
    <td key="total" className="num total-cell">
      {period.total}
    </td>,
  )
  return cells
}

function PeriodHeaders({ prefix }: { prefix: string }) {
  const cells: ReactNode[] = []
  for (let q = 0; q < 4; q++) {
    for (let m = 0; m < 3; m++) {
      const idx = q * 3 + m
      cells.push(
        <th key={`${prefix}-m-${idx}`} className="num">
          {MONTHS[idx]}
        </th>,
      )
    }
    cells.push(
      <th key={`${prefix}-q-${q}`} className="num quarter-head">
        Q{q + 1}
      </th>,
    )
  }
  cells.push(
    <th key={`${prefix}-total`} className="num total-head">
      Total
    </th>,
  )
  return cells
}

export function ManagerSection({ group, defaultOpen = false }: Props) {
  const [open, setOpen] = useState(defaultOpen)

  return (
    <section className="manager-group">
      <button
        type="button"
        className="manager-header"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span className={`chevron ${open ? 'open' : ''}`} aria-hidden>
          ▸
        </span>
        <span>
          <strong>{group.managerName}</strong>
          <span className="meta"> · {group.engineers.length} engineers</span>
        </span>
        <span className="count-pill">Bugs {group.bugs ?? 0}</span>
        <span className="count-pill">RFE {group.rfes ?? 0}</span>
        <span className="count-pill">Total {group.total ?? 0}</span>
      </button>

      {open && (
        <div className="table-scroll">
          <table className="table wide-table">
            <thead>
              <tr>
                <th rowSpan={2} className="sticky-col">
                  Engineer
                </th>
                <th rowSpan={2}>UID</th>
                <th rowSpan={2} title="Job title acronym">
                  Title
                </th>
                <th colSpan={17} className="group-head">
                  Bugs
                </th>
                <th colSpan={17} className="group-head">
                  RFE
                </th>
              </tr>
              <tr>
                <PeriodHeaders prefix="bug" />
                <PeriodHeaders prefix="rfe" />
              </tr>
            </thead>
            <tbody>
              {group.engineers.map((eng) => {
                const bugs = asPeriod(eng.bugs)
                const rfes = asPeriod(eng.rfes)
                return (
                  <tr key={eng.uid}>
                    <td className="sticky-col">
                      {eng.name}
                      {eng.error ? <div className="row-error">{eng.error}</div> : null}
                    </td>
                    <td>{eng.uid}</td>
                    <td title={eng.jobTitle}>{eng.jobTitleShort || eng.jobTitle}</td>
                    <PeriodCells period={bugs} />
                    <PeriodCells period={rfes} />
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
