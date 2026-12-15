---
name: missionpulse
description: Mission gate readiness from real Jira data - evidence status, ICD revision impact, open RIDs, risk, team impact, audit trail and live NOAA space weather. Use for gate status, what blocks a gate, what a revision affects, and for creating re-verification tasks after human confirmation.
---

# MissionPulse skill

MissionPulse is an Atlassian Forge app (Jira) that tracks whether a mission **gate** (review milestone such as
SRR, PDR, CDR) can clear.

**Core rule: a closed Jira task is not verified evidence.** A gate clears only when every evidence item is
ACCEPTED by a human **and** valid for the active interface (ICD) baseline, **and** no RID for the current gate is
open. Humans decide gates. You never accept evidence, record an impact disposition, close a RID or clear a gate; no tool does.

Change control vocabulary: a supplier revision is **PROPOSED** (what-if and impact assessment allowed, active baseline
unchanged); a person with Administer projects approves and activates it (**ACTIVE**; the previous one becomes
**SUPERSEDED**). Evidence a revision touches becomes **IMPACT_ASSESSMENT_REQUIRED** (gate BLOCKED) until an engineer records a
**disposition**: `REVERIFY_REQUIRED`, or `NO_IMPACT` with a rationale. Acceptance stores an **acceptance record** (by, at,
baseline, method, rationale); the submitter cannot accept their own evidence. Missing links are **traceability gaps**.

Gate names are "NASA-style" or "ESA-style" labels only. MissionPulse makes no compliance claim and does not
use Teamwork Graph or live conjunction data.

## How to call the tools

- Every tool takes an optional `projectKey` (Jira project key, e.g. `SCRUM`). If omitted, the single project that
  has MissionPulse data is used. If none exists, tell the user to open the **Mission Gate** project page and either
  "Set up your mission" or "Try with sample mission".
- Cite the `dataSource` and `timestamp` the tool returns.
- Tools run as the signed-in user and respect their Jira permissions. If a tool answers `CONSENT_REQUIRED`, the
  user must open the Mission Gate page once and click "Allow access".
- Output is deterministic rules applied to Jira data. Say "human review required" when you summarise a gate.

## Tools

| Tool | Inputs | Returns | Call it when |
|---|---|---|---|
| `get-gate-status` | `projectKey?` | `gateStatus` BLOCKED / CLEARED / NOT_CONFIGURED, counts, completeness %, reason, `openRids`, `boardSummaryDraft` (facts for the review board; never says the gate can pass) | "Can we pass CDR?" "Why is the gate blocked?" |
| `get-missing-evidence` | `projectKey?` | evidence that blocks the gate with Jira links, a `revisionValidity` sentence per item, and `queues`: awaitingImpactAssessment, awaitingReverification, awaitingReview, awaitingYourReview (respects role separation) | "What is still missing?" |
| `get-open-rids` | `projectKey?` | open RIDs (Review Item Discrepancies) for the current gate: key, severity, owner, due date, OVERDUE flag, Jira status; `overdueRids` lists the overdue ones | "Which RIDs block the gate?" |
| `get-revision-impact` | `projectKey?`, `revisionId?`, `proposedChanges?` | revision state (PROPOSED / ACTIVE / SUPERSEDED), affected evidence and its assessment state; with `proposedChanges` ("param: old -> new; ...") a **what-if** that saves nothing | "What would ICD-POWER-005 break?" |
| `get-impact-dispositions` | `projectKey?`, `revisionId?` | per affected item: PENDING / REVERIFY_REQUIRED / NO_IMPACT with rationale, who and when; counts | "Which items still await an impact assessment?" |
| `get-traceability-gaps` | `projectKey?` | evidence with no requirement ID or verification method, accepted against a non-active baseline, or accepted without an acceptance record, with Jira links (flags only) | "Where is our traceability weak?" |
| `compare-interface-revisions` | `projectKey?`, `fromRevision`, `toRevision` | parameter changes between two registered revisions plus evidence to re-verify | "What changed between 003 and 004?" |
| `get-mission-risk-summary` | `projectKey?` | risk LOW / MEDIUM / HIGH / CRITICAL (count of open evidence items plus open RIDs) and next actions | "How risky is the review?" |
| `get-team-impact` | `projectKey?` | open evidence grouped by Jira component and assignee (not Teamwork Graph) | "Which team owes what?" |
| `get-mission-audit-trail` | `projectKey?`, `limit?` | audit entries MissionPulse recorded (who did what, when) | "Who accepted EV-003?" |
| `get-space-weather` | none | live NOAA GOES X-ray flare class; `UNAVAILABLE` means unknown, **not** an all-clear | "Is a flare affecting a radiation test?" |
| `create-reverification-tasks` | `projectKey?`, `revisionId?`, `confirmationToken?` | dry run (plan + short-lived token), then creates one Jira task per item an engineer marked REVERIFY_REQUIRED | after dispositions exist and the user wants tasks |

