import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const settingsPath = path.join(__dirname, '..', 'data', 'settings.json')

export type AppSettings = {
  jiraBaseUrl: string
  email: string
  apiToken: string
  authMode: 'bearer' | 'basic'
  bugIssueTypes: string
  rfeIssueTypes: string
}

const defaults: AppSettings = {
  jiraBaseUrl: 'https://issues.redhat.com',
  email: '',
  apiToken: '',
  authMode: 'bearer',
  bugIssueTypes: 'Bug',
  rfeIssueTypes: 'Feature Request,RFE',
}

export function readSettings(): AppSettings {
  try {
    if (!fs.existsSync(settingsPath)) return { ...defaults }
    const raw = JSON.parse(fs.readFileSync(settingsPath, 'utf8')) as Partial<AppSettings>
    return { ...defaults, ...raw }
  } catch {
    return { ...defaults }
  }
}

export function writeSettings(partial: Partial<AppSettings>): AppSettings {
  const next = { ...readSettings(), ...partial }
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
  fs.writeFileSync(settingsPath, JSON.stringify(next, null, 2))
  return next
}

export function settingsConfigured(settings: AppSettings = readSettings()): boolean {
  return Boolean(settings.jiraBaseUrl && settings.apiToken)
}

export function publicSettings(settings: AppSettings = readSettings()) {
  return {
    jiraBaseUrl: settings.jiraBaseUrl,
    email: settings.email,
    authMode: settings.authMode,
    bugIssueTypes: settings.bugIssueTypes,
    rfeIssueTypes: settings.rfeIssueTypes,
    hasApiToken: Boolean(settings.apiToken),
    configured: settingsConfigured(settings),
  }
}
