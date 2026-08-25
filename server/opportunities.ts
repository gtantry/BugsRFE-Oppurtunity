import { readSettings, type AppSettings } from './settings.js'
import { getIssueTypeJql, getReporterClause } from './jira.js'
import type { JiraIssue } from './jira.js'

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
  signals: {
    positive: string[]
    negative: string[]
  }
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

type RichIssue = JiraIssue & {
  id: string
  product: string
  components: string[]
  priority: string
  labels: string[]
  descriptionText: string
  affectedVersions: string[]
  fixVersions: string[]
  linkSummaries: string[]
  hasOpenPr: boolean
  prCount: number
  prState: string | null
}

type AdfNode = {
  type?: string
  text?: string
  content?: AdfNode[]
}

function adfToText(node: unknown): string {
  if (!node) return ''
  if (typeof node === 'string') return node
  if (typeof node !== 'object') return ''
  const n = node as AdfNode
  const parts: string[] = []
  if (n.text) parts.push(n.text)
  if (Array.isArray(n.content)) {
    for (const child of n.content) parts.push(adfToText(child))
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim()
}

function ageDays(created: string): number {
  if (!created) return 0
  return Math.floor((Date.now() - new Date(created).getTime()) / (1000 * 60 * 60 * 24))
}

function confidenceLabel(score: number): 'High' | 'Medium' | 'Low' {
  if (score >= 70) return 'High'
  if (score >= 45) return 'Medium'
  return 'Low'
}

function authHeader(settings: AppSettings): string {
  if (settings.authMode === 'basic') {
    return `Basic ${Buffer.from(`${settings.email}:${settings.apiToken}`).toString('base64')}`
  }
  return `Bearer ${settings.apiToken}`
}

async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  async function run() {
    while (next < items.length) {
      const i = next++
      results[i] = await worker(items[i])
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length || 1) }, () => run()))
  return results
}

const POSITIVE_PATTERNS: Array<{ re: RegExp; weight: number; reason: string }> = [
  { re: /\b(typo|spelling|grammar|wording|documentation|docs|readme|comment)\b/i, weight: 18, reason: 'Looks like docs/text correction' },
  { re: /\b(ui text|label|tooltip|message|error message|log message)\b/i, weight: 14, reason: 'UI/message text change candidate' },
  { re: /\b(yaml|json|config(uration)?|manifest|helm|template)\b/i, weight: 12, reason: 'Config/manifest oriented' },
  { re: /\b(unit test|test case|assertion|mock)\b/i, weight: 10, reason: 'Test-related work' },
  { re: /\b(steps to reproduce|reproducible|how to reproduce)\b/i, weight: 10, reason: 'Clear reproduction signals' },
  { re: /\b(stack.?trace|traceback|exception|nullpointer|npe)\b/i, weight: 10, reason: 'Concrete error/stack trace present' },
  { re: /\b(script|automation|ci|github action|pipeline)\b/i, weight: 8, reason: 'Script/automation scoped' },
  { re: /\b(validation|regex|parsing|parser|format)\b/i, weight: 8, reason: 'Parsing/validation scoped' },
  { re: /\b(good.first.issue|easyfix|ai.?friendly|doc.?fix)\b/i, weight: 16, reason: 'Explicit easy/AI-friendly signal' },
]

const NEGATIVE_PATTERNS: Array<{ re: RegExp; weight: number; reason: string }> = [
  { re: /\b(kernel|firmware|hardware|bios|driver|nic|gpu)\b/i, weight: 22, reason: 'Hardware/kernel complexity' },
  { re: /\b(race condition|deadlock|memory leak|segfault|panic)\b/i, weight: 18, reason: 'Hard concurrency/memory issue' },
  { re: /\b(cve|security advisory|exploit|privilege escalation)\b/i, weight: 16, reason: 'Security-sensitive' },
  { re: /\b(customer environment|cannot reproduce|intermittent|flaky)\b/i, weight: 14, reason: 'Environment-dependent / hard to reproduce' },
  { re: /\b(architecture|redesign|epic|roadmap|multi.?year)\b/i, weight: 16, reason: 'Broad design/roadmap scope' },
  { re: /\b(networking|ovn|ovn-kubernetes|sdn|bgp|iptables)\b/i, weight: 10, reason: 'Deep networking domain' },
  { re: /\b(storage|ceph|csi|filesystem|xfs|ext4)\b/i, weight: 10, reason: 'Deep storage domain' },
  { re: /\b(performance|throughput|latency|scale test)\b/i, weight: 8, reason: 'Performance investigation heavy' },
]

