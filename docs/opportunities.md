# Opportunities Page — Build & Customization Guide

This document describes the **Opportunities** page (`/opportunities`, e.g. `http://localhost:5173/opportunities`). It is written so you can rebuild the feature in another stack or extend it in a coding agent without reading the whole repository.

---

## 1. Purpose

The Opportunities page scans **open** Jira Bugs and RFEs reported by engineers on your team, scores each issue for **AI-assisted fix potential**, and presents a filterable, sortable table.

It helps answer:

- Which open issues are good candidates for an AI coding agent?
- Which are documentation fixes vs. other work?
- Which already have an open PR (work in flight)?
- Which may need backporting across releases?

**Important:** The confidence score is a **heuristic**, not ML. It uses regex patterns, issue metadata, and simple rules. You can tune, disable, or extend every rule.

---

## 2. Architecture

```mermaid
flowchart LR
  subgraph browser [Browser]
    UI[OpportunitiesPage.tsx]
    Filters[MultiSelectFilter]
    UI --> Filters
    UI -->|GET /api/opportunities| API
  end

  subgraph server [Express API]
    API[index.ts route]
    Opp[opportunities.ts]
    Jira[jira.ts]
    Settings[settings.ts]
    API --> Opp
    Opp --> Jira
    Opp --> Settings
  end

  subgraph external [Atlassian]
    Search[/rest/api/3/search/jql]
    DevStatus[/rest/dev-status/1.0/issue/summary]
    Opp --> Search
    Opp --> DevStatus
  end

  Team[data/team.json]
  API --> Team
```

| Layer | File | Role |
|-------|------|------|
| Route | `server/index.ts` | `GET /api/opportunities` — loads team emails, calls scorer |
| Scoring & Jira fetch | `server/opportunities.ts` | Fetch issues, PR status, score, filter, sort |
| Jira helpers | `server/jira.ts` | `getReporterClause`, `getIssueTypeJql`, `searchJqlIssues` |
| Settings | `server/settings.ts` | Jira URL, token, bug/RFE issue type names |
| Team roster | `data/team.json` | Engineers grouped by manager (email list for JQL) |
| UI | `src/pages/OpportunitiesPage.tsx` | Table, filters, sort, refresh |
| Filter widget | `src/components/MultiSelectFilter.tsx` | Reusable multi-select dropdown |
| Types | `src/api.ts` | `Opportunity`, `OpportunitiesResponse` |

---

## 3. API Contract

### `GET /api/opportunities`

**Query parameters**

| Param | Default | Description |
|-------|---------|-------------|
| `minConfidence` | `40` | Minimum score (0–100). Issues below this are excluded server-side. |
| `includeOpenPr` | `false` | `1` or `true` includes issues with open PRs in the response. The UI always sends `includeOpenPr=1` so users can filter PRs client-side. |

**Prerequisites:** Jira API configured in Settings (`data/settings.json`).

**Response shape**

```json
{
  "fetchedAt": "2026-08-12T10:30:00.000Z",
  "scanned": 842,
  "returned": 156,
  "minConfidence": 40,
  "excludedOpenPr": 23,
  "opportunities": [ /* Opportunity[] */ ]
}
```

**`Opportunity` object**

| Field | Type | Description |
|-------|------|-------------|
| `key` | string | Jira issue key |
| `url` | string | Browse URL |
| `issueType` | string | e.g. Bug, RFE |
| `summary` | string | Issue title |
| `product` | string | Jira project name |
| `components` | string[] | Component names |
| `priority` | string | Priority name |
| `status` | string | Status name |
| `labels` | string[] | Labels |
| `reporterName` | string | Reporter display name |
| `reporterEmail` | string | Reporter email |
| `created` | string | ISO created timestamp |
| `ageDays` | number | Days since created |
| `confidence` | number | 5–98 score |
| `confidenceLabel` | `'High' \| 'Medium' \| 'Low'` | Band from score |
| `reasons` | string[] | Human-readable bullets for UI (max ~4 shown) |
| `signals.positive` | string[] | All matched positive reasons |
| `signals.negative` | string[] | All matched negative reasons |
| `requiresBackport` | boolean | Backport heuristics fired |
| `backportDetails` | string | Why backport was detected |
| `hasOpenPr` | boolean | Open PR linked in Jira dev-status |
| `prCount` | number | PR count from dev-status |
| `prState` | string \| null | e.g. OPEN, MERGED |
| `idealCandidate` | boolean | `!hasOpenPr` |
| `category` | `'Documentation' \| 'Other'` | Docs classification |
| `categoryReason` | string | Why category was chosen |

