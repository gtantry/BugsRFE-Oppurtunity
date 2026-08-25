import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { apiGet, apiSend, type SettingsResponse } from '../api'

type FormState = {
  jiraBaseUrl: string
  email: string
  apiToken: string
  authMode: 'bearer' | 'basic'
  bugIssueTypes: string
  rfeIssueTypes: string
}

const empty: FormState = {
  jiraBaseUrl: 'https://issues.redhat.com',
  email: '',
  apiToken: '',
  authMode: 'bearer',
  bugIssueTypes: 'Bug',
  rfeIssueTypes: 'Feature Request,RFE',
}

export function SettingsPage() {
  const [form, setForm] = useState<FormState>(empty)
  const [hasApiToken, setHasApiToken] = useState(false)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void (async () => {
      try {
        const s = await apiGet<SettingsResponse>('/api/settings')
        setForm({
          jiraBaseUrl: s.jiraBaseUrl,
          email: s.email,
          apiToken: '',
          authMode: s.authMode,
          bugIssueTypes: s.bugIssueTypes,
          rfeIssueTypes: s.rfeIssueTypes,
        })
        setHasApiToken(s.hasApiToken)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    })()
  }, [])

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }))
  }

  async function onSave(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    setMessage(null)
    setError(null)
    try {
      const saved = await apiSend<SettingsResponse>('/api/settings', 'PUT', form)
      setHasApiToken(saved.hasApiToken)
      setForm((prev) => ({ ...prev, apiToken: '' }))
      setMessage('Settings saved.')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  async function onTest() {
    setTesting(true)
    setMessage(null)
    setError(null)
    try {
      if (form.apiToken || form.jiraBaseUrl || form.email || form.authMode) {
        await apiSend('/api/settings', 'PUT', form)
        setForm((prev) => ({ ...prev, apiToken: '' }))
        setHasApiToken(true)
      }
      const result = await apiSend<{ ok: boolean; displayName?: string; error?: string }>(
        '/api/settings/test',
        'POST',
      )
      setMessage(`Connected as ${result.displayName || 'Jira user'}.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="page">
      <h2 style={{ marginTop: 0 }}>Atlassian / Jira Settings</h2>
      <p className="muted">
        Store your API credentials locally. For Red Hat Jira (`issues.redhat.com`), create a Personal
        Access Token and use Bearer auth. For Jira Cloud, use email + API token with Basic auth.
      </p>

      {message && <div className="success-banner">{message}</div>}
      {error && <div className="error-banner">{error}</div>}

      <form className="panel form" onSubmit={onSave}>
        <div className="form-row">
          <label htmlFor="jiraBaseUrl">Jira base URL</label>
          <input
            id="jiraBaseUrl"
            value={form.jiraBaseUrl}
            onChange={(e) => update('jiraBaseUrl', e.target.value)}
            placeholder="https://issues.redhat.com"
            required
          />
        </div>

        <div className="form-row">
          <label htmlFor="authMode">Auth mode</label>
          <select
            id="authMode"
            value={form.authMode}
            onChange={(e) => update('authMode', e.target.value as 'bearer' | 'basic')}
          >
            <option value="bearer">Bearer (Personal Access Token)</option>
            <option value="basic">Basic (email + API token)</option>
          </select>
        </div>

        {form.authMode === 'basic' && (
          <div className="form-row">
            <label htmlFor="email">Email</label>
            <input
              id="email"
              type="email"
              value={form.email}
              onChange={(e) => update('email', e.target.value)}
              placeholder="you@redhat.com"
            />
          </div>
        )}

        <div className="form-row">
          <label htmlFor="apiToken">API key / token</label>
          <input
            id="apiToken"
            type="password"
            value={form.apiToken}
            onChange={(e) => update('apiToken', e.target.value)}
            placeholder={hasApiToken ? '••••••••  (leave blank to keep current)' : 'Paste API token'}
            autoComplete="off"
          />
          <span className="hint">
            {hasApiToken
              ? 'A token is already saved. Enter a new one only if you want to replace it.'
              : 'Required to load Bugs and RFE counts from Jira.'}
          </span>
        </div>

        <div className="form-row">
          <label htmlFor="bugIssueTypes">Bug issue types</label>
          <input
            id="bugIssueTypes"
            value={form.bugIssueTypes}
            onChange={(e) => update('bugIssueTypes', e.target.value)}
          />
          <span className="hint">Comma-separated Jira issue type names.</span>
        </div>

        <div className="form-row">
          <label htmlFor="rfeIssueTypes">RFE issue types</label>
          <input
            id="rfeIssueTypes"
            value={form.rfeIssueTypes}
            onChange={(e) => update('rfeIssueTypes', e.target.value)}
          />
          <span className="hint">Comma-separated. Defaults cover Feature Request and RFE.</span>
        </div>

        <div className="form-actions">
          <button type="submit" className="btn" disabled={saving}>
            {saving ? 'Saving…' : 'Save settings'}
          </button>
          <button type="button" className="btn secondary" onClick={() => void onTest()} disabled={testing}>
            {testing ? 'Testing…' : 'Test connection'}
          </button>
        </div>
      </form>
    </div>
  )
}
