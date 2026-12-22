# Connect an MCP client to MissionPulse

**Status: tested with Claude Code over MCP: all 20 tools ran** (read, analyse, draft and confirm-first write), on a Forge demo site, development, project PEGRV
(sample data). `get-gate-status` and `propose-revision-from-text` were recorded first (v7.6.0, owner report); the other 18 ran on 16 Dec 2026. The recorded output is in
`docs/evidence/MCP_DEMO.md` (section 0c). `create-reverification-tasks` returned NOTHING_TO_CREATE, so its confirmed call was not exercised. **Nothing else is claimed:** no other MCP client has been tried. The rest of this page is the
documented procedure plus unit-tested server behaviour (`test/mcp-registry.test.js`).
Labels used here: **[documented]** = stated on an official Forge page; **[generic]** = a pattern Atlassian documents for its own first-party
MCP server or that clients commonly use, *not* documented for Forge apps and *not* tested by us.

## Official sources
- Rovo MCP module (Preview): <https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/>
- Build a Rovo MCP hello world: <https://developer.atlassian.com/platform/forge/build-a-hello-world-rovo-mcp/>
- Read Jira issues with a Rovo MCP tool: <https://developer.atlassian.com/platform/forge/read-jira-issues-with-a-rovo-mcp-tool/>
- Admin side, referenced by those pages (not read by us): <https://support.atlassian.com/organization-administration/docs/configure-tools-for-an-external-mcp-server/>
- First-party (not Forge) Atlassian MCP server, for the [generic] client patterns: <https://support.atlassian.com/atlassian-rovo-mcp-server/docs/getting-started-with-the-atlassian-remote-mcp-server/> and <https://developer.atlassian.com/cloud/rovo-mcp/guides/configuring-oauth-2-1/>

## The endpoint [documented]
`https://mcp.atlassian.com/forge/<appId>`, where `<appId>` is the UUID part of `app.id` in `manifest.yml` (after `ari:cloud:ecosystem::app/`).
For MissionPulse that is:

```
https://mcp.atlassian.com/forge/3e9da7b7-dfeb-4f1e-9bbc-9a48c51d6b56
```

The pages describe no screen that shows this URL; you build it from the manifest. They do not say whether one URL serves every site where
the app is installed (the OAuth step lets you pick the site). An older community RFC shows a `/v1/forge/...` path; the current docs use the form above.

## One-time setup before any client can connect [documented]
1. The app must be deployed and installed on the site (`forge deploy`, then `forge install`; MissionPulse is installed in **development** on the demo site).
2. Rovo must be activated on the site (the pages say so).
3. A **site or org admin** enables external exposure: **Atlassian Administration > Apps > Sites > your site > Connected apps**, select
   MissionPulse, open its app details, and under **Tools** turn on the tools to expose. It is **off by default**, set per app installation (per
   site), and users cannot do it. Each tool is switched on separately, so a write tool that is left off is not reachable. Turn on read tools first.
4. The user connecting needs an app consent entry (open the Mission Gate page once and click "Allow access"). The Jira tutorial lists a known
   issue where `asUser()` calls from a third-party client fail without this entry; MissionPulse then answers `CONSENT_REQUIRED` with that instruction.

## Auth [documented]
The client opens a browser OAuth 2.1 consent screen: pick the site (only sites where the app is installed and exposure is enabled), review the
app's scopes and tools, approve. Tools then run with **the invoking user's own Jira permissions**. The owner completes this step in the browser;
nothing here involves a token or password in a file or command.

## Connect
**Claude Code [documented]**
```
claude mcp add --transport http missionpulse https://mcp.atlassian.com/forge/3e9da7b7-dfeb-4f1e-9bbc-9a48c51d6b56
```
Then start Claude Code, run `/mcp`, choose `missionpulse`, and complete the OAuth consent in the browser.

**Cursor [generic]**: `~/.cursor/mcp.json` (or `.cursor/mcp.json`):
```json
{ "mcpServers": { "missionpulse": { "url": "https://mcp.atlassian.com/forge/3e9da7b7-dfeb-4f1e-9bbc-9a48c51d6b56" } } }
```
No one-click deeplink is provided: its format is not in the Atlassian pages we read, and we will not publish one we have not seen work.

**VS Code [generic]**: `.vscode/mcp.json`:
```json
{ "servers": { "missionpulse": { "type": "http", "url": "https://mcp.atlassian.com/forge/3e9da7b7-dfeb-4f1e-9bbc-9a48c51d6b56" } } }
```

