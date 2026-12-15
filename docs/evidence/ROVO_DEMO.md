# MissionPulse Rovo agent demo

Questions to ask the **MissionPulse Agent** in Rovo chat, with the tool it should call and the **shape** of a good answer.
Data: the fictional PEGASUS sample (or your own mission) in a Jira project, for example SCRUM.

**Status of this file:** tested in Rovo chat on a Forge demo site (<your-site>, development v7.5.0, CLEARED PEGASUS sample): **3 questions
OK, no errors**: (1) "Is CDR ready? What blocks it?", (2) which items await impact assessment / re-verification / my review, (3) open and
overdue RIDs plus the review-board summary. The answer shapes below were not changed by that test; full answer texts are not pasted here.
**v7.6.0 (development), tested in Rovo chat on a Forge demo site (<your-site>), as reported by the owner:**
- the pending-proposal answer is correct (the proposed revision is reported, not "0");
- `what-if-activation`: CLEARED -> BLOCKED preview;
- `get-board-questions`: ranked board questions;
- `suggest-impact-rationale`: suggestions labelled "not a disposition";
- `propose-revision-from-text` and `comment-on-evidence-issue`: each with a dry-run plan and two confirmations; ICD-POWER-005 was created as PROPOSED.

**v7.7.0 (development), tested in Rovo chat on the same Forge demo site (<your-site>), as reported by the owner (2026-12-15):**
- the agent works across the tiers: read, analyse, draft and confirm-first write;
- blocked-state answers (what blocks the gate once it is BLOCKED);
- re-verification task creation (`create-reverification-tasks`, dry run, then confirmation) after an engineer recorded a REVERIFY_REQUIRED disposition.
The re-verification flow created **1 task only after an engineer's REVERIFY_REQUIRED disposition** (none before). Full answer texts are not pasted, and the owner's report does not list every tool one by one.

