# Agent and MCP tools (20)

Source of the list: `manifest.yml` (`action`, `rovo:agent` `actions`, `rovo:mcp` `tools`; the handlers are in `src/index.js`). One implementation serves both the Rovo agent and MCP.
Tiers follow `README.md`. **Verification status is taken only from `docs/evidence/` (`ROVO_DEMO.md`, `MCP_DEMO.md`)**, which record the owner's reported observations on one Forge demo site, development environment, not an independent audit.

"Exposed" means declared in the manifest. It does not mean verified: an MCP client only sees the tools if a site admin switches them on (see `docs/MCP_CONNECT.md`).

### Read (11)

| Tool | Purpose | What it does | Why it exists | Rovo agent | MCP | Verification (docs/evidence only) |
|---|---|---|---|---|---|---|
| `get-gate-status` | Says whether the gate is BLOCKED or CLEARED, why, the next actions, and any pending proposal. | Returns the gate state (BLOCKED or CLEARED), the reason, the top next actions, open RIDs, any pending proposal and a board-summary draft, with a timestamp. | A board needs one honest answer to "can this gate clear, and what is in the way?", and it must never show an all-clear while a proposal is pending. | yes | yes | **Verified live**: over MCP from Claude Code (v7.6.0 and v7.7.0, `MCP_DEMO.md` 0 and 0b); Rovo chat pending-proposal answer (`ROVO_DEMO.md`). |
| `get-missing-evidence` | Lists evidence still missing, plus queues awaiting impact assessment, re-verification or your review. | Returns evidence that is missing or not yet accepted, in queues: awaiting impact assessment, awaiting re-verification, awaiting your review, and items you cannot review. | Each role needs its own to-do list, and the role-separation rule (no reviewing your own work) has to be visible. | yes | yes | Unit-tested only. A related Rovo question ("which items await ...") passed, but the evidence file does not name this tool. |
| `get-open-rids` | Lists open and overdue RIDs with owner, severity and due date. | Returns the open RIDs and the overdue ones with severity, owner and due date. | An open RID keeps the gate BLOCKED, so the board must see who owes what and by when. | yes | yes | Unit-tested only. A related Rovo question (open and overdue RIDs) passed, but the file does not name this tool. |
| `get-impact-dispositions` | Shows which engineer recorded which disposition, and why. | Returns the impact dispositions engineers recorded (re-verify required, or no impact) with their rationale and author. | Decisions about changed evidence need an audit-friendly record of who decided what and why. | yes | yes | Unit-tested only. |
| `get-traceability-gaps` | Lists evidence missing a requirement ID, a verification method or an acceptance record. | Returns evidence that lacks a requirement ID or verification method, was accepted against a non-active baseline, or has no acceptance record. | Gaps in the chain from requirement to evidence are what a reviewer should find before the board does. | yes | yes | Unit-tested only. |
| `get-revision-impact` | Shows what a registered or proposed revision changes and which evidence it affects. | Returns a revision's state, its parameter changes, the affected evidence with Jira keys, and who must act; for an unregistered revision it can preview from text without saving. | When a supplier changes an interface, the team needs to see at once which evidence that touches. | yes | yes | Unit-tested only. A related Rovo question (what changed in a revision) is described, but the file does not name this tool as verified. |
| `compare-interface-revisions` | Compares two registered interface revisions parameter by parameter. | Returns the parameter-by-parameter differences between two registered interface revisions. | Reviewers need to see exactly what moved between revisions, not only that something did. | yes | yes | Unit-tested only. |
| `get-mission-risk-summary` | Summarises mission risk from gate, evidence and RID data. | Returns a summary of mission risk built from gate state, evidence status and RID data. | The chair needs a short overall picture before diving into items. | yes | yes | Unit-tested only. |
| `get-team-impact` | Shows who is affected by open evidence, from Jira assignees and components. | Returns who is affected by the open evidence, grouped from Jira assignees and components. | Work is only done when the right people know it is theirs; this avoids hunting for owners. | yes | yes | Unit-tested only. |
| `get-mission-audit-trail` | Shows the recorded history of decisions and changes. | Returns the recorded history of changes and decisions, including the acting user. | A review depends on knowing who did what and when. | yes | yes | Unit-tested only. |
| `get-space-weather` | Shows the NOAA GOES X-ray flare class as an advisory; UNAVAILABLE means unknown, not safe. | Returns the latest NOAA GOES X-ray flare class as an advisory; if the feed is unavailable it says UNAVAILABLE. | Radiation-sensitive test windows can care about space weather, and "unknown" must never be read as "safe". | yes | yes | Unit-tested only. (A NOAA value appeared inside a live `get-gate-status` result, but this tool was not called on its own.) |

### Analyse (2)

