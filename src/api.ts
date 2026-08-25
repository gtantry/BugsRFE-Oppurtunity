export type PeriodCounts = {
  months: number[]
  quarters: number[]
  total: number
}

export type Engineer = {
  uid: string
  name: string
  email: string
  jobTitle: string
  jobTitleShort?: string
  bugs?: PeriodCounts | number
  rfes?: PeriodCounts | number
  total?: number
  error?: string
}

export type ManagerGroup = {
  managerUid: string
  managerName: string
  managerEmail: string
  engineers: Engineer[]
  bugs?: number
  rfes?: number
  total?: number
}

export type StatsResponse = {
  year: number
  fetchedAt: string
  engineerCount: number
  managerCount: number
  bugs: number
  rfes: number
  groups: ManagerGroup[]
}

export type SettingsResponse = {
  jiraBaseUrl: string
  email: string
  authMode: 'bearer' | 'basic'
  bugIssueTypes: string
  rfeIssueTypes: string
  hasApiToken: boolean
  configured: boolean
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

export type Opportunity = {
  key: string
  url: string
  issueType: string
  summary: string
  product: string
  components: string[]
  priority: string
  status: string
  labels: string[]
  reporterName: string
  reporterEmail: string
  created: string
  ageDays: number
  confidence: number
  confidenceLabel: 'High' | 'Medium' | 'Low'
  reasons: string[]
  requiresBackport: boolean
  backportDetails: string
  hasOpenPr: boolean
  prCount: number
  prState: string | null
  idealCandidate: boolean
  category: 'Documentation' | 'Other'
  categoryReason: string
}

export type OpportunitiesResponse = {
  fetchedAt: string
  scanned: number
  returned: number
  minConfidence: number
  excludedOpenPr: number
  opportunities: Opportunity[]
}

export async function apiGet<T>(path: string): Promise<T> {
  const res = await fetch(path)
  const data = await res.json()
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`)
  }
  return data as T
}

export async function apiSend<T>(path: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json()
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`)
  }
  return data as T
}
