# Status and verification

Versions, names, and what was checked where. For the product overview see the [README](../README.md).

Category: Apps for Specialized Industries. Also aimed at: Best app with Atlassian MCP, Best Agents - Rovo.

## Version

Atlassian Forge app (Jira, UI Kit) for mission gate readiness. Version **7.7.0, deployed to the production environment** (Forge app, installed directly, not distributed through a marketplace). The one-click install link installs the production build; "Install from source" is only for building and running the app yourself in a development environment. Live checks below ran on the **development** environment.

> **Names used**
> - **MissionPulse** is the app.
> - **mission-pulse** is its technical name on the Atlassian install page and in the Forge developer console. Same app.
> - **Mission Gate** is the Jira project page the app adds (the page is named "Mission Gate").
> - **PEGASUS** is the fictional sample mission loaded by the "Load PEGASUS sample mission" button. SAMPLE DATA, not a real mission.

## Verification (development environment, v7.7.0, Forge demo site)
Verified by the owner on a live site (details in `docs/evidence/`):
- **Rovo agent**: read, analyse, draft and confirm-first write answers, blocked-state answers, and re-verification task creation after an engineer's REVERIFY_REQUIRED disposition ([ROVO_DEMO.md](evidence/ROVO_DEMO.md)).
- **MCP via Claude Code**: OAuth sign-in and all 20 tools run over MCP, including confirmed writes on the fictional PEGRV project ([MCP_DEMO.md](evidence/MCP_DEMO.md)).
- **Gate Guard**: blocked a Gate Review issue's move to Done while the gate was BLOCKED.
- **Onboarding**: "Set up your mission" on a fresh team-managed project adopted 3 labelled issues as MISSING evidence, and the gate showed BLOCKED 0% ([GATE_GUARD_ONBOARDING.md](evidence/GATE_GUARD_ONBOARDING.md)).
- **Publish Gate Review Pack**: created a Confluence page in a new space "Gate Reviews" with the mission, the gate (CLEARED, 6/6), the evidence matrix with Jira links, labelled SAMPLE DATA - FICTIONAL ([CONFLUENCE_DEMO.md](evidence/CONFLUENCE_DEMO.md)). It was also verified on the **production** environment (v3.1.0, v7.7.0 code) on 15 Dec 2026, on one demo site with one space: Review Board > "Publish Gate Review Pack to Confluence" > choose a space > Publish returned "Page created", titled "MissionPulse Gate Review Pack: <mission name>". It needs the app installed in Confluence on the same site and at least one space.

All 20 tools were run live in Rovo chat on the Forge demo site (the last 13 on 16 Dec 2026, project PEGRV, sample data). **All 20 also ran over MCP** from Claude Code (development, PEGRV): `get-gate-status`, `get-missing-evidence`, `get-open-rids`, `get-impact-dispositions`, `get-traceability-gaps`, `get-revision-impact`, `compare-interface-revisions`, `get-mission-risk-summary`, `get-team-impact`, `get-mission-audit-trail`, `get-space-weather`, `what-if-activation`, `get-board-questions`, `draft-rid-reminders`, `suggest-impact-rationale`, `draft-board-minutes`, `create-reverification-tasks` (nothing to create), `create-rid-for-gap`, `comment-on-evidence-issue` and `propose-revision-from-text`. All 20 are covered by the 170 unit tests (`npm test`). `draft-rid-reminders` ran and found no overdue RIDs, so it drafted nothing. `create-rid-for-gap` created RIDs PEGRV-9 (Rovo) and PEGRV-10 (MCP) after a dry run and confirmation. Details: [docs/evidence/TOOLS.md](evidence/TOOLS.md).