---

## 4. Data Collection (before scoring)

### 4.1 Who is scanned?

All engineer emails from `data/team.json` (non-manager engineers under each manager).

### 4.2 JQL

Two parallel searches (bugs + RFEs), then dedupe by issue key:

```
reporter in ("eng1@...", "eng2@...") AND type = "Bug" AND statusCategory != Done ORDER BY updated DESC
reporter in (...) AND type in ("Feature Request", "RFE") AND statusCategory != Done ORDER BY updated DESC
```

Issue types come from Settings:

- `bugIssueTypes` — default `Bug`
- `rfeIssueTypes` — default `Feature Request,RFE`

### 4.3 Jira fields requested

`summary`, `created`, `status`, `issuetype`, `reporter`, `assignee`, `project`, `components`, `priority`, `labels`, `description`, `versions`, `fixVersions`, `issuelinks`

### 4.4 Description parsing

Jira Cloud descriptions are ADF (Atlassian Document Format). `adfToText()` walks the tree and concatenates text nodes into a plain string used for pattern matching.

### 4.5 PR status (per issue)

`GET {jiraBase}/rest/dev-status/1.0/issue/summary?issueId={id}`

- `hasOpenPr` = `pullrequest.overall.open === true` and `count > 0`
- Fetched with concurrency limit of 10 to avoid rate limits

### 4.6 Pagination limits

- Up to **8 pages** × 100 issues per bug/RFE query (max ~800 per type before dedupe)
- Adjust `maxPages` in `fetchOpenIssues()` if your team has more open issues

---

## 5. Confidence Score — Full Definition

The score estimates how suitable an issue is for an **AI coding agent** to implement a fix locally (docs typo, small config change, clear bug with stack trace, etc.). It is **not** a probability of success.

### 5.1 Overview formula

```
score = BASE
      + sum(positive pattern weights that match)
      - sum(negative pattern weights that match)
      + issue type adjustment
      + component scope adjustment
      + description length adjustment
      + structured bug fields bonus
      + unassigned bonus
      - backport penalty (if detected)
      - open PR penalty (large) OR prior PR penalty (small)
score = clamp(round(score), 5, 98)
```

**Base score:** `42`

**Text blob for pattern matching:**

```
summary + "\n" + descriptionText + "\n" + labels.join(" ") + "\n" + components.join(" ")
```

Patterns use JavaScript `RegExp` with word boundaries where noted (`\b`).

### 5.2 Confidence labels

| Score | Label |
|-------|-------|
| ≥ 70 | **High** |
| 45–69 | **Medium** |
| &lt; 45 | **Low** |

(UI also applies `minConfidence` slider 0–90, step 5, default 40.)

### 5.3 Positive patterns (`POSITIVE_PATTERNS`)

Each row: if regex matches blob → add `weight` and append `reason` to `signals.positive`.

| Regex (summary) | Weight | Reason shown |
|-----------------|--------|--------------|
| typo, spelling, grammar, wording, documentation, docs, readme, comment | +18 | Looks like docs/text correction |
| ui text, label, tooltip, message, error message, log message | +14 | UI/message text change candidate |
| yaml, json, config, manifest, helm, template | +12 | Config/manifest oriented |
| unit test, test case, assertion, mock | +10 | Test-related work |
| steps to reproduce, reproducible, how to reproduce | +10 | Clear reproduction signals |
| stack trace, traceback, exception, nullpointer, npe | +10 | Concrete error/stack trace present |
| script, automation, ci, github action, pipeline | +8 | Script/automation scoped |
| validation, regex, parsing, parser, format | +8 | Parsing/validation scoped |
| good.first.issue, easyfix, ai-friendly, doc-fix | +16 | Explicit easy/AI-friendly signal |

**Note:** Multiple patterns can match; weights stack.

### 5.4 Negative patterns (`NEGATIVE_PATTERNS`)

Each row: if regex matches blob → subtract `weight` and append `reason` to `signals.negative`.

| Regex (summary) | Weight | Reason shown |
|-----------------|--------|--------------|
| kernel, firmware, hardware, bios, driver, nic, gpu | −22 | Hardware/kernel complexity |
| race condition, deadlock, memory leak, segfault, panic | −18 | Hard concurrency/memory issue |
| cve, security advisory, exploit, privilege escalation | −16 | Security-sensitive |
| customer environment, cannot reproduce, intermittent, flaky | −14 | Environment-dependent / hard to reproduce |
| architecture, redesign, epic, roadmap, multi-year | −16 | Broad design/roadmap scope |
| networking, ovn, ovn-kubernetes, sdn, bgp, iptables | −10 | Deep networking domain |
| storage, ceph, csi, filesystem, xfs, ext4 | −10 | Deep storage domain |
| performance, throughput, latency, scale test | −8 | Performance investigation heavy |

