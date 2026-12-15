# MissionPulse decision records

## Scopes and egress (current)

| Scope / egress | Why the code needs it |
|---|---|
| `read:jira-work` | JQL search of evidence issues; read issue properties, project properties, project list |
| `write:jira-work` | write issue properties (evidence), comments, create issues (sample, re-verification tasks) |
| `write:project.property:jira` | write the mission baseline, ICD revisions and audit log as Jira project properties |
| egress `services.swpc.noaa.gov` | live NOAA space weather (the only external call) |

Removed in v5.0.0 (unused): `read:confluence-content.all`, `read:confluence-space.summary`, `storage:app`;
egress `celestrak.org`, `www.space-track.org`.

## D-001: add the granular scope `write:project.property:jira` (v6.0.0)

**Status:** accepted by the owner, 2026-12-15.

**Problem.** The mission baseline and ICD revisions are stored in a Jira project property. Writing one
(`PUT /rest/api/3/project/{key}/properties/{prop}`) is not covered by `write:jira-work`. Atlassian's
published OpenAPI spec lists `manage:jira-project` (classic) or `write:project.property:jira` (granular)
for that operation. Without it the call fails and Forge reports "User consent was required again after
consenting"; the logs showed the 401 on exactly that call while the reads before it returned 200.

**Options considered.**
1. Granular `write:project.property:jira` - chosen.
2. Classic `manage:jira-project` - rejected: lets the app manage project settings, far more than needed.
3. Keep data on a config issue (issue properties only, no new scope) - rejected: any user who can edit
   that issue could change the baseline, whereas the project-property write keeps Jira's
   "Administer projects" check in force.
4. `asApp()` instead of `asUser()` - rejected: the app would need the same scope, and it would give up
   Jira's own per-user permission check.

**Consequences.**
- Major version bump; admin re-consent via `forge install --upgrade` (development done; production deployed later, see D-036).
- Loading the sample and registering a revision need "Administer projects" in the project. The page and
  the service explain this instead of showing a bare 403.
- Audit-log writes tolerate a 403 (the comment on the issue then remains the audit record).

## D-002: Gate Review Workspace additions (v7.0.0)

**Status:** requested by the owner, 2026-12-15.

New modules: `jira:issuePanel` (evidence on the issue), `jira:workflowValidator` (Gate Guard),
`scheduledTrigger` (Daily Gate Brief). New granular Confluence scopes, the minimum for "Publish Gate Review Pack":

| Scope | Why |
|---|---|
| `read:space:confluence` | list spaces to choose from |
| `read:page:confluence` | find the existing pack page by title so it is updated, not duplicated |
| `write:page:confluence` | create or update that one page |

(Scope names checked against Atlassian's published Confluence REST v2 OpenAPI spec: create/update page need
`write:page:confluence`, list pages `read:page:confluence`, list spaces `read:space:confluence`.)

Consequences:
- Major version (v7.0.0). The app now also requires a Confluence installation (`forge install -p Confluence`)
  before Publish can work; Jira features do not depend on it.
- Gate Guard: `projectTypes` lists company-managed and team-managed. It only takes effect once the
  "MissionPulse Gate Guard" validator is added to a workflow transition (new workflow editor). If the check itself
  errors, the transition is ALLOWED and logged, so a fault cannot freeze a workflow.
- Daily Gate Brief runs as the app (`asApp`): it posts only in projects the app can see; logs hold counts only.
- Radiation advisories use NOAA's last ~24 h feed only; they never change a status.

Updated scope table: `read:jira-work`, `write:jira-work`, `write:project.property:jira`,
`read:space:confluence`, `read:page:confluence`, `write:page:confluence`; egress `services.swpc.noaa.gov` only.

## Product and engineering decisions (D-003 to D-015)

Each record states what was decided, why, and where the code enforces it.

**D-003 Real Jira data, no hard-coded demo state.** Evidence is Jira issues (label `mp-evidence`) with an issue
property; the mission is a project property. Nothing is baked into the app. The fictional sample is created in the
user's own project as clearly labelled `[SAMPLE]` issues, idempotently (`seedSample`). The project key is never
hard-coded: tools take an optional `projectKey`, otherwise the one project with a mission is discovered
(`resolveMissionKey`). In the test site the project is named PEGASUS but its key is `SCRUM`.