function detectBackport(issue: RichIssue): { required: boolean; details: string } {
  const reasons: string[] = []
  const labelHits = issue.labels.filter((l) =>
    /backport|needs-backport|jlp-release-|z-stream|zstream/i.test(l),
  )
  if (labelHits.length) {
    reasons.push(`Labels: ${labelHits.slice(0, 4).join(', ')}`)
  }

  if (issue.affectedVersions.length >= 2) {
    reasons.push(`Affected versions (${issue.affectedVersions.length}): ${issue.affectedVersions.slice(0, 6).join(', ')}`)
  }

  const text = `${issue.summary}\n${issue.descriptionText}\n${issue.linkSummaries.join('\n')}`
  if (/\bbackport(ing|ed|s)?\b/i.test(text)) {
    reasons.push('Summary/description mentions backporting')
  }

  const backportLinks = issue.linkSummaries.filter((s) => /backport|cloned|clone/i.test(s))
  if (backportLinks.length) {
    reasons.push(`Linked issues suggest release clones/backports`)
  }

  return {
    required: reasons.length > 0,
    details: reasons.length ? reasons.join(' · ') : 'No backport signals detected',
  }
}

function classifyCategory(issue: RichIssue): { category: 'Documentation' | 'Other'; reason: string } {
  const reasons: string[] = []
  const product = issue.product || ''
  const components = issue.components.join(' ')
  const labels = issue.labels.join(' ')
  const blob = `${issue.key}\n${issue.summary}\n${issue.descriptionText}\n${product}\n${components}\n${labels}`

  if (/^OSDOCS-/i.test(issue.key) || /\bOSDOCS\b/i.test(product) || /documentation/i.test(product)) {
    reasons.push(`Docs project/product (${product || issue.key})`)
  }

  const docComponents = issue.components.filter((c) =>
    /\bdocs?(?:-|$|\b)|documentation|docs-product|openshift-docs|readme/i.test(c),
  )
  if (docComponents.length) {
    reasons.push(`Docs component: ${docComponents.slice(0, 3).join(', ')}`)
  }

  const docLabels = issue.labels.filter((l) =>
    /\bdocs?(?:-|$|\b)|documentation|doc-release|doc-fix|typo/i.test(l),
  )
  if (docLabels.length) {
    reasons.push(`Docs labels: ${docLabels.slice(0, 3).join(', ')}`)
  }

  if (
    /\b(documentation|docs?\s+(?:bug|issue|fix|error|update|typo)|incorrect\s+(?:docs?|documentation|command in docs?)|readme|man\s+page|user\s+guide|release\s+notes)\b/i.test(
      blob,
    )
  ) {
    reasons.push('Summary/description indicates documentation content')
  }

  if (/\b(typo|spelling|grammar|wording)\b/i.test(blob) && /\b(doc|docs|documentation|guide|readme)\b/i.test(blob)) {
    reasons.push('Docs wording/typo signal')
  }

  if (reasons.length > 0) {
    return { category: 'Documentation', reason: reasons.join(' · ') }
  }
  return { category: 'Other', reason: 'No documentation-specific project, component, label, or wording signals' }
}