### 5.5 Issue type adjustment

| Condition | Δ | Reason |
|-----------|---|--------|
| `issueType` contains `"bug"` (case-insensitive) | +6 | Bug reports are often more AI-actionable than broad RFEs |
| Otherwise (RFE / feature) | −4 | RFE/feature work is often broader than a localized fix |

### 5.6 Component scope

| `components.length` | Δ | Reason |
|---------------------|---|--------|
| 1 | +6 | Single component scope |
| &gt; 2 | −8 | Touches multiple components |
| 0 or 2 | 0 | No adjustment |

### 5.7 Description length (`descriptionText.length`)

| Length | Δ | Reason |
|--------|---|--------|
| 180–4000 chars | +6 | Description has usable detail |
| &lt; 80 chars | −10 | Thin description / limited context |
| &gt; 8000 chars | −6 | Very long description may hide the actionable part |
| 80–179 or 4001–8000 | 0 | No adjustment |

### 5.8 Structured bug fields

| Condition | Δ | Reason |
|-----------|---|--------|
| Blob matches `expected result`, `actual result`, or `workaround` | +6 | Structured expected/actual details |

### 5.9 Assignee

| Condition | Δ | Reason |
|-----------|---|--------|
| No assignee | +3 | Currently unassigned — open for AI-assisted triage/fix |
| Has assignee | 0 | — |

### 5.10 Backport penalty

Uses `detectBackport()` (see §6). If `required`:

- **Δ score:** −8
- **Reason:** `Requires backporting — {details}`

Backport detection does **not** block the issue from the list; it only lowers score and shows a flag.

### 5.11 Pull request penalties

| Condition | Δ | Reason |
|-----------|---|--------|
| `hasOpenPr` | −45 | Open PR already exists — not an ideal candidate |
| `prCount > 0` and `prState` matches merged/declined/closed | −4 | Prior PR activity — verify if remaining work is still needed |
| No PR / only open without prior closed | 0 or open penalty only | — |

**`idealCandidate`** = `!hasOpenPr` (used when `includeOpenPr` is false on the API).

### 5.12 Server-side filtering and sort

After scoring:

1. `confidence >= minConfidence`
2. If `includeOpenPr` is false: only `idealCandidate` issues
3. Sort: **Documentation** category first, then **confidence** descending, then key ascending

### 5.13 UI “Why” column

Built in `scoreIssue()` as `reasons`:

1. Category line (`· Category: Documentation — …` or `· Category: Other`)
2. Backport warning if applicable (`! Requires backporting: …`)
3. Open PR warning if applicable
4. Up to **3** positive signals as `+ …`
5. Up to **2** negative signals as `− …` (excluding duplicate backport/open PR lines)

Full lists remain in `signals.positive` and `signals.negative` for debugging or future UI.

### 5.14 Worked example

Issue: Bug, summary *"Fix typo in README installation docs"*, description ~500 chars, single component `documentation`, unassigned, no PR, no backport.

| Step | Calculation |
|------|-------------|
| Base | 42 |
| Positive: docs/readme (+18), typo in positive set via docs pattern | +18 (typo pattern may also match +18 if both fire) |
| Issue type Bug | +6 |
| Single component | +6 |
| Description 180–4000 | +6 |
| Unassigned | +3 |
| **Subtotal** | ~79–97 depending on overlapping patterns |
| Clamp | min 98 → e.g. **85–98 High** |

Issue: RFE, kernel driver race condition, open PR, backport labels.

| Step | Calculation |
|------|-------------|
| Base | 42 |
| Negative: kernel (−22), race condition (−18) | −40 |
| RFE | −4 |
| Open PR | −45 |
| Backport | −8 |
| **Subtotal** | negative → clamp to **5 Low** |

---

## 6. Backport Detection (`detectBackport`)

Independent of score magnitude except for the −8 penalty. `requiresBackport = true` if **any** signal fires:

| Signal | Rule |
|--------|------|
| Labels | Match `/backport|needs-backport|jlp-release-|z-stream|zstream/i` |
| Affected versions | `affectedVersions.length >= 2` |
| Text | Summary, description, or link text contains `backport`, `backporting`, etc. |
| Issue links | Link summaries match `/backport|cloned|clone/i` |