**D-004 Revision impact engine.** Evidence is stale only when a later registered revision changes a parameter it
covers (`staleness`, `computeImpact` in `src/core/gate.js`). Evidence with no declared parameters is stale after any
later revision (conservative). A revision's impact is recorded when it is registered (`revision.impact`), so the
"Latest revision" panel reports what the revision affected then, not a recompute from today's statuses
(`recordedImpact`; older revisions fall back to the audit log).

**D-005 Humans decide gates.** The app never accepts evidence, closes a RID or clears a gate. The review workflow
only allows MISSING/REVERIFY/REJECTED to SUBMITTED, and SUBMITTED to ACCEPTED/REJECTED (reject needs a reason), each
recorded with the acting user. AI and MCP tools are read-only apart from D-008.

**D-006 Tools removed or renamed.** Early tools that implied judgement (for example anything that "approves" or
"clears") were removed. Tools were renamed to neutral verbs (`get-*`, `compare-*`, `create-reverification-tasks`).
The risk level is a plain count rule (0 LOW, 1 MEDIUM, 2 HIGH, 3+ CRITICAL), not a model opinion.

**D-007 Least privilege.** Scopes are listed at the top of this file and justified one by one. Unused scopes and
egress hosts were removed in v5.0.0. D-001 added only the granular project-property write scope instead of the
classic `manage:jira-project`. D-002 added only three granular Confluence scopes. Onboarding, RIDs and
issue-panel editing needed **no** new scope (v7.1.0 was a minor bump).

**D-008 One confirm-first write tool.** `create-reverification-tasks` is the only MCP write. The first call is a
preview; creation needs `confirm="true"` after the user agrees. It refuses an unregistered revision
(`REVISION_NOT_REGISTERED`) and never duplicates tasks.

**D-009 No hard-coded project key.** See D-003. UI calls pass `exact` so a typo cannot silently resolve to another
project; MCP calls may also match a project name.

**D-010 Consent handling.** UI calls rethrow authentication errors so Forge shows its own "Allow access" prompt
(`rethrowAuth` in `src/errors.js`); Rovo/MCP calls return `CONSENT_REQUIRED` with instructions instead.

**D-011 Bulk, idempotent seeding.** The sample uses bulk issue create, parallel property writes, an 8-second per-call
timeout and per-call logging. Re-running upgrades records in place and creates nothing twice.

**D-012 Gate Review Workspace and six features.** Five tabs, issue panel, Gate Guard validator, radiation advisory,
blast radius, Daily Gate Brief, Confluence pack, MCP showcase (see D-002 for the manifest changes). **UI Kit only, no
Custom UI, and no 3D in the app**; 3D is reserved for the website and video.