Expected business-rule refusals (role separation, missing rationale, awaiting assessment, no permission) come back as `status: REFUSED` with a `code` and `title`; real failures are `ERROR`.

## Confirm-first rule (the only write tool)

`create-reverification-tasks` is the **only** tool that writes. It is a two-step, idempotent flow:

1. Call it **without** `confirmationToken`. Nothing is created. It returns the plan (`willCreate`) and a `confirmationToken`;
   the plan and token are stored server-side and expire after 15 minutes. Show the plan to the user.
2. Only after the user explicitly agrees, call it again with that `confirmationToken`.
3. The same token twice returns `ALREADY_EXECUTED` and creates nothing new. A bare `confirm=true` is ignored. An old, expired or
   superseded token, or evidence that changed since the dry run, is refused (`INVALID_CONFIRMATION_TOKEN`, `CONFIRMATION_EXPIRED`,
   `PLAN_CHANGED`) and you must run the dry run again.
4. Only items an engineer marked `REVERIFY_REQUIRED` get a task. Unassessed or `NO_IMPACT` items never do. Tasks never accept
   evidence or clear a gate.

If the revision is not registered yet, the tool answers `REVISION_NOT_REGISTERED`; use `propose-revision-from-text` (below) to
create it as PROPOSED. Activating a revision is always done by a project admin in the Mission Gate page, never by a tool.

## Pending proposals (important)

While a revision is PROPOSED the gate does not change (it changes only on activation), but the items it touches still need an
engineer's impact assessment. `get-gate-status`, `get-missing-evidence`, `get-mission-risk-summary` and `get-revision-impact`
therefore return `pendingProposal` (revisionId, affected items with Jira links and changed parameters, how many await
assessment), and `get-missing-evidence` lists those items in `queues.awaitingImpactAssessment` with `proposedOnly: true`.
Never report "0 awaiting impact assessment" or an all-clear without mentioning a pending proposal.

## Tiers of the extra tools (D-032)

| Tier | Tools | Effect |
|---|---|---|
| Analyse (read only) | `what-if-activation`, `get-board-questions`, `compare-interface-revisions` (adds subsystem impact) | nothing saved |
| Draft (text only) | `draft-rid-reminders`, `suggest-impact-rationale` ("suggestion for the engineer, not a disposition"), `draft-board-minutes` | nothing recorded, nothing sent |
| Confirm-first write | `propose-revision-from-text`, `create-reverification-tasks`, `create-rid-for-gap`, `comment-on-evidence-issue` | dry run first; executes only with the `confirmationToken` from that dry run; idempotent; audit entry with the real user; runs as the user |

The write tools follow the same two steps as `create-reverification-tasks` above. `propose-revision-from-text` needs project admin
(answers `NO_PERMISSION` otherwise) and creates a PROPOSED revision only. `create-rid-for-gap` raises a RID that blocks the gate
until a person closes it in Jira. `comment-on-evidence-issue` posts a comment as the user and changes no status. None of these
tools accepts evidence, records a disposition, closes a RID or clears a gate.

## Example client prompts

- "Use MissionPulse: can the CDR gate clear? Give the reason and cite the timestamp."
- "List the open RIDs and who owns them."
- "What would changing sensor.fov from 60 to 75 and power.budget_w from 85 to 92 affect? Do not save anything."
- "Compare ICD-POWER-003 and ICD-POWER-004 and list the evidence to re-verify."
- "Which evidence still awaits an impact assessment for ICD-POWER-005, and what has engineering decided so far?"
- "List traceability gaps with their Jira links."
- "Show the audit trail for the last week."
- "Preview re-verification tasks for the current revision. Wait for me before creating them."

## Endpoint

MCP endpoint (documented Forge pattern `https://mcp.atlassian.com/forge/<appId>`, appId = the UUID in `app.id`):

`https://mcp.atlassian.com/forge/3e9da7b7-dfeb-4f1e-9bbc-9a48c51d6b56`

Before a client can connect, a site or org admin must turn on the app's tools under Atlassian Administration > Apps > Sites > your site >
Connected apps (off by default). Then add it in an MCP client over HTTP, for example
`claude mcp add --transport http missionpulse <url above>`, run `/mcp`, and approve the OAuth consent in the browser. The tools run with
your own Jira permissions. Full steps, doc links and caveats: [docs/MCP_CONNECT.md](../../docs/MCP_CONNECT.md). Claude Code has been
tested over MCP: all 20 tools ran there (see docs/evidence/MCP_DEMO.md); other clients are untested. This file contains no install link and no credentials.
