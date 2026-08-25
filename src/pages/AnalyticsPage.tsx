import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { apiGet, type AnalyticsResponse, type LinkedIssue, type SettingsResponse } from '../api'
import { PieChart } from '../components/PieChart'
import { QuarterBars } from '../components/QuarterBars'

const currentYear = new Date().getFullYear()
const yearOptions = [currentYear, currentYear - 1, currentYear - 2]
const currentQuarter = Math.floor(new Date().getMonth() / 3) + 1

function IssueTable({ rows, showAssignee }: { rows: LinkedIssue[]; showAssignee?: boolean }) {
  if (rows.length === 0) {
    return <p className="muted section-empty">No matching issues.</p>
  }

  return (
    <div className="table-scroll">
      <table className="table">
        <thead>
          <tr>
            <th>Key</th>
            <th>Type</th>
            <th>Summary</th>
            <th>Reporter</th>
            {showAssignee ? <th>Assignee</th> : null}
            <th>Status</th>
            <th className="num">Age (days)</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <td>
                <a className="jira-link" href={row.url} target="_blank" rel="noreferrer">
                  {row.key}
                </a>
              </td>
              <td>{row.issueType}</td>
              <td className="summary-cell" title={row.summary}>
                {row.summary}
              </td>
              <td>{row.reporterName || row.reporterEmail}</td>
              {showAssignee ? <td>{row.assigneeName || 'Unassigned'}</td> : null}
              <td>{row.status}</td>
              <td className="num">{row.ageDays}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function AnalyticsPage() {
  const [year, setYear] = useState(currentYear)
  const [quarter, setQuarter] = useState(currentQuarter)
  const [data, setData] = useState<AnalyticsResponse | null>(null)
  const [settings, setSettings] = useState<SettingsResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (selectedYear: number, selectedQuarter: number) => {
    setLoading(true)
    setError(null)
    try {
      const result = await apiGet<AnalyticsResponse>(
        `/api/analytics?year=${selectedYear}&quarter=${selectedQuarter}`,
      )
      setData(result)
    } catch (err) {
      setData(null)
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void (async () => {
      try {
        const s = await apiGet<SettingsResponse>('/api/settings')
        setSettings(s)
        if (s.configured) {
          await load(year, quarter)
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    })()
  }, [load, year, quarter])

  const pieSlices = useMemo(
    () =>
      (data?.managerContributions || [])
        .filter((m) => m.total > 0)
        .map((m) => ({ label: m.managerName, value: m.total })),
    [data],
  )

  const statusMax = Math.max(1, ...(data?.openStatusBreakdown.map((s) => s.count) || [1]))

  return (
    <div className="page page-wide">
      <div className="toolbar">
        <div>
          <h2 className="page-title">Statistics &amp; Analysis</h2>
          <p className="muted" style={{ margin: '0.25rem 0 0' }}>
            Quarter-focused insights for Bugs and RFEs reported by non-manager associates.
          </p>
        </div>
        <div className="toolbar-actions">
          <label className="year-picker">
            Year
            <select
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
              disabled={loading || !settings?.configured}
            >
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
          <label className="year-picker">
            Quarter
            <select
              value={quarter}
              onChange={(e) => setQuarter(Number(e.target.value))}
              disabled={loading || !settings?.configured}
            >
              {[1, 2, 3, 4].map((q) => (
                <option key={q} value={q}>
                  Q{q}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn"
            onClick={() => void load(year, quarter)}
            disabled={loading || !settings?.configured}
          >
            {loading ? 'Loading…' : 'Refresh'}
          </button>
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}

      {!settings?.configured && (
        <div className="error-banner">
          Atlassian API key is not configured.{' '}
          <Link to="/settings">
            <u>Open Settings</u>
          </Link>
          .
        </div>
      )}

      {data?.fetchedAt && (
        <p className="muted">
          Last fetched: {new Date(data.fetchedAt).toLocaleString()} · Q{data.quarter} {data.year}
        </p>
      )}

      {data && (
        <>
          <div className="summary analytics-summary">
            <div className="stat-chip">
              <span className="label">Bugs created</span>
              <span className="value">{data.summary.bugsCreated}</span>
            </div>
            <div className="stat-chip">
              <span className="label">RFE created</span>
              <span className="value">{data.summary.rfesCreated}</span>
            </div>
            <div className="stat-chip">
              <span className="label">Aged open (&gt;6 mo)</span>
              <span className="value">{data.summary.agedOpenCount}</span>
            </div>
            <div className="stat-chip">
              <span className="label">Unassigned open</span>
              <span className="value">{data.summary.unassignedOpenCount}</span>
            </div>
            <div className="stat-chip">
              <span className="label">Avg open age (days)</span>
              <span className="value">{data.summary.avgOpenAgeDays}</span>
            </div>
            <div className="stat-chip">
              <span className="label">Still open from Q{data.quarter}</span>
              <span className="value">{data.summary.stillOpenFromQuarter}</span>
            </div>
          </div>

          <div className="analytics-grid">
            <section className="panel analytics-card">
              <div className="card-header">Top 10 Bug creators · Q{data.quarter}</div>
              <table className="table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Engineer</th>
                    <th>Manager</th>
                    <th className="num">Bugs</th>
                  </tr>
                </thead>
                <tbody>
                  {data.topCreatorsBugs.map((row) => (
                    <tr key={row.email}>
                      <td>{row.rank}</td>
                      <td>{row.name}</td>
                      <td>{row.managerName}</td>
                      <td className="num">{row.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {data.topCreatorsBugs.length === 0 && (
                <p className="muted section-empty">No Bug creations in this quarter.</p>
              )}
            </section>

            <section className="panel analytics-card">
              <div className="card-header">Top 10 RFE creators · Q{data.quarter}</div>
              <table className="table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Engineer</th>
                    <th>Manager</th>
                    <th className="num">RFE</th>
                  </tr>
                </thead>
                <tbody>
                  {data.topCreatorsRfes.map((row) => (
                    <tr key={row.email}>
                      <td>{row.rank}</td>
                      <td>{row.name}</td>
                      <td>{row.managerName}</td>
                      <td className="num">{row.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {data.topCreatorsRfes.length === 0 && (
                <p className="muted section-empty">No RFE creations in this quarter.</p>
              )}
            </section>
          </div>

          <div className="analytics-grid">
            <section className="panel analytics-card">
              <PieChart
                title={`Manager contributions · Q${data.quarter} ${data.year}`}
                slices={pieSlices}
              />
              <p className="muted chart-note">Share of Bugs + RFEs created by each manager&apos;s team.</p>
            </section>

            <section className="panel analytics-card">
              <QuarterBars
                title={`Monthly mix inside Q${data.quarter}`}
                months={data.quarterMonthly}
              />
            </section>
          </div>

          <section className="panel analytics-card">
            <div className="card-header">Open backlog by status</div>
            <div className="status-bars">
              {data.openStatusBreakdown.map((row) => (
                <div key={row.status} className="status-row">
                  <span className="status-name">{row.status}</span>
                  <div className="status-track">
                    <div
                      className="status-fill"
                      style={{ width: `${(row.count / statusMax) * 100}%` }}
                    />
                  </div>
                  <span className="status-count">{row.count}</span>
                </div>
              ))}
              {data.openStatusBreakdown.length === 0 && (
                <p className="muted section-empty">No open Bugs/RFEs found.</p>
              )}
            </div>
          </section>

          <section className="panel analytics-card">
            <div className="card-header">Top 10 outstanding Bugs/RFE aged &gt; 6 months</div>
            <IssueTable rows={data.agedIssues} />
          </section>

          <section className="panel analytics-card">
            <div className="card-header">Top 10 Bugs/RFE without assignee</div>
            <IssueTable rows={data.unassignedIssues} showAssignee />
          </section>
        </>
      )}
    </div>
  )
}
