import { readSettings, type AppSettings } from './settings.js'

export type EngineerRef = {
  uid: string
  email: string
}

export type PeriodCounts = {
  months: number[]
  quarters: number[]
  total: number
}

export type EngineerPeriodCounts = {
  uid: string
  bugs: PeriodCounts
  rfes: PeriodCounts
  error?: string
}

export type JiraIssue = {
  key: string
  summary: string
  created: string
  status: string
  statusCategory: string
  issueType: string
  reporterEmail: string
  reporterName: string
  assigneeName: string | null
  url: string
}

function authHeader(settings: AppSettings): string {
  if (settings.authMode === 'basic') {
    if (!settings.email) {
      throw new Error('Email is required when using Basic auth')
    }
    const token = Buffer.from(`${settings.email}:${settings.apiToken}`).toString('base64')
    return `Basic ${token}`
  }
  return `Bearer ${settings.apiToken}`
}

function parseTypes(value: string): string[] {
  return value
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
}

function typesJql(types: string[]): string {
  if (types.length === 1) return `type = "${types[0]}"`
  return `type in (${types.map((t) => `"${t}"`).join(', ')})`
}

function reporterInClause(emails: string[]): string {
  return `reporter in (${emails.map((e) => `"${e}"`).join(', ')})`
}

export function getIssueTypeJql(kind: 'bug' | 'rfe', settings: AppSettings = readSettings()): string {
  const types =
    kind === 'bug' ? parseTypes(settings.bugIssueTypes) : parseTypes(settings.rfeIssueTypes)
  return typesJql(types)
}

export function getReporterClause(emails: string[]): string {
  return reporterInClause(emails)
}

export function emptyPeriod(): PeriodCounts {
  return {
    months: Array.from({ length: 12 }, () => 0),
    quarters: [0, 0, 0, 0],
    total: 0,
  }
}

function buildPeriod(months: number[]): PeriodCounts {
  const quarters = [
    months[0] + months[1] + months[2],
    months[3] + months[4] + months[5],
    months[6] + months[7] + months[8],
    months[9] + months[10] + months[11],
  ]
  return {
    months,
    quarters,
    total: months.reduce((sum, n) => sum + n, 0),
  }
}

type RawIssue = {
  key?: string
  fields?: {
    summary?: string
    created?: string
    status?: { name?: string; statusCategory?: { name?: string; key?: string } }
    issuetype?: { name?: string }
    reporter?: { emailAddress?: string; displayName?: string }
    assignee?: { displayName?: string } | null
  }
}