**D-013 Onboarding with the team's own issues.** "Set up your mission" writes the mission property, adopts issues
(label `verification` by default, or the user's JQL scoped to the project, never `ORDER BY`) as evidence with status
MISSING, creates one Gate Review issue and shows next steps. It never invents evidence for a real mission; at most 50
issues are adopted per click (`ADOPT_LIMIT`). Templates only set gate names (`src/core/templates.js`) and are labelled
"NASA-style / ESA-style gate names". Mission and evidence details are editable later and every edit is audit-logged
(`EVIDENCE_DETAILS_UPDATED`).

**D-014 RIDs (Review Item Discrepancies).** A RID is an ordinary Jira issue labelled `RID` with an issue property
(`missionpulse.rid`: gate, severity). While a RID for the current gate is open (Jira status not Done) the gate is
BLOCKED and says why. People close RIDs in Jira; the app only reads the status. RIDs appear in Gate Overview, the daily
brief, the Review Pack, the Gate Guard reason, `get-gate-status`, `get-mission-risk-summary` and `get-open-rids`.
A RID with no recorded gate is treated as blocking (fail safe).

**D-015 Honesty rules.** Every on-screen sentence must be true in code. No claims of Teamwork Graph, live conjunction
data, Marketplace listing, AI approving gates, or "NASA/ESA compliant". NOAA failures show UNAVAILABLE, never an
all-clear.

## Submission decisions (D-016 to D-017)

**D-016 MCP client proof and open skill.** The proof of "Best Atlassian MCP" is a real MCP client calling each tool.
`skills/missionpulse/SKILL.md` is the public, open-source description of the tools and is also the `rovo:skill` source.
Its endpoint URL is built from the app id in `manifest.yml`; no install link is published.
Real client outputs are recorded in `docs/evidence/MCP_DEMO.md` only after they have been run.

**D-017 Separate submission.** MissionPulse is a standalone submission with its own Forge app, repository and
site. The Best MCP award is a bonus target, the main target is "Apps for Specialized
Industries".

## Change control (D-018 to D-023)

**D-018 Impact disposition instead of automatic re-verify.** Registering or proposing an ICD revision used to mark every touched
evidence item REVERIFY. Real configuration management does not work that way: an engineer assesses the impact first. Now a touched,
accepted or submitted item is **IMPACT_ASSESSMENT_REQUIRED** (derived, never stored; the gate is BLOCKED with that reason) until an
engineer records a disposition per item and revision: `REVERIFY_REQUIRED` or `NO_IMPACT` (rationale of at least 10 characters
is mandatory). Dispositions live on the evidence property keyed by revision, and each one is audit-logged (who, when, rationale).
Only `REVERIFY_REQUIRED` items feed re-verification tasks. New read tool `get-impact-dispositions`. Code: `effectiveStatus`,
`planDisposition` in `src/core/gate.js`. Migration: nothing is rewritten; legacy items already stored as REVERIFY keep that status
and still get tasks.

**D-019 Baseline states.** A supplier revision is stored PROPOSED: what-if and assessment are allowed, the active baseline and every
evidence status are unchanged (a PROPOSED revision never makes evidence stale). "Approve & activate" (project property write, so Jira
enforces "Administer projects") makes it ACTIVE and the previous ACTIVE becomes SUPERSEDED. Revisions stored before this change
carry no state: the current baseline reads as ACTIVE, older ones as SUPERSEDED (`revisionState`). Activating with unassessed items is
allowed on purpose: the gate then blocks and says why.

**D-020 Acceptance record and role separation.** Accept needs a rationale and stores `acceptance` = by, at, baseline, method, rationale.
Server-side (`planReview`): the person who submitted evidence cannot accept it, and neither can the person who recorded the latest
impact disposition for it. This is our reading of "where sensible"; reject and submit are not restricted. Consequence for testing:
accepting needs a second Jira user. Resubmitting clears the previous acceptance record.

**D-021 Traceability health.** `traceabilityGaps` flags: no requirement ID, no verification method, accepted against a baseline that is
not an in-force revision, accepted without an acceptance record. Flags only: they never change a status or block a gate. Evidence
accepted by earlier versions has no acceptance record and is therefore flagged; we did not fabricate records for real data. The seeded
sample writes an acceptance record that says it is a pre-accepted fictional sample (sample-only backfill: see D-025).

**D-022 MCP write safety.** `create-reverification-tasks` is a dry run first. The dry run stores the plan plus a random token (15-minute
life) as an issue property on the Gate Review issue (write:jira-work; no new scope, no app storage). Execution needs that exact token,
the same plan fingerprint and an unexpired token, and marks the plan executed before anything else can retry, so the same plan twice
creates nothing new. The old `confirm` flag is gone: `confirm=true` alone cannot create anything. The Rovo CREATE action keeps its
review card. The token only authorises creating the previewed tasks, so it is not a credential, but it is never logged.

**D-023 RID owner, due date, overdue.** The owner is the Jira assignee (set at creation if Jira accepts the user); the due date is stored in
the RID property (a Jira due-date field is not available on every team-managed screen). A RID is OVERDUE when open and past its due date
(UTC date compare). Closure stays with people in Jira; `get-open-rids` returns owner, due date and overdue.

## v7.3 corrections from the browser test (D-024 to D-027)

**D-024 Expected refusals are warnings, not errors.** Business-rule refusals (role separation, awaiting impact assessment, missing
rationale or reason, cannot activate a non-PROPOSED revision, no "Administer projects" permission, nothing to disposition) are thrown as
`RuleError` (`src/core/gate.js`). `safe()` (`src/errors.js`) answers them as `{ status: 'REFUSED', code, title, message }`; real failures
stay `{ status: 'ERROR' }`. The page shows REFUSED as a warning with the rule's title (for example "Role separation": "You submitted
EV-001, so a different person must accept it.") and keeps what the person typed; ERROR keeps the red "Something went wrong". MCP/Rovo
clients get the same `REFUSED` status and `code`. Input-format validation (bad dates, bad JQL) is unchanged and still an ERROR.

**D-025 Sample acceptance records and backfill.** The sample loader is not a reviewer. Pre-accepted sample items carry an acceptance record
with `preAcceptedSample: true`, `by: "MissionPulse sample loader (no human acceptance)"` and the rationale "Pre-accepted fictional sample ...
Not a real acceptance." `SAMPLE_SCHEMA` is now 3, so an older sample shows "Update sample data". The update backfills a record ONLY for an
issue that is all of: in the sample mission, labelled `SAMPLE`, one of the six sample evidence ids, recorded ACCEPTED, without an acceptance
record and without review history (`previousStatus`). It is idempotent (second run: nothing), shown in the dry run
(`acceptanceRecordsToBackfill`) and audit-logged. Real issues, and sample items a human reviewed, are never touched. The metadata upgrade
now also requires the `SAMPLE` label (before, an unlabelled real issue that reused an id such as EV-001 could have been rewritten).

**D-026 Why is an item valid for a newer revision? (`revisionValidity`).** Evidence verified against ICD-POWER-003 stays valid for the
active ICD-POWER-005 only for a stated reason. The Evidence Matrix Revision column and every tool row (`revisionValidity` in
`get-missing-evidence`, `get-gate-status`... via `row()`) say which: "Valid for ICD-POWER-005 (untouched since ICD-POWER-003)" when no later
revision changed a parameter the item covers; "Valid for ICD-POWER-005 (no impact from ICD-POWER-004, disposition by <account>)" when an
engineer recorded NO_IMPACT for each touching revision; otherwise "Not valid ... re-verification required" or "... an engineer must assess
the impact". Rule for the traceability flag "accepted against non-active baseline": it fires when the revision is unregistered or only
PROPOSED, or when the item was verified against an older revision, a later revision touches it and no disposition keeps it valid for the
active baseline. Untouched and NO_IMPACT items are NOT flagged. (Such a touched item is also IMPACT ASSESSMENT REQUIRED or RE-VERIFY in the
gate; the flag adds the traceability view and never changes a status.)

**D-027 Click race on the Impact tab, and the Rovo agent.** Root cause of the dropped first click: `act()` showed "recorded" and then kept
`busy` (which disables every button) until the page data had reloaded, so the next click landed on a still-disabled button. Now the data
reloads first, the message and re-enabled buttons appear in one render, a "Saving..." line is visible while a request runs, and a
`useRef` lock turns a second click during a request into a no-op (the note field is also kept when a rule refuses). Rovo agent: the same
12 actions, no new scopes and no new actions. New fields on existing tools: `get-missing-evidence.queues` (awaiting impact assessment,
re-verification, review, and `awaitingYourReview` which respects role separation using the calling user's account id, which is never
returned), `get-open-rids.overdueRids`, `get-gate-status.boardSummaryDraft` (deterministic text, never says the gate can pass),
`jiraLink` (`/browse/KEY`, relative) on rows. Writes stay dry-run + token; the prompt tells the agent to show the plan and ask first.

## v7.4 audit fix (D-028)

**D-028 The audit log is written as the app, never silently dropped.** Root cause of the missing `EVIDENCE_ACCEPTED` entry: the audit
log is the project property `missionpulse.audit`, and `appendAudit` wrote it with the calling user's identity. A project property write
needs "Administer projects", so for a non-admin reviewer Jira answered 403 and `appendAudit` deliberately swallowed that 403 (the comment on
the issue was meant to be the fallback). The evidence property write (needs only edit-issue rights) had already succeeded, so the item became
ACCEPTED with its acceptance record, but the audit trail had no entry. Rule now: (1) every human action first does its own write as the user
(evidence/issue property, comment, task, RID, or project property for admin-only actions), so Jira enforces the user's permission; (2) the
audit entry is then written with `api.asApp()` (`createJira(..., { auditRequest })`, no new scope: `write:project.property:jira` already
covers it), with `actor` = the real user's accountId, which the entry stores exactly as before; the audit log is also READ as the app so a
non-admin sees the trail. (3) A failed audit write is never silent: it is logged (action names only, no account ids) and the answer carries
`auditWarning`, which the page shows as a warning ("... audit entry NOT written"). It does not throw, because the human action already
happened. Nothing is backfilled: entries that were never written for earlier non-admin actions stay missing. Limits we state plainly: the
app identity must be allowed to write project properties in that project (not verified in the field, which is why failure is loud);
closing a RID happens in Jira outside MissionPulse and there is no code path or trigger that records it or re-evaluates the gate at that
moment, so no audit entry exists for it by design (the gate is recomputed from live Jira data whenever it is read; the daily brief shows
open RIDs). Adding a RID-closed event trigger would be a manifest change we have not made.

## Where Rovo is tested (D-029)

**D-029 Rovo is tested on the Forge demo site, not on the main build site.** `<your-main-site>.atlassian.net` is the main build and test site
(development environment): Jira UI, two-user role separation and the audit trail are verified there. It has no Rovo Chat (the org is on a
personal account where Rovo is not provisioned), so the Rovo agent cannot be exercised there. The Forge demo site
`<your-site>.atlassian.net` has Rovo; the **development** environment is installed there for Jira next to the existing production v2
install (two environments of one app can be installed on one site, so production was not touched). The agent is tested there with the
questions in `docs/evidence/ROVO_DEMO.md`. Status when this was decided: installed, not yet tested in Rovo chat (later tested, see `docs/evidence/ROVO_DEMO.md` and D-034). No document claims the agent was tested in
Rovo beyond what ROVO_DEMO.md records. The Confluence part of the app (publish pack) is not installed on that site
(not needed for the agent).

## Rovo runtime crash (D-030)

**D-030 Rovo actions need their own entry points.** First real Rovo call on the Forge demo site (development v7.4.0) failed with status 500
for every action: `TypeError: Cannot read properties of undefined (reading 'functionKey')` at `@forge/resolver` `getDefinitions()`. That
dispatcher destructures `event.call.functionKey`, a wrapper only the UI bridge adds. Rovo agent actions and rovo:mcp tools invoke the function
directly with the action inputs at the top level plus a `context` object (and a runtime second argument carrying the principal), so
`event.call` was undefined. Unit tests missed it because they called the resolver callbacks directly. Fix: each of the 12 actions has its
own function in `manifest.yml` (`rv-...`, Forge limits function keys to 23 characters) bound to its action name in `src/rovo.js`
(`makeRovoHandler`); inputs are read defensively (top-level, or under `inputs`/`input`/`payload`; empty strings count as absent); `projectKey`
comes from the input, else from the Jira context; the user's account comes from the runtime principal; any failure returns a structured
`{ status: 'ERROR' }` answer, never a throw. One log line per call records key NAMES only (no values). rovo:mcp tools point at the same
actions, so they share the fix. The UI keeps using the Resolver. Status: **tested in Rovo chat on a Forge demo site (<your-site>,
development v7.5.0, CLEARED PEGASUS sample): 3 questions answered correctly with no 500** (CDR readiness and blockers; awaiting impact
assessment / re-verification / review; open and overdue RIDs plus the board summary). **Update (development v7.6.0, same Forge demo site):** the pending-proposal answer, `what-if-activation`
(CLEARED -> BLOCKED), `get-board-questions`, `suggest-impact-rationale`, and the confirm-first `propose-revision-from-text` and
`comment-on-evidence-issue` (dry-run plan, then confirmation; ICD-POWER-005 created as PROPOSED) were verified in Rovo chat, as reported
by the owner. **At v7.6.0 not yet tried in Rovo:** `create-reverification-tasks` (verified at v7.7.0, see D-034), `create-rid-for-gap`, `draft-rid-reminders`, `draft-board-minutes`.
Real invocation shape seen in `forge logs` (key names only): event = `context, orgId, projectKey`; context = `accountId, agentId, cloudId,
moduleKey, userAccess`; runtime = `installContext, installation, principal, workspaceId`. It matches the assumed shape (inputs top-level,
context object, principal in the runtime argument); the extra `orgId` is passed through in the payload and ignored by the services. The
project came from the `projectKey` input in these calls, so reading it from the Jira context remains an untested fallback.

## v7.6 agent capabilities (D-031, D-032)

**D-031 One impact function for the page and the agent (the "Awaiting Impact Assessment: 0" bug).** Root cause: `evaluateGate` ignores PROPOSED
revisions on purpose (the gate changes only on activation, D-026), and every Rovo/MCP read tool was built on the gate result. The Mission Gate page
computed its "needs assessment" board separately, inline in `ui-load`, with `computeImpact` over every revision, proposed or not. So with
ICD-POWER-004 proposed (4 items needing assessment on the page) the tools reported 0. Fix: one pure function `impactBoard(evidence, mission)` in
`src/core/gate.js` (plus `pendingProposals` for tool answers) is now used by `ui-load` AND the tools. `get-gate-status`, `get-missing-evidence`,
`get-mission-risk-summary` and `get-revision-impact` return `pendingProposal` {revisionId, affected items (evidenceId, subsystem, Jira key, relative link,
changed parameters, disposition so far)}. `get-missing-evidence` also lists those items in `queues.awaitingImpactAssessment` with `proposedOnly: true`;
`openCount` still counts only what blocks the gate today. The gate state is unchanged by a proposal (D-026); the gate summary text names the pending
proposal so it is never an all-clear without it. Answers carry display names only, never account ids.

**D-032 Agent capability tiers.** Analyse (read only): `what-if-activation` (runs the same pure planner as "Approve & activate", writes nothing),
`get-board-questions` (ranked, deterministic: Critical and overdue RIDs, change control, evidence states, traceability), and `compare-interface-revisions`
with a summary and subsystem impact. Draft (text only; nothing recorded or sent): `draft-rid-reminders` (per owner, overdue only),
`suggest-impact-rationale` (labelled "Suggestion for the engineer, not a disposition."; checks per verification method; never picks a disposition),
`draft-board-minutes` (decision line left blank). Confirm-first write: `propose-revision-from-text` (creates PROPOSED only, never activates or assesses;
refused with a clear message when the user lacks "Administer projects", checked at the dry run), `create-reverification-tasks` (existing),
`create-rid-for-gap` (one RID per evidence item and gap; an open RID with the same title is not duplicated; it blocks the gate until a person closes it
in Jira), `comment-on-evidence-issue` (a comment as the user; changes no status). The three new write tools share one two-step helper: no token = plan
stored on the Gate Review issue under `missionpulse.plan.<tool>` and returned with a one-time token (15 minutes, bound to the user who asked and to the
exact input); with the token = executed once, result remembered, a repeat returns it. Writes are refused when the caller cannot be identified. Audit
entries (`REVISION_PROPOSED`, `RID_RAISED`, `EVIDENCE_COMMENTED`) carry the real actor account id from the runtime principal and are written as the app
(D-028). No tool accepts evidence, records a disposition, closes a RID or clears a gate. **No new scope:** the writes reuse `write:jira-work` and
`write:project.property:jira`; the permission pre-check uses `GET /rest/api/3/mypermissions`, which is expected to be covered by `read:jira-work` (not
confirmed on a live call); if Jira cannot answer, the check returns "unknown" and the write itself still enforces the permission. Status: **verified in Rovo chat on a Forge demo site (development v7.6.0), as reported by the owner:** the pending-proposal answer, `what-if-activation`,
`get-board-questions`, `suggest-impact-rationale`, `propose-revision-from-text` and `comment-on-evidence-issue` (each write: dry-run plan, then confirmation).
**Unit-tested only, not tried in Rovo:** `create-rid-for-gap`, `draft-rid-reminders`, `draft-board-minutes` (`create-reverification-tasks` was later verified in Rovo, see D-034).
**Tested with Claude Code over MCP (read + confirm-first write):** `get-gate-status` and `propose-revision-from-text` (dry run, then confirmation), see D-033; no other tool over MCP and no other client has been tried.
The old `create-reverification-tasks` keeps its own token code (one plan slot `missionpulse.plan`); it was not refactored to share the helper.

## First external MCP client run and its gaps (D-033)

**D-033 Claude Code over MCP: what was seen, and three warnings added.** The owner connected Claude Code to the development install on the Forge demo
site (OAuth; tools enabled by the site admin; v7.6.0) and reported: `/mcp` showed "Signed in and connected to missionpulse"; `get-gate-status` returned the
gate state, counts, a timestamp and the pending proposal ICD-POWER-004 with its four affected items; `propose-revision-from-text` returned a dry-run plan and
a 15-minute one-time token, and with that token ended `DONE`, outcome `PROPOSED`. Real output: `docs/evidence/MCP_DEMO.md`. **That is the whole tested
claim: Claude Code, read + confirm-first write, one tool each.** Three gaps were seen and fixed (unit-tested, deployed to development only; not re-run
in a client):
(a) `otherPendingProposals` was a list of names; it now carries the same detail as `pendingProposal` for every further proposal (revision, changes,
affected items with evidenceId, Jira key, subsystem, changed parameters, awaiting-assessment count).
(b) Several proposals changed `sensor.fov` and nothing said so. `overlappingProposals` ([{parameter, revisions: [{revisionId, from, to}]}]) is now in the
gate status (and the other read tools that show pending proposals) and, for the proposed revision, in the dry-run plan with a top-level `warning` and
`warnings`. It never blocks: the person may still confirm, because ordering overlapping proposals is a board decision, not the tool's.
(c) The dry run now compares the stated "from" with the baseline value (`baselineValues`: the changes of every non-proposed revision up to the active
baseline, replayed in order). A difference (`DIFFERS`) or a parameter the baseline does not know (`UNKNOWN_PARAMETER`) returns `fromValueWarnings`. Because
the sample baseline records no parameter values, most "from" values are `UNKNOWN_PARAMETER` until a revision has set them. Matching ignores case/spacing and
treats a missing unit as equal ("75" matches "75 deg"). Warnings are advice only.
None of this changes who decides: no code path accepts evidence, records a disposition, closes a RID or clears a gate. No new scope. The confirm-token
fingerprint covers the inputs only, so warnings never invalidate a plan. Log note: for these MCP calls the `[rovo]` line shows the invocation context keys
`cloudId, moduleKey, userAccess` (no `accountId`/`agentId`, unlike Rovo chat); the actor still resolved from the runtime `principal`.

## Live verification record and documentation sync (D-034)

**D-034 What is verified live as of v7.7.0 (at that time development only; production was later deployed, see D-036).** Reported by the owner on the Forge demo site (<your-site>)
and recorded in `docs/evidence/`: (1) the Rovo agent across read, analyse, draft and confirm-first write, with blocked-state answers and re-verification
task creation after an engineer's REVERIFY_REQUIRED disposition (`ROVO_DEMO.md`); (2) MCP via Claude Code: read, dry run, confirmed write (`MCP_DEMO.md`);
(3) the Gate Guard validator blocking the Gate Review issue's move to Done while the gate is BLOCKED, and (4) "Set up your mission" on a fresh team-managed
project adopting 3 labelled issues as MISSING evidence (`GATE_GUARD_ONBOARDING.md`). Nothing beyond these four is claimed; everything else is unit-tested
only (170 tests). `README.md` and `docs/devpost.md` were rewritten to match v7.7.0 (the Devpost text still described removed demo tools such as
conjunction warnings and a Teamwork Graph tool). **Confluence:** the manifest has no Confluence module, only the three granular Confluence scopes
(D-002) used by "Publish Gate Review Pack" through `requestConfluence`. There is no separate Confluence UI to install, but publishing needs the app
installed on a Confluence product of the site (`forge install --product confluence`, run by the owner). Publishing the pack was verified live later, see D-035.
No scope change, no production deploy.

**D-035 Confluence pack verified live; MIT license.** The owner installed the app on Confluence (`forge install -e development --product confluence`) on the
`missionpulse` site (Jira + Confluence, development) and "Publish Gate Review Pack" created a page in a new space "Gate Reviews" (mission, gate CLEARED 6/6,
evidence matrix with Jira links, labelled SAMPLE DATA - FICTIONAL, "decision by the review board, not MissionPulse"): `docs/evidence/CONFLUENCE_DEMO.md`. This
supersedes the "not verified live" remark on publishing in D-034; updating an existing pack page is still unit-tested only. A Confluence space must exist.
Also observed live (site not specified in the owner's report): onboarding on a fresh team-managed project (3 labelled issues adopted as MISSING, gate BLOCKED 0%), Gate Guard, and the re-verification
task created only after an engineer's REVERIFY_REQUIRED disposition. The repository is MIT licensed (`LICENSE`, `package.json`; copyright holder and year as
approved by the owner). No scope change, no production deploy.

## Production release (D-036)

**D-036 Production deployed at v7.7.0.** With explicit owner approval the production environment was deployed from the same code and manifest as development v7.7.0 (production app version 3.1.0, a minor bump of major version 3, so no scope change and no new admin consent for installs already on major 3). Live verification (`docs/evidence/`) was done on the development environment only. Installs still on the older major version 2 need an interactive `forge install --upgrade` with admin consent. No scope change.