function scoreIssue(issue: RichIssue): Opportunity {
  const blob = `${issue.summary}\n${issue.descriptionText}\n${issue.labels.join(' ')}\n${issue.components.join(' ')}`
  let score = 42
  const positive: string[] = []
  const negative: string[] = []

  for (const p of POSITIVE_PATTERNS) {
    if (p.re.test(blob)) {
      score += p.weight
      positive.push(p.reason)
    }
  }
  for (const p of NEGATIVE_PATTERNS) {
    if (p.re.test(blob)) {
      score -= p.weight
      negative.push(p.reason)
    }
  }

  if (issue.issueType.toLowerCase().includes('bug')) {
    score += 6
    positive.push('Bug reports are often more AI-actionable than broad RFEs')
  } else {
    score -= 4
    negative.push('RFE/feature work is often broader than a localized fix')
  }

  if (issue.components.length === 1) {
    score += 6
    positive.push('Single component scope')
  } else if (issue.components.length > 2) {
    score -= 8
    negative.push('Touches multiple components')
  }

  const descLen = issue.descriptionText.length
  if (descLen >= 180 && descLen <= 4000) {
    score += 6
    positive.push('Description has usable detail')
  } else if (descLen < 80) {
    score -= 10
    negative.push('Thin description / limited context')
  } else if (descLen > 8000) {
    score -= 6
    negative.push('Very long description may hide the actionable part')
  }

  if (/\b(expected result|actual result|workaround)\b/i.test(blob)) {
    score += 6
    positive.push('Structured expected/actual details')
  }

  if (!issue.assigneeName) {
    score += 3
    positive.push('Currently unassigned — open for AI-assisted triage/fix')
  }

  const backport = detectBackport(issue)
  if (backport.required) {
    score -= 8
    negative.push(`Requires backporting — ${backport.details}`)
  }

  const classification = classifyCategory(issue)

  // Open PR means work is already in flight — not an ideal AI candidate for us
  if (issue.hasOpenPr) {
    score -= 45
    negative.push(
      `Open PR already exists (${issue.prCount} PR${issue.prState ? `, ${issue.prState}` : ''}) — not an ideal candidate`,
    )
  } else if (issue.prCount > 0 && issue.prState && /merged|declined|closed/i.test(issue.prState)) {
    // Prior closed/merged PRs are informational only; mild note, small penalty
    score -= 4
    negative.push(`Prior PR activity (${issue.prState}) — verify if remaining work is still needed`)
  }

  score = Math.max(5, Math.min(98, Math.round(score)))

  const idealCandidate = !issue.hasOpenPr

  const reasons = [
    ...(classification.category === 'Documentation'
      ? [`· Category: Documentation — ${classification.reason}`]
      : [`· Category: Other`]),
    ...(backport.required ? [`! Requires backporting: ${backport.details}`] : []),
    ...(issue.hasOpenPr
      ? [
          `! Open PR already filed (${issue.prCount}) — not an ideal candidate`,
        ]
      : []),
    ...positive.slice(0, 3).map((r) => `+ ${r}`),
    ...negative.filter((r) => !r.startsWith('Requires backporting') && !r.startsWith('Open PR')).slice(0, 2).map((r) => `- ${r}`),
  ]

  return {
    key: issue.key,
    url: issue.url,
    issueType: issue.issueType,
    summary: issue.summary,
    product: issue.product,
    components: issue.components,
    priority: issue.priority,
    status: issue.status,
    labels: issue.labels,
    reporterName: issue.reporterName,
    reporterEmail: issue.reporterEmail,
    created: issue.created,
    ageDays: ageDays(issue.created),
    confidence: score,
    confidenceLabel: confidenceLabel(score),
    reasons,
    signals: { positive, negative },
    requiresBackport: backport.required,
    backportDetails: backport.details,
    hasOpenPr: issue.hasOpenPr,
    prCount: issue.prCount,
    prState: issue.prState,
    idealCandidate,
    category: classification.category,
    categoryReason: classification.reason,
  }
}

type RawFields = {
  summary?: string
  created?: string
  status?: { name?: string }
  issuetype?: { name?: string }
  reporter?: { emailAddress?: string; displayName?: string }
  assignee?: { displayName?: string } | null
  project?: { name?: string; key?: string }
  components?: Array<{ name?: string }>
  priority?: { name?: string }
  labels?: string[]
  description?: unknown
  versions?: Array<{ name?: string }>
  fixVersions?: Array<{ name?: string }>
  issuelinks?: Array<{
    type?: { name?: string; inward?: string; outward?: string }
    inwardIssue?: { key?: string; fields?: { summary?: string } }
    outwardIssue?: { key?: string; fields?: { summary?: string } }
  }>
}

async function fetchPrStatus(
  issueId: string,
  base: string,
  auth: string,
): Promise<{ hasOpenPr: boolean; prCount: number; prState: string | null }> {
  try {
    const res = await fetch(`${base}/rest/dev-status/1.0/issue/summary?issueId=${issueId}`, {
      headers: { Authorization: auth, Accept: 'application/json' },
    })
    if (!res.ok) {
      return { hasOpenPr: false, prCount: 0, prState: null }
    }
    const data = (await res.json()) as {
      summary?: {
        pullrequest?: {
          overall?: {
            count?: number
            open?: boolean
            state?: string
          }
        }
      }
    }
    const pr = data.summary?.pullrequest?.overall
    const prCount = pr?.count ?? 0
    const hasOpenPr = Boolean(pr?.open && prCount > 0)
    return {
      hasOpenPr,
      prCount,
      prState: pr?.state || null,
    }
  } catch {
    return { hasOpenPr: false, prCount: 0, prState: null }
  }
}