**Claude connector [generic]**: in Claude settings, add a custom connector and paste the URL above, then sign in when the browser opens.

Other clients: "check your client's docs" (the hello-world page says exact steps vary). Claude Code completed the OAuth step (`/mcp` showed
"Signed in and connected to missionpulse"); Claude Code is the client this was tested with.

## Tools by tier (20, all in the `rovo:mcp` module)
| Tier | Tools | Effect |
|---|---|---|
| Read | `get-gate-status`, `get-missing-evidence`, `get-open-rids`, `get-impact-dispositions`, `get-traceability-gaps`, `get-revision-impact`, `compare-interface-revisions`, `get-mission-risk-summary`, `get-team-impact`, `get-mission-audit-trail`, `get-space-weather` | nothing written |
| Analyse | `what-if-activation`, `get-board-questions` | nothing written |
| Draft | `draft-rid-reminders`, `suggest-impact-rationale`, `draft-board-minutes` | text only; nothing recorded or sent |
| Write (confirm-first) | `propose-revision-from-text`, `create-reverification-tasks`, `create-rid-for-gap`, `comment-on-evidence-issue` | dry run first; executes only with the token from that dry run |

Every tool takes an optional `projectKey`. No tool accepts evidence, records an impact disposition, closes a RID or clears a gate.
While a revision is PROPOSED, the read tools return `pendingProposal` and, for every further proposal, `otherPendingProposals` with the same detail
(revision, changes, affected items with Jira key, subsystem and changed parameters, awaiting count), plus `overlappingProposals` when two proposals
change the same parameter (D-033). The gate itself changes only when a project admin activates a revision.

## The confirm-token flow (write tools)
1. Call the tool **without** `confirmationToken`. Nothing is written. The answer is `status: CONFIRMATION_REQUIRED` with the plan (what would be
   created or posted, plus any warning) and a one-time `confirmationToken` valid 15 minutes.
2. Show the plan to the person and get an explicit yes.
3. Call the tool again with the **same inputs** plus that `confirmationToken`. Answer: `DONE` (or `CREATED` for tasks).
4. Repeating it writes nothing more (`ALREADY_EXECUTED` / `ALREADY_EXISTS` / `ALREADY_REGISTERED`). A wrong, expired or someone else's token, or
   changed inputs, is refused (`INVALID_CONFIRMATION_TOKEN`, `CONFIRMATION_EXPIRED`, `PLAN_CHANGED`): run the dry run again.
5. `propose-revision-from-text` needs "Administer projects" and answers `NO_PERMISSION` at step 1 otherwise. If the server cannot tell who is
   calling (no user in the invocation), every write answers `NO_ACTOR` and writes nothing.

The Forge pages do **not** say whether external MCP clients may call write-verb (`CREATE`) actions. **Tested:** Claude Code called
`propose-revision-from-text` (dry run, then confirmed with the token) and it worked once the site admin had enabled the tools. `create-rid-for-gap` and `comment-on-evidence-issue` were also confirmed over MCP on PEGRV; `create-reverification-tasks` had nothing to create. All four are
covered by unit tests and ran live in Rovo chat.

**Warnings in the dry run (D-033).** The `propose-revision-from-text` plan can carry `warnings` (and the structured `overlappingProposals` and
`fromValueWarnings`): another PROPOSED revision already changes the same parameter, or the stated "from" value differs from the baseline value (or the
baseline records none). They never block: show them to the person, who may still confirm.

## Example prompts per tier (illustrative: prompts only, no recorded output)
- **Read:** "Use MissionPulse: what is the gate status and what blocks it? Cite the timestamp." (`get-gate-status`)
- **Analyse:** "What happens to the gate if we activate the proposed revision?" (`what-if-activation`: gate now vs after, nothing saved)
- **Draft:** "Draft the board minutes." (`draft-board-minutes`: text with a blank decision line)
- **Write:** "Propose revision ICD-POWER-006 with sensor.fov 80 -> 85. Show me the plan and wait for my yes." The client should show the dry-run plan and
  token, then, after your yes, call again with the token.

## Recording client output
Client output is recorded in `docs/evidence/MCP_DEMO.md`. The server log line for a call (`forge logs`) shows only key names, which is how the real MCP invocation shape was learned.
