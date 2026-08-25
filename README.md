# Bugs & RFE Dashboard

Counts Bugs and RFEs raised in Jira by each non-manager engineer from `TeamMS.csv`, grouped by manager with collapsible sections.

## Setup

```bash
npm install
npm run dev
```

- Web UI: http://localhost:5173
- API: http://localhost:3001

## Configure Atlassian

1. Open **Settings**
2. Set Jira base URL (default `https://issues.redhat.com`)
3. Paste your Personal Access Token (Bearer) or email + API token (Basic)
4. Click **Test connection**, then **Save settings**
5. Return to **Dashboard** and click **Refresh from Jira**

## Theme

- Header: `#356854` (white text)
- Odd rows: `#ffffff`
- Even rows: `#f6f8f9`

## Data

Non-managers are loaded from `data/team.json` (generated from `TeamMS.csv`). Managers are excluded by job title.

**Local setup (not committed to git):**

```bash
cp data/settings.json.example data/settings.json
cp data/team.json.example data/team.json
# Or place your own TeamMS.csv and generate data/team.json from it
```

Credentials live in `data/settings.json`. Team roster and CSV exports are gitignored so names, emails, and API tokens are never pushed to GitHub.

## Opportunities page

See [docs/opportunities.md](docs/opportunities.md) for the AI confidence scorer, filters, and customization guide.