| Tool | Purpose | What it does | Why it exists | Rovo agent | MCP | Verification (docs/evidence only) |
|---|---|---|---|---|---|---|
| `what-if-activation` | Previews the gate before and after activating the proposed revision; saves nothing. | Previews the gate now and after activating the proposed revision, and which items would change status; saves nothing. | Teams should see the consequence of activating a revision before a person commits to it. | yes | yes | **Verified live in Rovo chat** (v7.6.0: CLEARED to BLOCKED preview). Not recorded over MCP. |
| `get-board-questions` | Ranks the questions the review board is likely to ask. | Returns a ranked list of questions the review board is likely to ask, drawn from the current gate data, including any pending proposal. | It helps the team prepare for the review from facts instead of guesses. | yes | yes | **Verified live in Rovo chat** (v7.6.0: ranked questions). Not recorded over MCP. |

### Draft (3)

| Tool | Purpose | What it does | Why it exists | Rovo agent | MCP | Verification (docs/evidence only) |
|---|---|---|---|---|---|---|
| `draft-rid-reminders` | Drafts reminder text for overdue RIDs; nothing is sent. | Drafts reminder text for overdue RIDs; nothing is sent or recorded. | It saves writing chasers while keeping the human in charge of sending them. | yes | yes | Unit-tested only (named as not individually recorded in Rovo). |
| `suggest-impact-rationale` | Suggests rationale text for an engineer, labelled as not a disposition; nothing is recorded. | Drafts suggested rationale text for each item awaiting assessment, labelled as a suggestion and not a disposition; nothing is recorded. | Engineers get a starting point, but the disposition itself stays a human decision. | yes | yes | **Verified live in Rovo chat** (v7.6.0: suggestions labelled "not a disposition"). Not recorded over MCP. |
| `draft-board-minutes` | Drafts board minutes with the decision lines left blank. | Drafts board minutes from the gate data with the decision lines left blank; nothing is recorded or sent. | Minutes are tedious to assemble, but the decisions must be written by the board. | yes | yes | Unit-tested only (named as not individually recorded in Rovo). |

### Confirm-first write (4)

| Tool | Purpose | What it does | Why it exists | Rovo agent | MCP | Verification (docs/evidence only) |
|---|---|---|---|---|---|---|
| `propose-revision-from-text` | Creates a PROPOSED revision from text, after a dry-run plan and a one-time token. | Creates a PROPOSED interface revision from pasted change text. A dry run first returns a plan, warnings and a one-time token; the write happens only with that token. | Supplier changes arrive as text; proposing is safe because it changes no baseline and no evidence status until people assess and activate. | yes | yes | **Verified live**: Rovo chat (v7.6.0: dry run, two confirmations, ICD-POWER-005 created as PROPOSED) and MCP from Claude Code (dry run, then confirmed write, outcome PROPOSED). The live content of the v7.7.0 overlap and "from" warnings is not recorded. |
| `create-reverification-tasks` | Creates Jira tasks only for items an engineer marked REVERIFY_REQUIRED, after a dry run and token. | Creates one Jira task for each item an engineer marked REVERIFY_REQUIRED, after a dry run and token; it is idempotent. | Re-verification work should start only when an engineer decided it is needed, and never twice. | yes | yes | **Verified live in Rovo chat** (v7.7.0: 1 task created only after an engineer's REVERIFY_REQUIRED disposition). Not recorded over MCP. |
| `create-rid-for-gap` | Raises a RID for a traceability gap, after a dry run and token; the RID blocks the gate until a person closes it. | Raises a RID (a labelled Jira issue) for a traceability gap, after a dry run and token; the RID keeps the gate BLOCKED until a person closes it. | A found gap should become a tracked item with an owner instead of staying in a chat. | yes | yes | Unit-tested only (named as not individually recorded in Rovo). |
| `comment-on-evidence-issue` | Posts a comment on an evidence issue, as the asking user, after a dry run showing the exact text and a token. | Posts a comment on an evidence issue, as the asking user, after a dry run that shows the exact text and a token. | Teams chase missing evidence in the issue itself, and the exact text must be seen before it is posted. | yes | yes | **Verified live in Rovo chat** as a dry-run plan with confirmations (v7.6.0). The evidence file does not separately describe the posted comment. Not recorded over MCP. |

## Counts
- Tiers: Read 11, Analyse 2, Draft 3, Confirm-first write 4 (total 20).
- Exposed to the Rovo agent: 20 of 20. Exposed over MCP: 20 of 20.
- Verified live (per docs/evidence): 7 tools: `get-gate-status`, `what-if-activation`, `get-board-questions`, `suggest-impact-rationale`, `propose-revision-from-text`, `create-reverification-tasks`, `comment-on-evidence-issue`.
- Verified live over MCP: 2 tools only, `get-gate-status` and `propose-revision-from-text`, from one client (Claude Code). Over MCP, `MCP_DEMO.md` says tools other than these two are not claimed.
- Unit-tested only: the other 13.

## What no tool does
No tool accepts evidence, records an impact disposition, closes a RID or clears a gate. Write tools run as the asking user, are idempotent and are audited.
