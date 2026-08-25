import { readSettings, type AppSettings } from './settings.js'
import {
  countJql,
  getIssueTypeJql,
  getReporterClause,
  searchJqlIssues,
  type JiraIssue,
} from './jira.js'

export type TeamEngineer = {
  uid: string
  name: string
  email: string
  managerUid: string
  managerName: string
}

export type CreatorRank = {
  rank: number
  uid: string
  name: string
  email: string
  managerName: string
  count: number
}

export type LinkedIssue = {
  key: string
  summary: string
  issueType: string
  status: string
  reporterName: string
  reporterEmail: string
  assigneeName: string | null
  created: string
  ageDays: number
  url: string
}

export type ManagerSlice = {
  managerUid: string
  managerName: string
  bugs: number
  rfes: number
  total: number
  percent: number
}

export type AnalyticsResponse = {
  year: number
  quarter: number
  fetchedAt: string
  summary: {
    bugsCreated: number
    rfesCreated: number
    agedOpenCount: number
    unassignedOpenCount: number
    avgOpenAgeDays: number
    stillOpenFromQuarter: number
  }
  topCreatorsBugs: CreatorRank[]
  topCreatorsRfes: CreatorRank[]
  agedIssues: LinkedIssue[]
  unassignedIssues: LinkedIssue[]
  managerContributions: ManagerSlice[]
  openStatusBreakdown: Array<{ status: string; count: number }>
  quarterMonthly: Array<{ month: string; bugs: number; rfes: number }>
}

function quarterBounds(year: number, quarter: number): { start: string; end: string; months: number[] } {
  const startMonth = (quarter - 1) * 3
  const endMonth = startMonth + 3
  const start = `${year}-${String(startMonth + 1).padStart(2, '0')}-01`
  const endYear = endMonth === 12 ? year + 1 : year
  const endMonthNum = endMonth === 12 ? 1 : endMonth + 1
  const end = `${endYear}-${String(endMonthNum).padStart(2, '0')}-01`
  return {
    start,
    end,
    months: [startMonth, startMonth + 1, startMonth + 2],
  }
}

function ageDays(created: string, now = Date.now()): number {
  if (!created) return 0
  return Math.floor((now - new Date(created).getTime()) / (1000 * 60 * 60 * 24))
}

function toLinked(issue: JiraIssue): LinkedIssue {
  return {
    key: issue.key,
    summary: issue.summary,
    issueType: issue.issueType,
    status: issue.status,
    reporterName: issue.reporterName,
    reporterEmail: issue.reporterEmail,
    assigneeName: issue.assigneeName,
    created: issue.created,
    ageDays: ageDays(issue.created),
    url: issue.url,
  }
}

function topCreators(
  issues: JiraIssue[],
  byEmail: Map<string, TeamEngineer>,
  limit = 10,
): CreatorRank[] {
  const counts = new Map<string, number>()
  for (const issue of issues) {
    if (!issue.reporterEmail) continue
    counts.set(issue.reporterEmail, (counts.get(issue.reporterEmail) || 0) + 1)
  }

  return [...counts.entries()]
    .map(([email, count]) => {
      const eng = byEmail.get(email)
      return {
        rank: 0,
        uid: eng?.uid || email,
        name: eng?.name || issues.find((i) => i.reporterEmail === email)?.reporterName || email,
        email,
        managerName: eng?.managerName || 'Unknown',
        count,
      }
    })
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, limit)
    .map((row, index) => ({ ...row, rank: index + 1 }))
}

const ISSUE_FIELDS = ['summary', 'created', 'status', 'issuetype', 'reporter', 'assignee']