`backportDetails` joins all reasons with ` · `.

---

## 7. Documentation Classification (`classifyCategory`)

**Does not change the numeric score** (only category, sort order, and reasons). `Documentation` if **any** rule matches:

| Rule | Examples |
|------|----------|
| Project/key | `OSDOCS-*` keys, product contains `OSDOCS` or `documentation` |
| Components | `docs`, `documentation`, `openshift-docs`, `readme`, etc. |
| Labels | `doc-fix`, `doc-release`, `typo`, etc. |
| Summary/description | documentation bug, incorrect docs, man page, release notes, etc. |
| Typo + docs context | typo/spelling AND doc/docs/guide/readme in same blob |

Otherwise: `Other`.

---

## 8. Frontend Behavior

### 8.1 Load flow

1. On mount: `GET /api/settings` — if configured, `GET /api/opportunities?minConfidence=40&includeOpenPr=1`
2. **Refresh** re-fetches with current slider value
3. Filters re-seed when `fetchedAt` changes (new scan), defaulting Open PR to `No` + `Prior` (excludes open PRs from view)

### 8.2 Multi-select filters

| Filter | Values | Logic |
|--------|--------|-------|
| Category | Documentation, Other | Exact match |
| Type | Issue types from data | Exact match |
| Product | Projects | Exact match |
| Component | Components or `—` if empty | Any component matches |
| Backport | Required, No | From `requiresBackport` |
| Open PR | Yes, Prior, No | Yes = open PR; Prior = `prCount > 0` without open; No = none |
| Priority | From data + Unset | Exact match |
| Status | From data | Exact match |
| Age | 0-30d, 31-90d, 91-180d, 181-365d, 365d+ | Bucket from `ageDays` |

**Selection semantics:** Empty selection = show **nothing**. “All” = select every option (or use All button in dropdown).

### 8.3 Sorting

Click column headers. Default: confidence descending. Toggling same column flips asc/desc. New column: confidence/age default desc; others default asc.

### 8.4 Summary chips

Counts after client filters: Shown, Documentation, Other, High/Medium/Low confidence, Needs backport, Open PRs in scan.

### 8.5 Visual cues

- Rows with open PR: `row-not-ideal` class
- Confidence pills: `conf-high`, `conf-medium`, `conf-low`
- Category pills: `flag-docs`, `flag-other`

---

## 9. Customizing the Scorer

All customization lives primarily in **`server/opportunities.ts`**. No UI change is required unless you add new fields.

### 9.1 Add a new scoring rule

**Option A — New regex pattern (recommended for text signals)**

Add to `POSITIVE_PATTERNS` or `NEGATIVE_PATTERNS`:

```typescript
const POSITIVE_PATTERNS = [
  // ... existing ...
  {
    re: /\b(my team keyword|another signal)\b/i,
    weight: 12,
    reason: 'My custom positive signal',
  },
]
```

**Option B — Metadata rule in `scoreIssue()`**

```typescript
if (issue.priority === 'Minor') {
  score += 5
  positive.push('Low priority — good for incremental AI fix')
}
```

**Option C — New Jira field**

1. Add field name to `fields` array in `fetchOpenIssues`
2. Parse in the search loop into `RichIssue`
3. Use in `scoreIssue()`

### 9.2 Ignore / disable a rule

| What to disable | How |
|-----------------|-----|
| Single positive/negative pattern | Remove or comment out that entry in `POSITIVE_PATTERNS` / `NEGATIVE_PATTERNS` |
| Issue type adjustment | Comment out the bug/RFE block in `scoreIssue()` |
| Component scope | Comment out the `components.length` block |
| Description length | Comment out the `descLen` block |
| Unassigned bonus | Comment out `!issue.assigneeName` block |
| Backport penalty | Comment out `if (backport.required) { score -= 8 ... }` or make `detectBackport` always return `required: false` |
| Open PR penalty | Comment out the `hasOpenPr` / prior PR blocks; set `idealCandidate = true` always if needed |
| Entire pattern lists | Replace loops with no-ops or filter arrays |

**Soft-disable via config (suggested extension):**

```typescript
// Example: opportunities-config.json
{
  "disabledRules": ["openPrPenalty", "negativeNetworking"],
  "customPositive": [
    { "pattern": "helm chart", "weight": 10, "reason": "Helm chart fix" }
  ],
  "baseScore": 42,
  "labels": { "high": 70, "medium": 45 }
}
```

