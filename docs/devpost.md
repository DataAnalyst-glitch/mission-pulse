# MissionPulse: Devpost submission text (v7.7.0)

## Project name
MissionPulse

## Tagline
A closed Jira task is not verified evidence. A mission gate clears only when a human has accepted evidence for the current interface revision.

## Category
Apps for Specialized Industries

## Bonus prize target
Best Atlassian MCP

## Links
- GitHub: https://github.com/DataAnalyst-glitch/mission-pulse
- MCP endpoint pattern: `https://mcp.atlassian.com/forge/<appId>`; for this app `https://mcp.atlassian.com/forge/3e9da7b7-dfeb-4f1e-9bbc-9a48c51d6b56`
- Install link: provided in the Devpost submission (not stored in the repository)

---

## Inspiration
Aerospace teams prepare for review gates (SRR, PDR, CDR and so on). Jira can say a task is Done, but not whether the evidence behind it was verified
against the interface (ICD) revision now in force. When a supplier sends a new revision, someone has to work out which evidence is stale and who must
act. MissionPulse keeps that state in Jira and lets people and AI agents ask about it, while leaving every decision to humans.

## What it does
**In Jira (UI Kit):** a Mission Gate project page (Gate Overview, Evidence Matrix, Revision Impact, Review Board, Audit Trail), an evidence panel on
issues, "Set up your mission" onboarding (adopt existing issues as MISSING evidence by label or JQL, gate names from NASA-style or ESA-style templates),
RIDs with owner and due date, a Daily Gate Brief comment, an optional Gate Review Pack page in Confluence, and a **Gate Guard** workflow validator that
refuses the Gate Review issue's move to Done while the gate is BLOCKED.

**Change control:** a supplier revision is first **Proposed** (the baseline does not change). Evidence covering a changed parameter becomes *Impact
assessment required*. An engineer records a **disposition** (re-verify required, or no impact with a rationale); a project admin activates the revision;
only re-verify items get tasks. Accepting evidence needs a rationale, and the submitter cannot accept their own evidence.

**Agent tools, 20 in four tiers**, the same code behind the Rovo agent and the MCP server:
- *Read (11):* `get-gate-status`, `get-missing-evidence`, `get-open-rids`, `get-impact-dispositions`, `get-traceability-gaps`, `get-revision-impact`, `compare-interface-revisions`, `get-mission-risk-summary`, `get-team-impact`, `get-mission-audit-trail`, `get-space-weather`.
- *Analyse (2):* `what-if-activation` (gate now vs after activation, nothing saved), `get-board-questions`.
- *Draft (3):* `draft-rid-reminders`, `suggest-impact-rationale` (labelled "not a disposition"), `draft-board-minutes` (decision line left blank).
- *Confirm-first write (4):* `propose-revision-from-text`, `create-reverification-tasks`, `create-rid-for-gap`, `comment-on-evidence-issue`. A dry run returns the plan and a one-time token (15 minutes, bound to the user and the exact input); the write runs only with that token, once, as that user, and is audited.

No tool accepts evidence, records a disposition, closes a RID or clears a gate.

## How we built it
Atlassian Forge, UI Kit only (no Custom UI), Node.js. `rovo:mcp` exposes the 20 actions to external MCP clients over OAuth; `rovo:agent` and `rovo:skill`
give the same tools to Rovo chat. Pure gate logic lives in `src/core` and is unit-tested; Jira and Confluence calls go through thin wrappers. Mission data
is stored in Jira project and issue properties (no external database). Scopes are the minimum, justified one by one in `docs/decisions.md`. The only
external call is the NOAA space-weather feed (advisory).

## What worked, with evidence (development v7.7.0, Forge demo site, reported by the owner)
- Rovo agent: read, analyse, draft and confirm-first write answers, blocked-state answers, and re-verification task creation after an engineer's REVERIFY_REQUIRED disposition.
- MCP via Claude Code: OAuth sign-in and all 20 tools run, including confirmed writes on the fictional PEGRV project. A real finding from that run (other pending proposals listed by name only, no warning when three proposals changed the same parameter) was fixed in v7.7.0 (D-033).
- Gate Guard blocked a Gate Review issue's move to Done while the gate was BLOCKED.
- "Publish Gate Review Pack" created a Confluence page in a new space ("Gate Reviews") with the mission, gate (CLEARED, 6/6) and evidence matrix with Jira links, labelled SAMPLE DATA - FICTIONAL and "decision by the review board, not MissionPulse". It needs the Confluence install and an existing space.
- "Set up your mission" on a fresh team-managed project adopted 3 labelled issues as MISSING evidence (gate BLOCKED, 0%).
Records: `docs/evidence/`. All 20 tools were run live in Rovo chat on the Forge demo site (project PEGRV, sample data); all 20 also run over MCP from Claude Code (development, PEGRV; `create-reverification-tasks` had nothing to create); all 20 are covered by the 170 unit tests ([docs/evidence/TOOLS.md](evidence/TOOLS.md)). `draft-rid-reminders` found no overdue RIDs, so it drafted nothing; `create-rid-for-gap` created RIDs PEGRV-9 (Rovo) and PEGRV-10 (MCP) after a dry run and confirmation.

## Judge guide: 5-minute path
1. Open **Mission Gate** in a Jira project and load the fictional PEGASUS sample: gate **CLEARED**, 6 of 6 accepted.
2. Revision Impact tab: use sample ICD-POWER-004, then choose Propose revision. The gate stays CLEARED; 4 items need an impact assessment.
3. Ask Rovo chat or an MCP client for the gate status and pending proposals: the answer names the proposal and its 4 items, not an all-clear.
4. Ask what happens if the proposed revision is activated (`what-if-activation`): CLEARED now, BLOCKED after, nothing saved.
5. As engineer and admin: record dispositions, "Approve and activate ICD-POWER-004": the gate turns BLOCKED and only re-verify items get tasks.
Test data: the fictional PEGASUS mission (baseline ICD-POWER-003, gate CDR, EV-001 to EV-006; sample ICD-POWER-004 changes `sensor.fov`, `power.budget_w`, `power.redundancy`).
To connect an MCP client: `claude mcp add --transport http missionpulse <endpoint>`, then `/mcp` and sign in. A site admin must first enable the tools.

## Challenges
`rovo:mcp` is a Preview module and its behaviour for external clients is only partly documented, so we tested with a real client and recorded the results. Rovo actions crashed at first because they need their own entry points (D-030). A pending proposal was invisible to the tools because the gate
deliberately ignores proposals; one shared function now serves the page and the agents (D-031).

## What we learned
Gate rules must be deterministic and the human decision must stay human. The agent drafts, previews and asks for confirmation; it never decides.
Warnings (overlapping proposals, a "from" value that disagrees with the baseline) are advice, not blocks.

## Scope notes
- Production runs v7.7.0; the live checks ran on the development environment. The one-click install link installs the production build; "Install from source" is only for building and running the app yourself in a development environment.
- The sample is fictional and pre-accepted so the demo starts CLEARED; role separation uses two users.
- Space weather is live NOAA data shown as an advisory (unknown is never shown as safe). Team impact uses Jira assignees and components.
- The Daily Gate Brief, Gate Guard when the gate is CLEARED and updating an existing Confluence pack page are covered by unit tests.
- Gate names are "NASA-style / ESA-style" names, and no AI approves gates.

## Built with
Atlassian Forge, Jira, UI Kit, rovo:mcp, rovo:agent, rovo:skill, Node.js, NOAA SWPC API

## License
MIT (see `LICENSE`).