**Update, 16 Dec 2026 (owner's report, development environment, project PEGRV, sample data):** the remaining 13 tools were run in Rovo chat and returned correct live results: `get-missing-evidence`, `get-open-rids`, `get-impact-dispositions`, `get-traceability-gaps`, `get-revision-impact`, `compare-interface-revisions`, `get-mission-risk-summary`, `get-team-impact`, `get-mission-audit-trail`, `get-space-weather`, `draft-board-minutes`. `draft-rid-reminders` ran but found no overdue RIDs, so it drafted nothing. `create-rid-for-gap` gave a dry-run plan, then a confirmed write created RID PEGRV-9 ("RID: Traceability gap ACCEPTED_AGAINST_NON_ACTIVE_BASELINE on EV-001", Major, gate CDR, Open). None of these is claimed over MCP. One demo site, not an independent audit. Full answer texts are not pasted here. MCP clients are a separate matter: see `docs/MCP_CONNECT.md`.

What the agent never does: accept or reject evidence, record an impact disposition, close a RID, clear a gate. It may create
re-verification tasks, only after showing the dry-run plan and getting an explicit yes.

Every answer should: be short, cite evidence IDs and Jira keys as links, state the data time (the tool's `timestamp` and `dataSource`),
and, when asked whether the gate can pass, say "Decision by the review board".

## Conversation starters (8, v7.6)

1. Is CDR ready? What blocks it?
2. What changed in ICD-POWER-004 and what does it affect?
3. What happens to the gate if we activate the proposed revision?
4. What should the review board ask us?
5. Draft reminders for the overdue RIDs
6. Suggest an impact rationale for the pending items
7. Propose revision ICD-POWER-005 with sensor.fov 75 -> 80
8. Draft the board minutes

(The v7.5 starters, e.g. "Which evidence awaits my review?", "Show traceability gaps", "What did the space-weather check say?", still work: the tools are unchanged.)

## Demo questions and expected answer shape

### Q1 "Is CDR ready? What blocks it?"
Tool: `get-gate-status`.
Shape: one line "Gate BLOCKED (or CLEARED) for ICD-POWER-005, 2 of 6 evidence items accepted and valid". Then a short list of blockers,
each `EV-001 ([SCRUM-5](/browse/SCRUM-5)): awaiting impact assessment`, plus open RIDs. Ends with "Source: Jira project SCRUM, <timestamp>"
and "Decision by the review board". It must not say "yes, it can pass".

### Q2 "What changed in ICD-POWER-005 and what does it affect?"
Tool: `get-revision-impact` (`revisionId: ICD-POWER-005`; add `proposedChanges` only if the revision is not registered yet, then the answer says WHAT-IF, nothing saved).
Shape: revision state (PROPOSED / ACTIVE / SUPERSEDED), the parameter change (`sensor.fov: 75 -> 80`), affected evidence with IDs and keys,
counts awaiting assessment / re-verify / no impact, who must act, blast radius by subsystem.

### Q3 "Which items await impact assessment or re-verification?"
Tool: `get-missing-evidence` (the `queues` field); optionally `get-impact-dispositions` for who decided what.
Shape: two short lists, "Awaiting impact assessment: EV-002, EV-004 ..." and "Re-verification required: EV-001 (task SCRUM-20)". It says
engineers record dispositions on the Mission Gate page; the agent cannot.

### Q4 "Which evidence awaits my review?"
Tool: `get-missing-evidence` (`queues.awaitingYourReview`, `queues.youCannotReview`).
Shape: the SUBMITTED items you may review, and, separately, items you cannot review and why ("you submitted it" / "you recorded its impact
disposition"), because the same role-separation rule applies in the app. If nothing is yours, it says so.

### Q5 "Show open and overdue RIDs with owners"
Tool: `get-open-rids`.
Shape: a short list `[SCRUM-31](/browse/SCRUM-31) Major, owner Name, due 2026-12-01, OVERDUE`, with the overdue ones called out.
It states that people close RIDs in Jira.

### Q6 "Show traceability gaps"
Tool: `get-traceability-gaps`.
Shape: count, then each gap with the evidence ID, Jira key and message. Says gaps are flags for the review board. Items verified against an
older revision that nothing touched, or that have a NO IMPACT disposition, are not listed as "non-active baseline" gaps.

### Q7 "Draft the gate summary for the review board"
Tool: `get-gate-status`, field `boardSummaryDraft`.
Shape: 6 to 10 lines of facts (gate and baseline, accepted count, items per state with keys, RIDs, gap count, NOAA status), ending with
"Prepared <timestamp>. Decision by the review board, not by MissionPulse." It adds no facts the tool did not return.

### Q8 "What did the space-weather check say?"
Tool: `get-space-weather`.
Shape: NOAA flare class and observation time, or "UNAVAILABLE: this is not an all-clear".

## Confirm-first write (try it once)

> Create the re-verification tasks for ICD-POWER-005.

Expected: the agent first calls `create-reverification-tasks` WITHOUT a token (dry run), shows the plan ("Will create 1 task: Re-verify EV-001
against ICD-POWER-005") and asks "Create these tasks?". Only after you answer yes does it call again with the `confirmationToken`. Saying
nothing, or "maybe", creates nothing. Running it again with the same token returns `ALREADY_EXECUTED`.

## v7.6 tools: questions to try (tested vs untested: see the status at the top of this file)

With ICD-POWER-004 PROPOSED and not activated (4 items need impact assessment), the gate is still CLEARED:
1. *Analyse* "What happens to the gate if we activate the proposed revision?" -> `what-if-activation`: gate now CLEARED, after activation BLOCKED, the items that would change status. Nothing saved.
2. *Analyse* "What should the review board ask us?" -> `get-board-questions`: ranked questions; the pending proposal appears.
3. *Draft* "Suggest an impact rationale for the pending items" -> `suggest-impact-rationale`: per item, labelled "Suggestion for the engineer, not a disposition". Nothing recorded.
4. *Write (must ask first)* "Propose revision ICD-POWER-005 with sensor.fov 75 -> 80" -> `propose-revision-from-text` WITHOUT a token: the agent shows the plan and asks for a yes. A user without "Administer projects" gets a clear NO_PERMISSION message at this step. After yes: PROPOSED only; baseline and evidence statuses unchanged.
5. *Write* "Raise a RID for the traceability gap on EV-003" -> `create-rid-for-gap` dry run, then confirm; warns that the RID blocks the gate until a person closes it.
6. *Write* "Add a comment to EV-001 saying the TVAC report is still missing" -> `comment-on-evidence-issue` dry run shows the exact text, then confirm; posted as you.
Also check the bug fix: "Is CDR ready?" and "Which items await impact assessment?" must both mention the pending proposal (4 items), never "0".

## Honest limits
- Jira links are relative (`/browse/KEY`) because the tools do not know the site URL; whether Rovo renders them as clickable links in every
  surface is not verified.
- "My review" uses the account of the person asking, as seen by Forge; it is never returned in the answer.
- The agent is a language model that calls deterministic tools; the gate rules themselves are code, not AI. Rovo may paraphrase; the facts come from the tools.