export async function fetchAnalytics(
  engineers: TeamEngineer[],
  year: number,
  quarter: number,
  settings: AppSettings = readSettings(),
): Promise<AnalyticsResponse> {
  const emails = engineers.map((e) => e.email)
  const byEmail = new Map(engineers.map((e) => [e.email.toLowerCase(), e]))
  const reporter = getReporterClause(emails)
  const bugType = getIssueTypeJql('bug', settings)
  const rfeType = getIssueTypeJql('rfe', settings)
  const { start, end, months } = quarterBounds(year, quarter)
  const monthLabels = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

  const createdInQuarter = `created >= "${start}" AND created < "${end}"`
  const openClause = 'statusCategory != Done'
  const agedClause = 'created <= -180d'
  const unassignedClause = 'assignee is EMPTY'

  const [
    bugsCreated,
    rfesCreated,
    agedBugs,
    agedRfes,
    unassignedBugs,
    unassignedRfes,
    openBugs,
    openRfes,
    agedOpenCount,
    unassignedOpenCount,
  ] = await Promise.all([
    searchJqlIssues(`${reporter} AND ${bugType} AND ${createdInQuarter}`, ISSUE_FIELDS, settings),
    searchJqlIssues(`${reporter} AND ${rfeType} AND ${createdInQuarter}`, ISSUE_FIELDS, settings),
    searchJqlIssues(
      `${reporter} AND ${bugType} AND ${openClause} AND ${agedClause} ORDER BY created ASC`,
      ISSUE_FIELDS,
      settings,
      2,
    ),
    searchJqlIssues(
      `${reporter} AND ${rfeType} AND ${openClause} AND ${agedClause} ORDER BY created ASC`,
      ISSUE_FIELDS,
      settings,
      2,
    ),
    searchJqlIssues(
      `${reporter} AND ${bugType} AND ${openClause} AND ${unassignedClause} ORDER BY created ASC`,
      ISSUE_FIELDS,
      settings,
      2,
    ),
    searchJqlIssues(
      `${reporter} AND ${rfeType} AND ${openClause} AND ${unassignedClause} ORDER BY created ASC`,
      ISSUE_FIELDS,
      settings,
      2,
    ),
    searchJqlIssues(`${reporter} AND ${bugType} AND ${openClause}`, ISSUE_FIELDS, settings, 25),
    searchJqlIssues(`${reporter} AND ${rfeType} AND ${openClause}`, ISSUE_FIELDS, settings, 25),
    countJql(`${reporter} AND (${bugType} OR ${rfeType}) AND ${openClause} AND ${agedClause}`, settings).catch(
      async () =>
        (await countJql(`${reporter} AND ${bugType} AND ${openClause} AND ${agedClause}`, settings)) +
        (await countJql(`${reporter} AND ${rfeType} AND ${openClause} AND ${agedClause}`, settings)),
    ),
    countJql(
      `${reporter} AND (${bugType} OR ${rfeType}) AND ${openClause} AND ${unassignedClause}`,
      settings,
    ).catch(
      async () =>
        (await countJql(
          `${reporter} AND ${bugType} AND ${openClause} AND ${unassignedClause}`,
          settings,
        )) +
        (await countJql(
          `${reporter} AND ${rfeType} AND ${openClause} AND ${unassignedClause}`,
          settings,
        )),
    ),
  ])

  const agedCombined = [...agedBugs, ...agedRfes]
    .sort((a, b) => new Date(a.created).getTime() - new Date(b.created).getTime())
    .slice(0, 10)
    .map(toLinked)

  const unassignedCombined = [...unassignedBugs, ...unassignedRfes]
    .sort((a, b) => new Date(a.created).getTime() - new Date(b.created).getTime())
    .slice(0, 10)
    .map(toLinked)

  const openCombined = [...openBugs, ...openRfes]
  const avgOpenAgeDays =
    openCombined.length === 0
      ? 0
      : Math.round(
          openCombined.reduce((sum, i) => sum + ageDays(i.created), 0) / openCombined.length,
        )

  const createdKeys = new Set([...bugsCreated, ...rfesCreated].map((i) => i.key))
  const stillOpenFromQuarter = openCombined.filter((i) => createdKeys.has(i.key)).length

  const managerMap = new Map<string, ManagerSlice>()
  for (const eng of engineers) {
    if (!managerMap.has(eng.managerUid)) {
      managerMap.set(eng.managerUid, {
        managerUid: eng.managerUid,
        managerName: eng.managerName,
        bugs: 0,
        rfes: 0,
        total: 0,
        percent: 0,
      })
    }
  }
  for (const issue of bugsCreated) {
    const eng = byEmail.get(issue.reporterEmail)
    if (!eng) continue
    const slice = managerMap.get(eng.managerUid)!
    slice.bugs += 1
    slice.total += 1
  }
  for (const issue of rfesCreated) {
    const eng = byEmail.get(issue.reporterEmail)
    if (!eng) continue
    const slice = managerMap.get(eng.managerUid)!
    slice.rfes += 1
    slice.total += 1
  }
  const managerTotal = [...managerMap.values()].reduce((s, m) => s + m.total, 0)
  const managerContributions = [...managerMap.values()]
    .map((m) => ({
      ...m,
      percent: managerTotal === 0 ? 0 : Math.round((m.total / managerTotal) * 1000) / 10,
    }))
    .sort((a, b) => b.total - a.total || a.managerName.localeCompare(b.managerName))

  const statusCounts = new Map<string, number>()
  for (const issue of openCombined) {
    statusCounts.set(issue.status, (statusCounts.get(issue.status) || 0) + 1)
  }
  const openStatusBreakdown = [...statusCounts.entries()]
    .map(([status, count]) => ({ status, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8)

  const quarterMonthly = months.map((monthIndex) => {
    const bugs = bugsCreated.filter((i) => new Date(i.created).getMonth() === monthIndex).length
    const rfes = rfesCreated.filter((i) => new Date(i.created).getMonth() === monthIndex).length
    return { month: monthLabels[monthIndex], bugs, rfes }
  })

  return {
    year,
    quarter,
    fetchedAt: new Date().toISOString(),
    summary: {
      bugsCreated: bugsCreated.length,
      rfesCreated: rfesCreated.length,
      agedOpenCount,
      unassignedOpenCount,
      avgOpenAgeDays,
      stillOpenFromQuarter,
    },
    topCreatorsBugs: topCreators(bugsCreated, byEmail),
    topCreatorsRfes: topCreators(rfesCreated, byEmail),
    agedIssues: agedCombined,
    unassignedIssues: unassignedCombined,
    managerContributions,
    openStatusBreakdown,
    quarterMonthly,
  }
}