Load in `scoreIssue()` and skip disabled rule IDs. This is not implemented today but is the cleanest path for non-developer tuning.

### 9.3 Change thresholds

| Threshold | Location | Current |
|-----------|----------|---------|
| High / Medium / Low | `confidenceLabel()` | 70 / 45 |
| Score clamp | end of `scoreIssue()` | 5–98 |
| Default min confidence | API + UI | 40 |
| Backport penalty | `scoreIssue()` | −8 |
| Open PR penalty | `scoreIssue()` | −45 |
| Prior PR penalty | `scoreIssue()` | −4 |

### 9.4 Change who gets scanned

- Edit `data/team.json` or the CSV source
- Or change `server/index.ts` to pass a different email list (e.g. single team, include managers)

### 9.5 Change issue scope

- Settings page: bug/RFE issue type strings
- JQL in `fetchOpenIssues`: e.g. add `AND priority = Minor` or restrict projects

---

## 10. Rebuild Checklist (for a coding agent)

Use this as a prompt or task list:

1. **Settings:** Jira base URL, API token (Bearer or Basic), bug/RFE type names.
2. **Team roster:** List of reporter emails.
3. **Backend endpoint:** Accept `minConfidence`, `includeOpenPr`; return `OpportunitiesResponse`.
4. **Jira search:** POST `/rest/api/3/search/jql` with reporter + type + open status; paginate.
5. **Enrichment:** ADF → text; dev-status API for PRs; parse versions and links.
6. **Scorer:** Implement §5 formulas or import this repo’s `scoreIssue` logic.
7. **Classifiers:** `detectBackport`, `classifyCategory` (optional but used in UI).
8. **Frontend:** Table + min-confidence slider + refresh; multi-select filters; sortable columns.
9. **Defaults:** `includeOpenPr=1` on fetch, client filter excludes open PRs by default.
10. **Test:** One known docs typo bug (expect High), one kernel/epic with open PR (expect Low + filtered).

---

## 11. Source Code References

| Logic | File | Function / constant |
|-------|------|---------------------|
| Positive patterns | `server/opportunities.ts` | `POSITIVE_PATTERNS` |
| Negative patterns | `server/opportunities.ts` | `NEGATIVE_PATTERNS` |
| Main scorer | `server/opportunities.ts` | `scoreIssue()` |
| Backport | `server/opportunities.ts` | `detectBackport()` |
| Category | `server/opportunities.ts` | `classifyCategory()` |
| Fetch + PR | `server/opportunities.ts` | `fetchOpenIssues()`, `fetchPrStatus()` |
| API route | `server/index.ts` | `app.get('/api/opportunities')` |
| UI page | `src/pages/OpportunitiesPage.tsx` | `OpportunitiesPage` |

---

## 12. Limitations & Caveats

- **Heuristic bias:** Regex lists reflect OpenShift / enterprise Linux support patterns; adapt for your domain.
- **Reporter-only:** Issues filed by others on behalf of engineers are missed.
- **Pagination:** Very large open backlogs may be truncated by `maxPages`.
- **PR API:** Dev-status may be empty if GitHub/GitLab integration is not configured in Jira.
- **No LLM:** Score does not read code repos or run agents; it only reads Jira fields.
- **Category vs score:** Documentation issues are sorted first but not automatically scored higher.

---

## 13. Quick Prompt for Another Coding Agent

Copy and adapt:

> Build an “Opportunities” page that fetches open Bugs/RFEs from Jira for a list of reporter emails, enriches each issue with PR status via `/rest/dev-status/1.0/issue/summary`, and scores AI-fix potential using a weighted heuristic: base 42, positive/negative regex patterns on summary+description+labels+components, adjustments for bug vs RFE, component count, description length, unassigned, backport (−8), open PR (−45). Clamp 5–98. Labels: High ≥70, Medium ≥45. Classify Documentation vs Other via project/components/labels/text. API: GET `/api/opportunities?minConfidence=40&includeOpenPr=1`. UI: sortable table, multi-select filters (category, type, product, component, backport, open PR, priority, status, age buckets), min-confidence slider. Allow extending `POSITIVE_PATTERNS` / `NEGATIVE_PATTERNS` and commenting out rules in `scoreIssue`. See `docs/opportunities.md` in the JIRA repo for full pattern tables.

---

*Last aligned with codebase: Opportunities scoring in `server/opportunities.ts`, UI in `src/pages/OpportunitiesPage.tsx`.*
