import express from 'express'
import cors from 'cors'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { publicSettings, readSettings, writeSettings, settingsConfigured } from './settings.js'
import { emptyPeriod, fetchEngineerMonthlyCounts, testConnection } from './jira.js'
import { fetchAnalytics } from './analytics.js'
import { fetchOpportunities } from './opportunities.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const teamPath = path.join(__dirname, '..', 'data', 'team.json')

const app = express()
const PORT = Number(process.env.PORT) || 3001

app.use(cors())
app.use(express.json())

type TeamData = {
  groups: Array<{
    managerUid: string
    managerName: string
    managerEmail: string
    engineers: Array<{
      uid: string
      name: string
      email: string
      jobTitle: string
    }>
  }>
  engineerCount: number
  managerCount: number
}

function loadTeam(): TeamData {
  return JSON.parse(fs.readFileSync(teamPath, 'utf8')) as TeamData
}

function jobTitleAcronym(title: string): string {
  return title
    .replace(/[^a-zA-Z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase())
    .join('')
}

function parseYear(raw: unknown): number {
  const year = Number(raw)
  if (Number.isInteger(year) && year >= 2000 && year <= 2100) return year
  return new Date().getFullYear()
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true })
})

app.get('/api/team', (_req, res) => {
  const team = loadTeam()
  res.json({
    ...team,
    groups: team.groups.map((g) => ({
      ...g,
      engineers: g.engineers.map((e) => ({
        ...e,
        jobTitleShort: jobTitleAcronym(e.jobTitle),
      })),
    })),
  })
})

app.get('/api/settings', (_req, res) => {
  res.json(publicSettings())
})

app.put('/api/settings', (req, res) => {
  const body = req.body as Record<string, unknown>
  const allowed = [
    'jiraBaseUrl',
    'email',
    'apiToken',
    'authMode',
    'bugIssueTypes',
    'rfeIssueTypes',
  ] as const

  const patch: Record<string, string> = {}
  for (const key of allowed) {
    if (typeof body[key] === 'string') {
      if (key === 'apiToken' && body[key] === '') continue
      patch[key] = body[key] as string
    }
  }

  if (patch.authMode && patch.authMode !== 'bearer' && patch.authMode !== 'basic') {
    res.status(400).json({ error: 'authMode must be "bearer" or "basic"' })
    return
  }

  const saved = writeSettings(patch)
  res.json(publicSettings(saved))
})

app.post('/api/settings/test', async (_req, res) => {
  const settings = readSettings()
  if (!settingsConfigured(settings)) {
    res.status(400).json({ ok: false, error: 'Configure Jira URL and API token first' })
    return
  }
  const result = await testConnection(settings)
  res.status(result.ok ? 200 : 400).json(result)
})

app.get('/api/stats', async (req, res) => {
  const settings = readSettings()
  if (!settingsConfigured(settings)) {
    res.status(400).json({
      error: 'Atlassian API is not configured. Open Settings and add your API key.',
    })
    return
  }

  const year = parseYear(req.query.year)
  const team = loadTeam()
  const engineers = team.groups.flatMap((g) =>
    g.engineers.map((e) => ({ uid: e.uid, email: e.email })),
  )
  const counts = await fetchEngineerMonthlyCounts(engineers, year, settings)
  const byUid = Object.fromEntries(counts.map((c) => [c.uid, c]))

  const groups = team.groups.map((group) => {
    const engineers = group.engineers.map((eng) => {
      const c = byUid[eng.uid]
      const bugs = c?.bugs ?? emptyPeriod()
      const rfes = c?.rfes ?? emptyPeriod()
      return {
        ...eng,
        jobTitleShort: jobTitleAcronym(eng.jobTitle),
        bugs,
        rfes,
        total: bugs.total + rfes.total,
        error: c?.error,
      }
    })
    const bugsTotal = engineers.reduce((sum, e) => sum + e.bugs.total, 0)
    const rfesTotal = engineers.reduce((sum, e) => sum + e.rfes.total, 0)
    return {
      ...group,
      engineers,
      bugs: bugsTotal,
      rfes: rfesTotal,
      total: bugsTotal + rfesTotal,
    }
  })

  res.json({
    year,
    fetchedAt: new Date().toISOString(),
    engineerCount: team.engineerCount,
    managerCount: team.managerCount,
    bugs: groups.reduce((s, g) => s + g.bugs, 0),
    rfes: groups.reduce((s, g) => s + g.rfes, 0),
    groups,
  })
})

app.get('/api/analytics', async (req, res) => {
  const settings = readSettings()
  if (!settingsConfigured(settings)) {
    res.status(400).json({
      error: 'Atlassian API is not configured. Open Settings and add your API key.',
    })
    return
  }

  const year = parseYear(req.query.year)
  const quarterRaw = Number(req.query.quarter)
  const quarter = [1, 2, 3, 4].includes(quarterRaw)
    ? quarterRaw
    : Math.floor(new Date().getMonth() / 3) + 1

  try {
    const team = loadTeam()
    const engineers = team.groups.flatMap((g) =>
      g.engineers.map((e) => ({
        uid: e.uid,
        name: e.name,
        email: e.email,
        managerUid: g.managerUid,
        managerName: g.managerName,
      })),
    )
    const analytics = await fetchAnalytics(engineers, year, quarter, settings)
    res.json(analytics)
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : String(err),
    })
  }
})

app.get('/api/opportunities', async (req, res) => {
  const settings = readSettings()
  if (!settingsConfigured(settings)) {
    res.status(400).json({
      error: 'Atlassian API is not configured. Open Settings and add your API key.',
    })
    return
  }

  const minRaw = Number(req.query.minConfidence)
  const minConfidence = Number.isFinite(minRaw) ? Math.max(0, Math.min(100, minRaw)) : 40
  const includeOpenPr =
    req.query.includeOpenPr === '1' ||
    req.query.includeOpenPr === 'true'

  try {
    const team = loadTeam()
    const emails = team.groups.flatMap((g) => g.engineers.map((e) => e.email))
    const opportunities = await fetchOpportunities(
      emails,
      minConfidence,
      { includeOpenPr },
      settings,
    )
    res.json(opportunities)
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : String(err),
    })
  }
})

app.listen(PORT, () => {
  console.log(`API server listening on http://localhost:${PORT}`)
})