export async function searchJqlIssues(
  jql: string,
  fields: string[],
  settings: AppSettings = readSettings(),
  maxPages = 50,
): Promise<JiraIssue[]> {
  const base = settings.jiraBaseUrl.replace(/\/$/, '')
  const issues: JiraIssue[] = []
  let nextPageToken: string | undefined
  let pages = 0

  for (;;) {
    pages += 1
    const body: Record<string, unknown> = {
      jql,
      maxResults: 100,
      fields,
    }
    if (nextPageToken) body.nextPageToken = nextPageToken

    const res = await fetch(`${base}/rest/api/3/search/jql`, {
      method: 'POST',
      headers: {
        Authorization: authHeader(settings),
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    })

    if (!res.ok) {
      const text = await res.text()
      throw new Error(`Jira ${res.status}: ${text.slice(0, 300)}`)
    }

    const data = (await res.json()) as {
      issues?: RawIssue[]
      nextPageToken?: string
      isLast?: boolean
    }

    for (const issue of data.issues ?? []) {
      if (!issue.key) continue
      issues.push({
        key: issue.key,
        summary: issue.fields?.summary || '(no summary)',
        created: issue.fields?.created || '',
        status: issue.fields?.status?.name || 'Unknown',
        statusCategory:
          issue.fields?.status?.statusCategory?.key ||
          issue.fields?.status?.statusCategory?.name ||
          '',
        issueType: issue.fields?.issuetype?.name || 'Unknown',
        reporterEmail: issue.fields?.reporter?.emailAddress?.toLowerCase() || '',
        reporterName: issue.fields?.reporter?.displayName || '',
        assigneeName: issue.fields?.assignee?.displayName || null,
        url: `${base}/browse/${issue.key}`,
      })
    }

    if (data.isLast || !data.nextPageToken || pages >= maxPages) break
    nextPageToken = data.nextPageToken
  }

  return issues
}

export async function countJql(
  jql: string,
  settings: AppSettings = readSettings(),
): Promise<number> {
  const base = settings.jiraBaseUrl.replace(/\/$/, '')
  const res = await fetch(`${base}/rest/api/3/search/approximate-count`, {
    method: 'POST',
    headers: {
      Authorization: authHeader(settings),
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ jql }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`Jira ${res.status}: ${text.slice(0, 300)}`)
  }
  const data = (await res.json()) as { count?: number }
  return data.count ?? 0
}

type IssueHit = {
  email: string
  monthIndex: number
}

async function searchIssuesByCreated(
  jql: string,
  year: number,
  settings: AppSettings,
): Promise<IssueHit[]> {
  const issues = await searchJqlIssues(jql, ['created', 'reporter'], settings)
  const hits: IssueHit[] = []
  for (const issue of issues) {
    if (!issue.reporterEmail || !issue.created) continue
    const date = new Date(issue.created)
    if (date.getFullYear() !== year) continue
    hits.push({ email: issue.reporterEmail, monthIndex: date.getMonth() })
  }
  return hits
}

function aggregateByEmail(engineers: EngineerRef[], hits: IssueHit[]): Map<string, number[]> {
  const byEmail = new Map<string, number[]>()
  for (const eng of engineers) {
    byEmail.set(eng.email.toLowerCase(), Array.from({ length: 12 }, () => 0))
  }
  for (const hit of hits) {
    const months = byEmail.get(hit.email)
    if (!months) continue
    months[hit.monthIndex] += 1
  }
  return byEmail
}

export async function fetchEngineerMonthlyCounts(
  engineers: EngineerRef[],
  year: number,
  settings: AppSettings = readSettings(),
): Promise<EngineerPeriodCounts[]> {
  const emails = engineers.map((e) => e.email)
  const reporter = reporterInClause(emails)
  const bugTypes = parseTypes(settings.bugIssueTypes)
  const rfeTypes = parseTypes(settings.rfeIssueTypes)
  const start = `${year}-01-01`
  const end = `${year + 1}-01-01`

  const bugJql = `${reporter} AND ${typesJql(bugTypes)} AND created >= "${start}" AND created < "${end}"`
  const rfeJql = `${reporter} AND ${typesJql(rfeTypes)} AND created >= "${start}" AND created < "${end}"`

  try {
    const [bugHits, rfeHits] = await Promise.all([
      searchIssuesByCreated(bugJql, year, settings),
      searchIssuesByCreated(rfeJql, year, settings),
    ])

    const bugsByEmail = aggregateByEmail(engineers, bugHits)
    const rfesByEmail = aggregateByEmail(engineers, rfeHits)

    return engineers.map((eng) => {
      const key = eng.email.toLowerCase()
      return {
        uid: eng.uid,
        bugs: buildPeriod(bugsByEmail.get(key) ?? Array.from({ length: 12 }, () => 0)),
        rfes: buildPeriod(rfesByEmail.get(key) ?? Array.from({ length: 12 }, () => 0)),
      }
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return engineers.map((eng) => ({
      uid: eng.uid,
      bugs: emptyPeriod(),
      rfes: emptyPeriod(),
      error: message,
    }))
  }
}

export async function testConnection(settings: AppSettings = readSettings()): Promise<{
  ok: boolean
  displayName?: string
  error?: string
}> {
  try {
    const base = settings.jiraBaseUrl.replace(/\/$/, '')
    const res = await fetch(`${base}/rest/api/3/myself`, {
      headers: {
        Authorization: authHeader(settings),
        Accept: 'application/json',
      },
    })
    if (!res.ok) {
      const body = await res.text()
      return { ok: false, error: `Jira ${res.status}: ${body.slice(0, 300)}` }
    }
    const me = (await res.json()) as { displayName?: string; name?: string }
    return { ok: true, displayName: me.displayName || me.name }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}
