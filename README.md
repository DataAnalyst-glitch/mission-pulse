# MissionPulse

Atlassian Forge app (Jira, UI Kit) for mission gate readiness. Version **7.7.0, deployed to the production environment** (Forge app, installed directly, not distributed through a marketplace). The one-click install link installs the production build; "Install from source" is only for building and running the app yourself in a development environment. Live checks below ran on the **development** environment.

Website: https://dataanalyst-glitch.github.io/mission-pulse/ (landing page, 5-minute judge path, demo video)

> **Names used**
> - **MissionPulse** is the app.
> - **mission-pulse** is its technical name on the Atlassian install page and in the Forge developer console. Same app.
> - **Mission Gate** is the Jira project page the app adds (the page is named "Mission Gate").
> - **PEGASUS** is the fictional sample mission loaded by the "Load PEGASUS sample mission" button. SAMPLE DATA, not a real mission.

**A closed Jira task is not verified evidence.** A gate clears only when every evidence item is accepted by a human,
verified against the current interface (ICD) revision, and no RID (Review Item Discrepancy) for the current gate is open.
Humans decide gates; MissionPulse never accepts evidence, records an impact disposition, closes a RID or clears a gate.

![MissionPulse cover: requirement to evidence to gate decision, with the PDR to Launch gate line, Atlassian MCP with 20 tools, Rovo agent and "Human decides"](docs/assets/MissionPulse-cover3d.png)

**Demo video:** <https://youtu.be/ZGbygS0IkJU>
Category: Apps for Specialized Industries. Also aimed at: Best app with Atlassian MCP, Best Agents - Rovo.

## Install (one click)

