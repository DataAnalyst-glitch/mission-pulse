# How MissionPulse uses Atlassian

Everything below is declared in `manifest.yml`. Scopes and their reasons are in [decisions.md](decisions.md).
"Verified live" is used only where [evidence/](evidence/) records it, as the owner's reported observation on one demo site (development environment).

| Platform piece | Module / API | Why it is used | Status |
|---|---|---|---|
| **Jira** (data) | REST via Forge, scopes `read:jira-work`, `write:jira-work`, `write:project.property:jira` | Evidence, RIDs and re-verification tasks are ordinary Jira issues, so teams keep their own workflow. The mission baseline, ICD revisions and audit log are stored as Jira project properties, which avoids any external database. | Onboarding and the Mission Gate flows verified live on one project; the rest unit-tested |
| **Forge UI Kit** | `jira:projectPage` (Mission Gate, 5 tabs) and `jira:issuePanel` (evidence panel) | The gate view and evidence entry live where the team already works. UI Kit components only, no Custom UI. | Onboarding path verified live |
| **Workflow validator (Gate Guard)** | `jira:workflowValidator` | Refuses the Gate Review issue's move to Done while the gate is BLOCKED, so a ticket cannot be closed past an unresolved gate. It only refuses; it never clears a gate. | Blocked path verified live; allow-when-CLEARED path unit-tested only |
| **Scheduled trigger (daily brief)** | `scheduledTrigger` (interval: day) | Posts one Daily Gate Brief comment per day on the Gate Review issue, so the state is written down without anyone asking. | Unit-tested only, not verified live |
| **Confluence pack** | Confluence REST, scopes `read:space:confluence`, `read:page:confluence`, `write:page:confluence` | "Publish Gate Review Pack" writes one page (mission, gate, evidence matrix with Jira links) for the review board. Needs the Confluence install and an existing space. | Verified on production on 15 Dec 2026 (one demo site, one space): Publish returned "Page created"; also created once on development. Updating an existing page is unit-tested only |
| **Rovo agent** | `rovo:agent` with 20 actions | Lets people ask gate questions in chat. It reads, analyses and drafts, and writes only through confirm-first tools. | All 20 tools exercised live in Rovo, 2 also over MCP; see [TOOLS.md](evidence/TOOLS.md) |
| **rovo:mcp** | `rovo:mcp` exposing the same 20 tools | Lets external MCP clients such as Claude Code use the same tools, with the user's own Jira permissions. A site admin must switch the tools on. Documented by Atlassian as Preview. | Verified live with Claude Code for two tools (`get-gate-status`, `propose-revision-from-text`) |

## Single external egress
The app's only outbound call is to **`services.swpc.noaa.gov`** (`permissions.external.fetch.backend` in `manifest.yml`), to read the NOAA GOES X-ray flare class.
It is shown as an advisory. If the feed is unavailable the app says unknown, not safe. No mission data is sent to it.

## What is not used or claimed
No Teamwork Graph (team impact comes from Jira assignees and components), no live conjunction data, no Marketplace listing, and no compliance claim: gate names are "NASA-style / ESA-style" only.
Deployed to production at v7.7.0. The live verification recorded in `docs/evidence/` was done on the development environment.
