# MissionPulse MCP demo prompts

These prompts are written for an MCP client (or the Rovo agent) connected to the MissionPulse MCP module.
They use the fictional PEGASUS sample. **Sections 0, 0b and 0c are real output** from external MCP client runs (Claude Code); prompts 1-4 below
them are example prompts, not recorded output.

Tools: 20 in four tiers (read, analyse, draft, confirm-first write); the list and the connect steps are in `docs/MCP_CONNECT.md`.
`projectKey` is optional. Write tools: `propose-revision-from-text`, `create-reverification-tasks`, `create-rid-for-gap`, `comment-on-evidence-issue`.

## 0. Real run: Claude Code over MCP (development v7.6.0, Forge demo site)

Reported by the owner from a real session; values below are what the client showed, summarised field by field. Redacted: no token value, no install
link, no account or cloud ids, no emails. **Scope of this evidence: one client (Claude Code), one read tool, one confirm-first write tool.**

**Connection.** Claude Code, OAuth sign-in to the site; the site admin had enabled the MissionPulse tools. `/mcp` showed:
"Signed in and connected to missionpulse".

**Read: `get-gate-status`, project PEGRV.**
- `gateStatus` CLEARED; 6 of 6 evidence items ACCEPTED; 0 open RIDs; a timestamp; space weather NOAA B4.0.
- `pendingProposal`: ICD-POWER-004 with 4 affected items, each with its Jira key.
- ICD-POWER-005 was named as also pending, **with no details** (gap a).

**Write: `propose-revision-from-text`, ICD-POWER-006 (`sensor.fov: 80 -> 85`).**
1. Call without a token returned a dry-run plan: create ICD-POWER-006 as PROPOSED; comment on 2 evidence issues; write an audit entry; affected: EV-001 and
   EV-002; plus a one-time confirmation token valid 15 minutes (value not recorded here).
2. Call again with that token returned `DONE`, outcome `PROPOSED`.
3. A follow-up `get-gate-status` showed `otherPendingProposals` = [ICD-POWER-005, ICD-POWER-006] (names only) and the gate still CLEARED.

**Gaps seen in this run** (fixed in the next development build, see D-033; re-run on v7.7.0 in section 0b below):
(a) other pending proposals were listed by name only; (b) no warning that ICD-POWER-004, -005 and -006 all change `sensor.fov`; (c) the stated "from" value
(80) was not compared with the baseline value.

**Server log keys for these calls** (`forge logs`, development; key names only): the `[rovo]` line for each call shows
`event[context, projectKey]` for `get-gate-status`; `event[changesText, context, projectKey, revisionId]` for the propose dry run, plus `confirmationToken` on the confirmed call; always `context[cloudId, moduleKey, userAccess]`,
`runtime[installContext, installation, principal, workspaceId]`. Unlike Rovo chat there is no `accountId`/`agentId`/`orgId` in the MCP invocation context.

### 0b. v7.7.0 (development), same client and site, as reported by the owner (2026-12-15)
Claude Code over MCP: a read call, a dry run and a confirmed write all worked on v7.7.0. In addition, in a later session, `get-gate-status` for PEGRV was
called through the MissionPulse MCP server and returned (v7.7.0): gate CLEARED, 6 of 6 ACCEPTED, 0 open RIDs; `pendingProposal` ICD-POWER-004 (4 affected
items, 4 awaiting); `otherPendingProposals` with full detail for ICD-POWER-005 and ICD-POWER-006 (2 affected items and 2 awaiting each, with Jira keys,
subsystems and changed parameters); and `overlappingProposals` naming `sensor.fov` as changed by all three. That closes gaps (a) and (b) above for the read
side. **Not recorded:** the content of the v7.7.0 dry-run warnings (overlap, "from" value), so gap (c) is unit-tested but its live output is not written
down here. (At that point only `get-gate-status` and `propose-revision-from-text` were recorded over MCP; section 0c now records all 20.)

### 0c. All 20 tools over MCP, 16 Dec 2026 (development, Claude Code, project PEGRV, sample data)
Run in one Claude Code session against the connected MissionPulse server (shown as "(development)"). Each row is what the tool returned; values were read from the
client output. No token values, ids or emails are recorded. The sample moved on since 0b (a revision was activated, a re-verification task and a RID were created), so
the gate is BLOCKED here, not CLEARED.