Install MissionPulse on a Jira Cloud site in one click: [Install MissionPulse](https://developer.atlassian.com/console/install/3e9da7b7-dfeb-4f1e-9bbc-9a48c51d6b56?signature=AYABeOaudidPac5OmPj5tgxYDWgAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB9BYzIuELsWr4ExzHpJ795AAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDOdIiq51OgATzugcMgIBEIA7rHrL00uwvo7%2Fe5PtK1LBWQmf%2BbuJQRUuUL6ZTO5kKJC7jOue%2BbHJRkCljOgLv079OFNauuwQ2E9fLGUAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgGFg6PdomkZW%2FKAA9MqLNUaAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMDQaP5AfkXmpylmfnAgEQgDtEWzvqdAaoV1AP695%2F%2Flf3O%2FyhzWOQ9C3AjvJNmEphel7a7Weop%2Byk%2FLxTlsAZ0tYQ%2BcRjTcaAm116DgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAZvPsMzdmzZBzfxef6rKYOsAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxvi5JeVjUa8XAt9J4CARCAOxdhN%2BdOzZVqNP2vkEkIuBOW9j39XgAmW4jK848WD6L8cIXLg2vFEdvZ4d%2FXH%2Bz0cWnfIcaitp1OmuhWAgAAAAAMAAAQAAAAAAAAAAAAAAAAAFGyOvXeP%2F2P0BquV9EHqQP%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKUordMbzkGxPJl5JQvn2HlzpZNhAgdig4EUFdox6FN5fKZ7Z2SnToxIjGa2uuKqfbuCfLXvS4OnWBRhGCYymr8Q28%3D&product=jira)

The first install asks you to approve the app's scopes. Then open **Mission Gate** in a Jira project, choose **Allow access**, and choose **Load PEGASUS sample mission**.

## Architecture

![MissionPulse architecture](docs/img/architecture.png)

Jira holds the data and the gate is computed from it live; one set of 20 tools serves both the Rovo agent and the MCP server, the only external call is the NOAA space-weather feed, and people make every decision.

## What it does (summary)
When a supplier changes an interface (ICD) revision, MissionPulse shows which evidence is now stale, asks an engineer to assess the impact, and keeps the gate
BLOCKED until a person has accepted current evidence. It adds a Rovo agent and an MCP server over the same 20 tools, a workflow validator, a daily brief and a Confluence pack.
Humans decide every gate; the app never accepts evidence, records a disposition, closes a RID or clears a gate.

## Docs
- [Judge guide (5-minute path)](docs/JUDGE_GUIDE.md)
- [Rovo agent](docs/ROVO_AGENT.md), [MCP](docs/MCP.md) (full procedure: [MCP_CONNECT.md](docs/MCP_CONNECT.md))
- [How MissionPulse uses Atlassian](docs/ATLASSIAN_USAGE.md)
- [All 20 tools with verification status](docs/evidence/TOOLS.md), [evidence records](docs/evidence/)

## Features
- **Mission Gate** project page (5 tabs): Gate Overview, Evidence Matrix, Revision Impact, Review Board, Audit Trail.
- **Set up your mission**: pick a template (gate names only, NASA-style or ESA-style), adopt your existing issues as
  evidence by label or JQL (status MISSING until a person submits real evidence). Or load the fictional PEGASUS sample mission (labelled SAMPLE).
- **Issue panel**: set Requirement ID, Verification method, Subsystem, interface parameters, radiation sensitivity and test window.
- **Change control**: a supplier ICD revision is **Proposed** (the active baseline does not change). Evidence covering a changed parameter becomes **Impact assessment required**; an engineer records a **disposition** (re-verify required, or no impact with a rationale). A project admin approves and activates the revision (**Active**; the previous one becomes **Superseded**). Only re-verify-required items get tasks.
- **Acceptance record**: accepting evidence needs a rationale and stores who/when/baseline/method; the submitter cannot accept their own evidence.
- **Traceability health**: flags evidence without a requirement ID or verification method, accepted against a non-active baseline (not flagged when the item is untouched by later revisions or an engineer recorded NO IMPACT), or accepted without an acceptance record.
- **RIDs**: raise a RID (a Jira issue labelled `RID`) with severity, owner and due date; OVERDUE when open past its due date; the gate stays BLOCKED while one is open. People close RIDs in Jira.
- **Gate Guard** workflow validator (add it to a transition), **Daily Gate Brief** comment, optional **Gate Review Pack** page in Confluence.
- **Live NOAA GOES X-ray flare class** as an advisory only; if it is unavailable the app says unknown, not safe.

## 20 agent tools (Rovo agent and MCP, one implementation)
| Tier | Tools | Effect |
|---|---|---|
| Read (11) | `get-gate-status`, `get-missing-evidence`, `get-open-rids`, `get-impact-dispositions`, `get-traceability-gaps`, `get-revision-impact`, `compare-interface-revisions`, `get-mission-risk-summary`, `get-team-impact`, `get-mission-audit-trail`, `get-space-weather` | nothing written |
| Analyse (2) | `what-if-activation`, `get-board-questions` | nothing written |
| Draft (3) | `draft-rid-reminders`, `suggest-impact-rationale`, `draft-board-minutes` | text only; nothing recorded or sent |
| Confirm-first write (4) | `propose-revision-from-text` (PROPOSED only), `create-reverification-tasks`, `create-rid-for-gap`, `comment-on-evidence-issue` | dry run returns a plan and a one-time token (15 min); executes only with that token; idempotent; audited with the real user; runs as that user |

While a revision is PROPOSED the read tools return `pendingProposal` (D-031), full detail for every further proposal and `overlappingProposals` (D-033), so
they never report "0 awaiting impact assessment" or an all-clear without it. The propose dry run warns (without blocking) about overlapping proposals and a
"from" value that differs from the baseline. No tool accepts evidence, records a disposition, closes a RID or clears a gate.

**MCP endpoint pattern:** `https://mcp.atlassian.com/forge/<appId>`, where `<appId>` is the UUID in `app.id` of `manifest.yml`; for this app
`https://mcp.atlassian.com/forge/3e9da7b7-dfeb-4f1e-9bbc-9a48c51d6b56`. It works only on a site where the app is installed, Rovo is active and a site admin
has switched the tools on (Connected apps > MissionPulse > Tools; off by default). Connect steps: [docs/MCP_CONNECT.md](docs/MCP_CONNECT.md).

## Verification (development environment, v7.7.0, Forge demo site)
Verified by the owner on a live site (details in `docs/evidence/`):
- **Rovo agent**: read, analyse, draft and confirm-first write answers, blocked-state answers, and re-verification task creation after an engineer's REVERIFY_REQUIRED disposition ([ROVO_DEMO.md](docs/evidence/ROVO_DEMO.md)).
- **MCP via Claude Code**: OAuth sign-in and all 20 tools run over MCP, including confirmed writes on the fictional PEGRV project ([MCP_DEMO.md](docs/evidence/MCP_DEMO.md)).
- **Gate Guard**: blocked a Gate Review issue's move to Done while the gate was BLOCKED.
- **Onboarding**: "Set up your mission" on a fresh team-managed project adopted 3 labelled issues as MISSING evidence, and the gate showed BLOCKED 0% ([GATE_GUARD_ONBOARDING.md](docs/evidence/GATE_GUARD_ONBOARDING.md)).
- **Publish Gate Review Pack**: created a Confluence page in a new space "Gate Reviews" with the mission, the gate (CLEARED, 6/6), the evidence matrix with Jira links, labelled SAMPLE DATA - FICTIONAL ([CONFLUENCE_DEMO.md](docs/evidence/CONFLUENCE_DEMO.md)). It was also verified on the **production** environment (v3.1.0, v7.7.0 code) on 15 Dec 2026, on one demo site with one space: Review Board > "Publish Gate Review Pack to Confluence" > choose a space > Publish returned "Page created", titled "MissionPulse Gate Review Pack: <mission name>". It needs the app installed in Confluence on the same site and at least one space.

All 20 tools were run live in Rovo chat on the Forge demo site (the last 13 on 16 Dec 2026, project PEGRV, sample data). **All 20 also ran over MCP** from Claude Code (development, PEGRV): `get-gate-status`, `get-missing-evidence`, `get-open-rids`, `get-impact-dispositions`, `get-traceability-gaps`, `get-revision-impact`, `compare-interface-revisions`, `get-mission-risk-summary`, `get-team-impact`, `get-mission-audit-trail`, `get-space-weather`, `what-if-activation`, `get-board-questions`, `draft-rid-reminders`, `suggest-impact-rationale`, `draft-board-minutes`, `create-reverification-tasks` (nothing to create), `create-rid-for-gap`, `comment-on-evidence-issue` and `propose-revision-from-text`. All 20 are covered by the 170 unit tests (`npm test`). `draft-rid-reminders` ran and found no overdue RIDs, so it drafted nothing. `create-rid-for-gap` created RIDs PEGRV-9 (Rovo) and PEGRV-10 (MCP) after a dry run and confirmation. Details: [docs/evidence/TOOLS.md](docs/evidence/TOOLS.md).

## Install from source (development environment)
1. `npm install`, then `forge deploy --non-interactive -e development`.
2. `forge install -e development --product jira --site <your-site>.atlassian.net` (you run this yourself; the first install asks to approve the scopes). To use "Publish Gate Review Pack", also install on Confluence (a Confluence space must exist to publish into): `forge install -e development --product confluence --site <your-site>.atlassian.net`.
3. In a Jira project open **Mission Gate** and click "Allow access" once.
4. For MCP: a site admin enables the tools (see above). Add the Gate Guard validator to a workflow transition if you want it.

## Judge guide: 5-minute path (needs the app installed as above)
1. **Load data (30 s):** open **Mission Gate** in a Jira project, choose "Load PEGASUS sample mission". Gate Overview shows **CLEARED**, 6 of 6 evidence accepted (fictional, labelled SAMPLE; pre-accepted so the demo starts clear).
2. **Propose a change (1 min):** Revision Impact tab, "Use sample ICD-POWER-004", then "Propose revision". It is **Proposed**: the gate stays CLEARED, but 4 items now show *Impact assessment required*.
3. **Ask an agent (1 min):** in Rovo chat or an MCP client ask "What is the gate status for the mission? List every pending proposal." The answer names the pending proposal and its 4 items instead of an all-clear.
4. **What-if (30 s):** ask "What happens to the gate if we activate the proposed revision?" (`what-if-activation`: CLEARED now, BLOCKED after; nothing saved).
5. **Humans decide (2 min):** an engineer records a disposition per item (re-verify required, or no impact with a rationale); a project admin uses "Approve and activate ICD-POWER-004"; the gate turns **BLOCKED**; only re-verify items get tasks. Evidence can then be accepted only by a person other than its submitter, with a rationale.
6. **Publish (optional, needs the Confluence install):** Review Board tab, "Choose Confluence space", select a space, then "Publish Gate Review Pack to <space>": one Confluence page with the mission, gate, evidence matrix and Jira links.
Optional: ask the agent to propose a revision (dry-run plan, then confirm) and read the warning when proposals overlap.

## Test data
The fictional **PEGASUS** sample: baseline ICD-POWER-003, gate CDR, six evidence items EV-001 to EV-006 (Sensors, GNC, Structures, Power, Thermal, Power) covering `sensor.fov`, `gnc.control_gain`, `dock.clearance_deg`, `power.budget_w`, `thermal.max_c`, `power.redundancy`. Sample revision ICD-POWER-004: `sensor.fov: 60 deg -> 75 deg`, `power.budget_w: 85 -> 92`, `power.redundancy: single string -> hot standby`. `tools/seed-pegasus.mjs` is a dry-run seed helper (needs your own credentials in env vars to apply; none are stored).

## Scope notes
- Production runs v7.7.0; the live checks above ran on the development environment, and publishing the pack was also run on production (15 Dec 2026). The `rovo:mcp` module is documented as Preview, and a site admin switches the MCP tools on.
- Role separation (submitter vs acceptor) uses two users. The sample is pre-accepted and says so in its acceptance record.
- Jira links in agent answers are relative (`/browse/KEY`).
- Baseline parameter values exist once a revision has set them, so the "from" check often answers "unknown parameter".
- Space weather is one NOAA feed shown as an advisory; unknown is never shown as safe. Team impact comes from Jira assignees and components.
- The daily brief and Gate Guard's CLEARED path are covered by unit tests. Updating an existing pack page is covered by unit tests.
- No AI approves a gate. Gate names are "NASA-style / ESA-style" names.

## License
License: MIT, see [LICENSE](LICENSE).

## Develop
`npm install`, `npm test`, `forge lint`, `forge deploy --non-interactive -e development`. Decisions and scopes: [docs/decisions.md](docs/decisions.md). Working rules: [CLAUDE.md](CLAUDE.md). Agent skill text: [skills/missionpulse/SKILL.md](skills/missionpulse/SKILL.md).