async function fetchOpenIssues(
  emails: string[],
  settings: AppSettings,
  maxPages = 8,
): Promise<RichIssue[]> {
  const reporter = getReporterClause(emails)
  const bugType = getIssueTypeJql('bug', settings)
  const rfeType = getIssueTypeJql('rfe', settings)
  const open = 'statusCategory != Done'
  const fields = [
    'summary',
    'created',
    'status',
    'issuetype',
    'reporter',
    'assignee',
    'project',
    'components',
    'priority',
    'labels',
    'description',
    'versions',
    'fixVersions',
    'issuelinks',
  ]

  const base = settings.jiraBaseUrl.replace(/\/$/, '')
  const auth = authHeader(settings)

  async function search(jql: string): Promise<Array<Omit<RichIssue, 'hasOpenPr' | 'prCount' | 'prState'>>> {
    const out: Array<Omit<RichIssue, 'hasOpenPr' | 'prCount' | 'prState'>> = []
    let nextPageToken: string | undefined
    let pages = 0
    for (;;) {
      pages += 1
      const body: Record<string, unknown> = { jql, maxResults: 100, fields }
      if (nextPageToken) body.nextPageToken = nextPageToken
      const res = await fetch(`${base}/rest/api/3/search/jql`, {
        method: 'POST',
        headers: {
          Authorization: auth,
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
        issues?: Array<{ id?: string; key?: string; fields?: RawFields }>
        nextPageToken?: string
        isLast?: boolean
      }
      for (const issue of data.issues ?? []) {
        if (!issue.key || !issue.id) continue
        const f = issue.fields || {}
        const linkSummaries = (f.issuelinks || []).flatMap((l) => {
          const parts: string[] = []
          if (l.type?.name) parts.push(l.type.name)
          if (l.inwardIssue?.key) {
            parts.push(`${l.inwardIssue.key} ${l.inwardIssue.fields?.summary || ''}`)
          }
          if (l.outwardIssue?.key) {
            parts.push(`${l.outwardIssue.key} ${l.outwardIssue.fields?.summary || ''}`)
          }
          return parts
        })
        out.push({
          id: issue.id,
          key: issue.key,
          summary: f.summary || '(no summary)',
          created: f.created || '',
          status: f.status?.name || 'Unknown',
          statusCategory: '',
          issueType: f.issuetype?.name || 'Unknown',
          reporterEmail: f.reporter?.emailAddress?.toLowerCase() || '',
          reporterName: f.reporter?.displayName || '',
          assigneeName: f.assignee?.displayName || null,
          url: `${base}/browse/${issue.key}`,
          product: f.project?.name || f.project?.key || 'Unknown',
          components: (f.components || []).map((c) => c.name || '').filter(Boolean),
          priority: f.priority?.name || 'Unset',
          labels: f.labels || [],
          descriptionText: adfToText(f.description),
          affectedVersions: (f.versions || []).map((v) => v.name || '').filter(Boolean),
          fixVersions: (f.fixVersions || []).map((v) => v.name || '').filter(Boolean),
          linkSummaries,
        })
      }
      if (data.isLast || !data.nextPageToken || pages >= maxPages) break
      nextPageToken = data.nextPageToken
    }
    return out
  }

  const [bugs, rfes] = await Promise.all([
    search(`${reporter} AND ${bugType} AND ${open} ORDER BY updated DESC`),
    search(`${reporter} AND ${rfeType} AND ${open} ORDER BY updated DESC`),
  ])

  const byKey = new Map<string, Omit<RichIssue, 'hasOpenPr' | 'prCount' | 'prState'>>()
  for (const issue of [...bugs, ...rfes]) byKey.set(issue.key, issue)
  const unique = [...byKey.values()]

  const enriched = await mapPool(unique, 10, async (issue) => {
    const pr = await fetchPrStatus(issue.id, base, auth)
    return {
      ...issue,
      hasOpenPr: pr.hasOpenPr,
      prCount: pr.prCount,
      prState: pr.prState,
    }
  })

  return enriched
}

export async function fetchOpportunities(
  emails: string[],
  minConfidence = 40,
  options: { includeOpenPr?: boolean } = {},
  settings: AppSettings = readSettings(),
): Promise<OpportunitiesResponse> {
  const includeOpenPr = Boolean(options.includeOpenPr)
  const issues = await fetchOpenIssues(emails, settings)
  const scored = issues.map(scoreIssue)
  const excludedOpenPr = scored.filter((o) => o.hasOpenPr).length

  const opportunities = scored
    .filter((o) => o.confidence >= minConfidence)
    .filter((o) => (includeOpenPr ? true : o.idealCandidate))
    .sort((a, b) => {
      // Documentation first, then by confidence
      if (a.category !== b.category) {
        return a.category === 'Documentation' ? -1 : 1
      }
      return b.confidence - a.confidence || a.key.localeCompare(b.key)
    })

  return {
    fetchedAt: new Date().toISOString(),
    scanned: issues.length,
    returned: opportunities.length,
    minConfidence,
    excludedOpenPr,
    opportunities,
  }
}
