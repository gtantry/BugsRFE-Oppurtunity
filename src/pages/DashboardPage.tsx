import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { apiGet, type ManagerGroup, type PeriodCounts, type StatsResponse, type SettingsResponse } from '../api'
import { ManagerSection } from '../components/ManagerSection'

type TeamResponse = {
  groups: ManagerGroup[]
  engineerCount: number
  managerCount: number
}

const currentYear = new Date().getFullYear()
const yearOptions = [currentYear, currentYear - 1, currentYear - 2]

function emptyPeriod(): PeriodCounts {
  return {
    months: Array.from({ length: 12 }, () => 0),
    quarters: [0, 0, 0, 0],
    total: 0,
  }
}

function jobTitleAcronym(title: string): string {
  return title
    .replace(/[^a-zA-Z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase())
    .join('')
}

function teamAsEmptyStats(team: TeamResponse, year: number): StatsResponse {
  return {
    year,
    fetchedAt: '',
    engineerCount: team.engineerCount,
    managerCount: team.managerCount,
    bugs: 0,
    rfes: 0,
    groups: team.groups.map((g) => ({
      ...g,
      bugs: 0,
      rfes: 0,
      total: 0,
      engineers: g.engineers.map((e) => ({
        ...e,
        jobTitleShort: e.jobTitleShort || jobTitleAcronym(e.jobTitle),
        bugs: emptyPeriod(),
        rfes: emptyPeriod(),
        total: 0,
      })),
    })),
  }
}

export function DashboardPage() {
  const [year, setYear] = useState(currentYear)
  const [stats, setStats] = useState<StatsResponse | null>(null)
  const [settings, setSettings] = useState<SettingsResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loadSettings = useCallback(async () => {
    const s = await apiGet<SettingsResponse>('/api/settings')
    setSettings(s)
    return s
  }, [])

  const loadTeamShell = useCallback(async (selectedYear: number) => {
    const team = await apiGet<TeamResponse>('/api/team')
    setStats(teamAsEmptyStats(team, selectedYear))
  }, [])

  const loadStats = useCallback(async (selectedYear: number) => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiGet<StatsResponse>(`/api/stats?year=${selectedYear}`)
      setStats(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void (async () => {
      try {
        const s = await loadSettings()
        await loadTeamShell(year)
        if (s.configured) {
          await loadStats(year)
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    })()
  }, [loadSettings, loadStats, loadTeamShell, year])

  return (
    <div className="page page-wide">
      <div className="toolbar">
        <div className="summary">
          <div className="stat-chip">
            <span className="label">Engineers</span>
            <span className="value">{stats?.engineerCount ?? '—'}</span>
          </div>
          <div className="stat-chip">
            <span className="label">Managers</span>
            <span className="value">{stats?.managerCount ?? '—'}</span>
          </div>
          <div className="stat-chip">
            <span className="label">Bugs ({year})</span>
            <span className="value">{stats?.bugs ?? '—'}</span>
          </div>
          <div className="stat-chip">
            <span className="label">RFE ({year})</span>
            <span className="value">{stats?.rfes ?? '—'}</span>
          </div>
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
          <button
            type="button"
            className="btn"
            onClick={() => void loadStats(year)}
            disabled={loading || !settings?.configured}
          >
            {loading ? 'Loading…' : 'Refresh from Jira'}
          </button>
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}

      {!settings?.configured && (
        <div className="error-banner">
          Atlassian API key is not configured.{' '}
          <Link to="/settings">
            <u>Open Settings</u>
          </Link>{' '}
          to add your Jira credentials.
        </div>
      )}

      {stats?.fetchedAt ? (
        <p className="muted">
          Last fetched: {new Date(stats.fetchedAt).toLocaleString()} · monthly Bugs/RFE by reporter
          email for {stats.year}
        </p>
      ) : (
        <p className="muted">Showing team roster. Configure Settings, then refresh to load Jira counts.</p>
      )}

      {stats && (
        <div className="panel">
          {stats.groups.map((group, index) => (
            <ManagerSection key={group.managerUid} group={group} defaultOpen={index === 0} />
          ))}
        </div>
      )}
    </div>
  )
}
