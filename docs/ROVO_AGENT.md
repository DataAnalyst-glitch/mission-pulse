# The MissionPulse Rovo agent

The **MissionPulse Agent** (module `mission-pulse-agent` in `manifest.yml`) answers gate-review questions inside Rovo chat. It is a language model that calls
deterministic tools; the gate rules themselves are code, not AI. The agent drafts, previews and asks for confirmation. People decide.

## What it does
- Says what blocks the gate, item by item, with evidence IDs and Jira keys, and always mentions a pending proposal instead of reporting an all-clear.
- Explains what an interface (ICD) revision changes and which evidence it affects, and previews what activating a proposed revision would do (nothing saved).
- Lists open and overdue RIDs, traceability gaps, who is affected, and what awaits impact assessment, re-verification or your review.
- Drafts text (RID reminders, impact-rationale suggestions, board minutes) that is never recorded or sent by the agent.
- Makes four kinds of change, only after showing a plan and getting an explicit yes: propose a revision (PROPOSED only), create re-verification tasks, raise a RID for a gap, comment on an evidence issue.

## Four example prompts
1. **"What is blocking CDR?"** Calls `get-gate-status`. Expect the gate state, the blocking items with Jira keys, open RIDs, any pending proposal, a timestamp, and "Decision by the review board".
2. **"What if we activate this revision?"** Calls `what-if-activation`. Expect the gate now versus after activation and which items would change. Nothing is saved.
3. **"What should the review board ask us?"** Calls `get-board-questions`. Expect ranked questions, including the pending proposal.
4. **"Propose revision ICD-POWER-006 with sensor.fov 80 -> 85."** Calls `propose-revision-from-text` without a token first. Expect a dry-run plan and warnings, then a question. Only after you say yes does it call again with the token, creating a PROPOSED revision.

More starters are in the manifest (8 conversation starters) and in [evidence/ROVO_DEMO.md](evidence/ROVO_DEMO.md).

## Tools it can call
All 20, in four tiers (the same 20 are exposed over MCP):

| Tier | Tools |
|---|---|
| Read (11) | `get-gate-status`, `get-missing-evidence`, `get-open-rids`, `get-impact-dispositions`, `get-traceability-gaps`, `get-revision-impact`, `compare-interface-revisions`, `get-mission-risk-summary`, `get-team-impact`, `get-mission-audit-trail`, `get-space-weather` |
| Analyse (2) | `what-if-activation`, `get-board-questions` |
| Draft (3) | `draft-rid-reminders`, `suggest-impact-rationale`, `draft-board-minutes` |
| Confirm-first write (4) | `propose-revision-from-text`, `create-reverification-tasks`, `create-rid-for-gap`, `comment-on-evidence-issue` |

What each tool does, and which are verified live versus unit-tested only, is in [evidence/TOOLS.md](evidence/TOOLS.md). All 20 tools have been exercised live in Rovo (2 also over MCP) and all 20 are covered by unit tests; `draft-rid-reminders` found no overdue RIDs, so it drafted nothing.

## What it will not do
- Accept or reject evidence, record an impact disposition, close a RID, or clear a gate. It points you to the Mission Gate page and to Jira.
- Write anything without a dry-run plan and your explicit yes. Tokens last 15 minutes, work once, and belong to the person who asked.
- Say "yes, it can pass". It gives facts and says "Decision by the review board".
- Fill in numbers it did not get from a tool. If a tool answers `NOT_CONFIGURED`, `UNAVAILABLE`, `CONSENT_REQUIRED` or `ERROR`, it says so.
- Propose a revision for a user without "Administer projects" (`NO_PERMISSION`).

## Limits
Jira links in answers are relative (`/browse/KEY`); how each Rovo surface renders them is not verified. Rovo may paraphrase; the facts come from the tools.