| Tool | Date | Client | Environment | Real outcome |
|---|---|---|---|---|
| `get-gate-status` | 16 Dec 2026 | Claude Code | development | BLOCKED; 4 of 6 ACCEPTED; 1 open RID (PEGRV-9); baseline ICD-POWER-006; pending ICD-POWER-004 (4 items) and ICD-POWER-005 (2 items), `sensor.fov` overlap named; NOAA B3.2 |
| `get-missing-evidence` | 16 Dec 2026 | Claude Code | development | openCount 2: EV-001 REVERIFY (task PEGRV-8), EV-002 IMPACT_ASSESSMENT_REQUIRED |
| `get-open-rids` | 16 Dec 2026 | Claude Code | development | 1 open RID (PEGRV-9, Major, To Do); 0 overdue |
| `get-impact-dispositions` | 16 Dec 2026 | Claude Code | development | ICD-POWER-006: 1 pending (EV-002), 1 REVERIFY_REQUIRED (EV-001), 0 no impact |
| `get-traceability-gaps` | 16 Dec 2026 | Claude Code | development | 2 gaps: EV-001 and EV-002, ACCEPTED_AGAINST_NON_ACTIVE_BASELINE |
| `get-revision-impact` | 16 Dec 2026 | Claude Code | development | ICD-POWER-006 (registered, `sensor.fov` 80 -> 85): 2 affected, 4 unaffected, task PEGRV-8 listed; what-if form not run |
| `compare-interface-revisions` | 16 Dec 2026 | Claude Code | development | ICD-POWER-003 to -006: 5 parameter changes across 3 revisions; 4 evidence items affected |
| `get-mission-risk-summary` | 16 Dec 2026 | Claude Code | development | CRITICAL (2 open evidence items + 1 open RID) with next actions |
| `get-team-impact` | 16 Dec 2026 | Claude Code | development | one group "(no component)", 2 open items, unassigned |
| `get-mission-audit-trail` | 16 Dec 2026 | Claude Code | development | 10 entries, newest first (newest then: RID_RAISED PEGRV-9) |
| `get-space-weather` | 16 Dec 2026 | Claude Code | development | live NOAA OK, flare class B3.2, NEGLIGIBLE |
| `what-if-activation` | 16 Dec 2026 | Claude Code | development | ICD-POWER-004: BLOCKED now and if activated; ACCEPTED 4 -> 2; EV-004, EV-006 would need assessment; nothing saved |
| `get-board-questions` | 16 Dec 2026 | Claude Code | development | 6 ranked questions |
| `draft-rid-reminders` | 16 Dec 2026 | Claude Code | development | 0 drafts: no overdue RIDs, nothing drafted |
| `suggest-impact-rationale` | 16 Dec 2026 | Claude Code | development | ICD-POWER-006: 1 draft for EV-002, labelled "not a disposition"; nothing recorded |
| `draft-board-minutes` | 16 Dec 2026 | Claude Code | development | draft minutes, 6 questions, decision lines blank |
| `create-reverification-tasks` | 16 Dec 2026 | Claude Code | development | ICD-POWER-006: NOTHING_TO_CREATE (EV-001 already has PEGRV-8); no token issued, so no confirmed call; nothing written |
| `create-rid-for-gap` | 16 Dec 2026 | Claude Code | development | EV-002 Minor: dry run CONFIRMATION_REQUIRED, confirmed call DONE, created RID PEGRV-10 |
| `comment-on-evidence-issue` | 16 Dec 2026 | Claude Code | development | EV-002: dry run showed the exact text, confirmed call DONE, comment posted on PEGRV-2 |
| `propose-revision-from-text` | earlier (section 0) | Claude Code | development | recorded in section 0; not re-run |

Result: all 20 tools have a recorded MCP run. Caveat: the confirmed-write path over MCP was exercised for `propose-revision-from-text`, `create-rid-for-gap` and
`comment-on-evidence-issue`; `create-reverification-tasks` had nothing to create. Writes were confined to the fictional PEGRV project. New PEGRV issue: PEGRV-10.

## 1. Where do we stand?
> What is the gate status for the mission, and why?

Expect: `get-gate-status` -> `gateStatus`, `blockedBecause` (one sentence), top 3 `nextActions`,
`spaceWeatherAdvisories`, with `dataSource` and `timestamp`.

## 2. The what-if (nothing is saved)
> The supplier sent ICD-POWER-005 with sensor.fov 75 -> 80 deg. What breaks and who must act?

Expect: `get-revision-impact` with `revisionId = ICD-POWER-005`, `proposedChanges = "sensor.fov: 75 -> 80"`.
Output has `proposedNotSaved: true`, `affected` (evidence verified against an older revision that covers
`sensor.fov`), `blastRadiusBySubsystem`, `whoMustAct`, and a `WHAT-IF ONLY` note. The mission property and
audit log are unchanged (this is covered by a unit test).

## 3. From what-if to tasks (human steps in between)
> Create the re-verification tasks for ICD-POWER-005.

`create-reverification-tasks` answers `REVISION_NOT_REGISTERED`: a what-if registers nothing. A project admin
registers the revision on the Mission Gate page (Revision Impact tab). Then:

> Create the re-verification tasks for ICD-POWER-005.

First call returns `CONFIRMATION_REQUIRED` with exactly what would be created. Only after the user says yes
does the agent call it again with the `confirmationToken` from that first call (a bare `confirm` is ignored). The tool never accepts evidence and never clears a gate.

## 4. Context
> Who is affected by the open evidence? / Show the audit trail. / Any space weather alerts?

`get-team-impact` (from Jira assignees and components, not Teamwork Graph), `get-mission-audit-trail`,
`get-space-weather` (live NOAA; `UNAVAILABLE` means unknown, not safe).
