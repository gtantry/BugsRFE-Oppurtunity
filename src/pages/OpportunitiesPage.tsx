import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { apiGet, type Opportunity, type OpportunitiesResponse, type SettingsResponse } from '../api'
import { MultiSelectFilter } from '../components/MultiSelectFilter'

type SortKey =
  | 'key'
  | 'category'
  | 'issueType'
  | 'product'
  | 'component'
  | 'backport'
  | 'openPr'
  | 'priority'
  | 'status'
  | 'ageDays'
  | 'confidence'

type SortDir = 'asc' | 'desc'

const AGE_BUCKETS = ['0-30d', '31-90d', '91-180d', '181-365d', '365d+'] as const

function ageBucket(days: number): (typeof AGE_BUCKETS)[number] {
  if (days <= 30) return '0-30d'
  if (days <= 90) return '31-90d'
  if (days <= 180) return '91-180d'
  if (days <= 365) return '181-365d'
  return '365d+'
}

function openPrLabel(row: Opportunity): 'Yes' | 'Prior' | 'No' {
  if (row.hasOpenPr) return 'Yes'
  if (row.prCount > 0) return 'Prior'
  return 'No'
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b))
}

function matchesSelection(selected: string[], value: string): boolean {
  // Empty selection means "match nothing" intentionally; "All" is represented by selecting all options.
  if (selected.length === 0) return false
  return selected.includes(value)
}

function SortHeader({
  label,
  column,
  sortKey,
  sortDir,
  onSort,
  className,
}: {
  label: string
  column: SortKey
  sortKey: SortKey
  sortDir: SortDir
  onSort: (key: SortKey) => void
  className?: string
}) {
  const active = sortKey === column
  return (
    <th className={className}>
      <button type="button" className={`sort-btn ${active ? 'active' : ''}`} onClick={() => onSort(column)}>
        {label}
        <span className="sort-indicator" aria-hidden>
          {active ? (sortDir === 'asc' ? ' ▲' : ' ▼') : ' ↕'}
        </span>
      </button>
    </th>
  )
}

export function OpportunitiesPage() {
  const [minConfidence, setMinConfidence] = useState(40)
  const [data, setData] = useState<OpportunitiesResponse | null>(null)
  const [settings, setSettings] = useState<SettingsResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [categories, setCategories] = useState<string[]>(['Documentation', 'Other'])
  const [types, setTypes] = useState<string[]>([])
  const [products, setProducts] = useState<string[]>([])
  const [components, setComponents] = useState<string[]>([])
  const [backports, setBackports] = useState<string[]>(['Required', 'No'])
  const [openPrs, setOpenPrs] = useState<string[]>(['No', 'Prior'])
  const [priorities, setPriorities] = useState<string[]>([])
  const [statuses, setStatuses] = useState<string[]>([])
  const [ages, setAges] = useState<string[]>([...AGE_BUCKETS])

  const [sortKey, setSortKey] = useState<SortKey>('confidence')
  const [sortDir, setSortDir] = useState<SortDir>('desc')
  const [initializedFor, setInitializedFor] = useState<string | null>(null)

  const load = useCallback(async (threshold: number) => {
    setLoading(true)
    setError(null)
    try {
      // Always include open PRs so client-side Open PR multi-select can work.
      const result = await apiGet<OpportunitiesResponse>(
        `/api/opportunities?minConfidence=${threshold}&includeOpenPr=1`,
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
        if (s.configured) await load(40)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    })()
  }, [load])

  const filterOptions = useMemo(() => {
    const list = data?.opportunities || []
    return {
      categories: uniqueSorted(list.map((o) => o.category)),
      types: uniqueSorted(list.map((o) => o.issueType)),
      products: uniqueSorted(list.map((o) => o.product)),
      components: uniqueSorted(list.flatMap((o) => (o.components.length ? o.components : ['—']))),
      backports: ['Required', 'No'],
      openPrs: ['Yes', 'Prior', 'No'],
      priorities: uniqueSorted(list.map((o) => o.priority || 'Unset')),
      statuses: uniqueSorted(list.map((o) => o.status)),
      ages: [...AGE_BUCKETS],
    }
  }, [data])

  // Seed filters once per scan; keep user choices across minor option changes when possible.
  useEffect(() => {
    if (!data?.fetchedAt) return
    if (initializedFor === data.fetchedAt) return

    setCategories([...filterOptions.categories])
    setTypes([...filterOptions.types])
    setProducts([...filterOptions.products])
    setComponents([...filterOptions.components])
    setBackports([...filterOptions.backports])
    setOpenPrs(['No', 'Prior'])
    setPriorities([...filterOptions.priorities])
    setStatuses([...filterOptions.statuses])
    setAges([...filterOptions.ages])
    setInitializedFor(data.fetchedAt)
  }, [data, filterOptions, initializedFor])

  const rows = useMemo(() => {
    let list = [...(data?.opportunities || [])]

    list = list.filter((o) => matchesSelection(categories, o.category))
    list = list.filter((o) => matchesSelection(types, o.issueType))
    list = list.filter((o) => matchesSelection(products, o.product))
    list = list.filter((o) => {
      const comps = o.components.length ? o.components : ['—']
      return comps.some((c) => matchesSelection(components, c))
    })
    list = list.filter((o) =>
      matchesSelection(backports, o.requiresBackport ? 'Required' : 'No'),
    )
    list = list.filter((o) => matchesSelection(openPrs, openPrLabel(o)))
    list = list.filter((o) => matchesSelection(priorities, o.priority || 'Unset'))
    list = list.filter((o) => matchesSelection(statuses, o.status))
    list = list.filter((o) => matchesSelection(ages, ageBucket(o.ageDays)))

    const dir = sortDir === 'asc' ? 1 : -1
    list.sort((a, b) => {
      const componentA = a.components[0] || '—'
      const componentB = b.components[0] || '—'
      let cmp = 0
      switch (sortKey) {
        case 'key':
          cmp = a.key.localeCompare(b.key)
          break
        case 'category':
          cmp = a.category.localeCompare(b.category)
          break
        case 'issueType':
          cmp = a.issueType.localeCompare(b.issueType)
          break
        case 'product':
          cmp = a.product.localeCompare(b.product)
          break
        case 'component':
          cmp = componentA.localeCompare(componentB)
          break
        case 'backport':
          cmp = Number(a.requiresBackport) - Number(b.requiresBackport)
          break
        case 'openPr':
          cmp = openPrLabel(a).localeCompare(openPrLabel(b))
          break
        case 'priority':
          cmp = (a.priority || '').localeCompare(b.priority || '')
          break
        case 'status':
          cmp = a.status.localeCompare(b.status)
          break
        case 'ageDays':
          cmp = a.ageDays - b.ageDays
          break
        case 'confidence':
        default:
          cmp = a.confidence - b.confidence
          break
      }
      if (cmp !== 0) return cmp * dir
      return a.key.localeCompare(b.key)
    })

    return list
  }, [
    data,
    categories,
    types,
    products,
    components,
    backports,
    openPrs,
    priorities,
    statuses,
    ages,
    sortKey,
    sortDir,
  ])

  const high = rows.filter((r) => r.confidenceLabel === 'High').length
  const medium = rows.filter((r) => r.confidenceLabel === 'Medium').length
  const low = rows.filter((r) => r.confidenceLabel === 'Low').length
  const backportCount = rows.filter((r) => r.requiresBackport).length
  const docsCount = rows.filter((r) => r.category === 'Documentation').length
  const otherCount = rows.filter((r) => r.category === 'Other').length
  const openPrExcludedByFilter = (data?.opportunities || []).filter((o) => o.hasOpenPr).length

  function onSort(column: SortKey) {
    if (sortKey === column) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortKey(column)
      setSortDir(column === 'confidence' || column === 'ageDays' ? 'desc' : 'asc')
    }
  }

  function resetFilters() {
    setCategories([...filterOptions.categories])
    setTypes([...filterOptions.types])
    setProducts([...filterOptions.products])
    setComponents([...filterOptions.components])
    setBackports([...filterOptions.backports])
    setOpenPrs(['No', 'Prior'])
    setPriorities([...filterOptions.priorities])
    setStatuses([...filterOptions.statuses])
    setAges([...filterOptions.ages])
    setSortKey('confidence')
    setSortDir('desc')
  }

  return (
    <div className="page page-wide">
      <div className="toolbar">
        <div>
          <h2 className="page-title">Opportunities</h2>
          <p className="muted" style={{ margin: '0.25rem 0 0' }}>
            Open Bugs/RFEs scored for AI-assisted fix potential. Use multi-select filters and click
            column headers to sort.
          </p>
        </div>
        <div className="toolbar-actions">
          <label className="year-picker">
            Min confidence ({minConfidence})
            <input
              type="range"
              min={0}
              max={90}
              step={5}
              value={minConfidence}
              onChange={(e) => setMinConfidence(Number(e.target.value))}
              disabled={loading || !settings?.configured}
            />
          </label>
          <button type="button" className="btn secondary" onClick={resetFilters} disabled={loading || !data}>
            Reset filters
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => void load(minConfidence)}
            disabled={loading || !settings?.configured}
          >
            {loading ? 'Scanning…' : 'Refresh'}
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
          Last scan: {new Date(data.fetchedAt).toLocaleString()} · scanned {data.scanned} open issues ·
          showing {rows.length}
        </p>
      )}

      {data && (
        <>
          <div className="filter-bar">
            <MultiSelectFilter
              label="Category"
              options={filterOptions.categories}
              selected={categories}
              onChange={setCategories}
              disabled={loading}
            />
            <MultiSelectFilter
              label="Type"
              options={filterOptions.types}
              selected={types}
              onChange={setTypes}
              disabled={loading}
            />
            <MultiSelectFilter
              label="Product"
              options={filterOptions.products}
              selected={products}
              onChange={setProducts}
              disabled={loading}
            />
            <MultiSelectFilter
              label="Component"
              options={filterOptions.components}
              selected={components}
              onChange={setComponents}
              disabled={loading}
            />
            <MultiSelectFilter
              label="Backport"
              options={filterOptions.backports}
              selected={backports}
              onChange={setBackports}
              disabled={loading}
            />
            <MultiSelectFilter
              label="Open PR"
              options={filterOptions.openPrs}
              selected={openPrs}
              onChange={setOpenPrs}
              disabled={loading}
            />
            <MultiSelectFilter
              label="Priority"
              options={filterOptions.priorities}
              selected={priorities}
              onChange={setPriorities}
              disabled={loading}
            />
            <MultiSelectFilter
              label="Status"
              options={filterOptions.statuses}
              selected={statuses}
              onChange={setStatuses}
              disabled={loading}
            />
            <MultiSelectFilter
              label="Age"
              options={filterOptions.ages}
              selected={ages}
              onChange={setAges}
              disabled={loading}
            />
          </div>

          <div className="summary analytics-summary">
            <div className="stat-chip">
              <span className="label">Shown</span>
              <span className="value">{rows.length}</span>
            </div>
            <div className="stat-chip">
              <span className="label">Documentation</span>
              <span className="value">{docsCount}</span>
            </div>
            <div className="stat-chip">
              <span className="label">Other</span>
              <span className="value">{otherCount}</span>
            </div>
            <div className="stat-chip">
              <span className="label">High confidence</span>
              <span className="value">{high}</span>
            </div>
            <div className="stat-chip">
              <span className="label">Medium</span>
              <span className="value">{medium}</span>
            </div>
            <div className="stat-chip">
              <span className="label">Low</span>
              <span className="value">{low}</span>
            </div>
            <div className="stat-chip">
              <span className="label">Needs backport</span>
              <span className="value">{backportCount}</span>
            </div>
            <div className="stat-chip">
              <span className="label">Open PRs in scan</span>
              <span className="value">{openPrExcludedByFilter}</span>
            </div>
          </div>

          <section className="panel">
            <div className="card-header">AI fix opportunities</div>
            <div className="table-scroll">
              <table className="table wide-table opportunities-table">
                <thead>
                  <tr>
                    <SortHeader label="Key" column="key" sortKey={sortKey} sortDir={sortDir} onSort={onSort} />
                    <SortHeader
                      label="Category"
                      column="category"
                      sortKey={sortKey}
                      sortDir={sortDir}
                      onSort={onSort}
                    />
                    <SortHeader
                      label="Type"
                      column="issueType"
                      sortKey={sortKey}
                      sortDir={sortDir}
                      onSort={onSort}
                    />
                    <th>Summary</th>
                    <SortHeader
                      label="Product"
                      column="product"
                      sortKey={sortKey}
                      sortDir={sortDir}
                      onSort={onSort}
                    />
                    <SortHeader
                      label="Component"
                      column="component"
                      sortKey={sortKey}
                      sortDir={sortDir}
                      onSort={onSort}
                    />
                    <SortHeader
                      label="Backport"
                      column="backport"
                      sortKey={sortKey}
                      sortDir={sortDir}
                      onSort={onSort}
                    />
                    <SortHeader
                      label="Open PR"
                      column="openPr"
                      sortKey={sortKey}
                      sortDir={sortDir}
                      onSort={onSort}
                    />
                    <SortHeader
                      label="Priority"
                      column="priority"
                      sortKey={sortKey}
                      sortDir={sortDir}
                      onSort={onSort}
                    />
                    <SortHeader
                      label="Status"
                      column="status"
                      sortKey={sortKey}
                      sortDir={sortDir}
                      onSort={onSort}
                    />
                    <SortHeader
                      label="Age"
                      column="ageDays"
                      sortKey={sortKey}
                      sortDir={sortDir}
                      onSort={onSort}
                      className="num"
                    />
                    <SortHeader
                      label="AI confidence"
                      column="confidence"
                      sortKey={sortKey}
                      sortDir={sortDir}
                      onSort={onSort}
                      className="num"
                    />
                    <th>Why</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.key} className={row.hasOpenPr ? 'row-not-ideal' : undefined}>
                      <td>
                        <a className="jira-link" href={row.url} target="_blank" rel="noreferrer">
                          {row.key}
                        </a>
                      </td>
                      <td>
                        <span
                          className={`flag-pill ${row.category === 'Documentation' ? 'flag-docs' : 'flag-other'}`}
                          title={row.categoryReason}
                        >
                          {row.category}
                        </span>
                      </td>
                      <td>{row.issueType}</td>
                      <td className="summary-cell" title={row.summary}>
                        {row.summary}
                      </td>
                      <td>{row.product}</td>
                      <td title={row.components.join(', ')}>
                        {row.components.length ? row.components.join(', ') : '—'}
                      </td>
                      <td>
                        {row.requiresBackport ? (
                          <span className="flag-pill flag-backport" title={row.backportDetails}>
                            Required
                          </span>
                        ) : (
                          <span className="flag-muted">No</span>
                        )}
                      </td>
                      <td>
                        {row.hasOpenPr ? (
                          <span
                            className="flag-pill flag-pr"
                            title={`${row.prCount} PR · ${row.prState || 'OPEN'} — not an ideal candidate`}
                          >
                            Yes ({row.prCount})
                          </span>
                        ) : row.prCount > 0 ? (
                          <span className="flag-muted" title={row.prState || ''}>
                            Prior ({row.prState || row.prCount})
                          </span>
                        ) : (
                          <span className="flag-muted">No</span>
                        )}
                      </td>
                      <td>{row.priority}</td>
                      <td>{row.status}</td>
                      <td className="num">{row.ageDays}d</td>
                      <td className="num">
                        <span className={`confidence-pill conf-${row.confidenceLabel.toLowerCase()}`}>
                          {row.confidence}% · {row.confidenceLabel}
                        </span>
                      </td>
                      <td className="why-cell">
                        <ul>
                          {row.reasons.slice(0, 4).map((reason) => (
                            <li key={reason}>{reason}</li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {rows.length === 0 && (
              <p className="muted section-empty">
                No opportunities match the current filters. Adjust multi-selects or lower min confidence.
              </p>
            )}
          </section>
        </>
      )}
    </div>
  )
}
