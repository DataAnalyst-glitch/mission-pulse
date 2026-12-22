# MissionPulse over MCP

MissionPulse exposes its 20 tools through a Forge `rovo:mcp` module, so an external MCP client can use the same tools as the Rovo agent.
This page is the short version. The full procedure, other clients and the official sources are in [MCP_CONNECT.md](MCP_CONNECT.md).
What was verified is in [evidence/MCP_DEMO.md](evidence/MCP_DEMO.md) and [evidence/TOOLS.md](evidence/TOOLS.md).

## Why MCP
- **Same tools, any client.** Engineers can ask about the gate from the tool they already work in (for example Claude Code) instead of opening a separate page.
- **One implementation.** The Rovo agent and MCP call the same code, so an answer cannot differ by client.
- **Human decisions stay human.** No tool accepts evidence, records an impact disposition, closes a RID or clears a gate. Over MCP that is still true.

## Connect Claude Code
Before you start, a site admin must install the app, have Rovo active, and switch the tools on under
Atlassian Administration > Apps > Sites > (site) > Connected apps > MissionPulse > Tools. It is off by default. Details: [MCP_CONNECT.md](MCP_CONNECT.md).

1. The endpoint is `https://mcp.atlassian.com/forge/3e9da7b7-dfeb-4f1e-9bbc-9a48c51d6b56`; the pattern is `https://mcp.atlassian.com/forge/<appId>`, where `<appId>` is the UUID in `app.id` of `manifest.yml` (the part after `ari:cloud:ecosystem::app/`).
2. Add the server:
   ```
   claude mcp add --transport http missionpulse https://mcp.atlassian.com/forge/3e9da7b7-dfeb-4f1e-9bbc-9a48c51d6b56
   ```
   The `--transport http` form is the one in `docs/MCP_CONNECT.md`, taken from the Forge MCP pages listed there, and it is the command that was used for the verified connection.
3. Start Claude Code and run `/mcp`. Choose `missionpulse` and sign in with Atlassian in the browser (OAuth consent: pick the site, review scopes and tools, approve).
4. Expect `/mcp` to show the server `missionpulse` as connected and authenticated with **20 tools**. This was observed by the owner with Claude Code.

The connection is verified with Claude Code. General patterns for other MCP clients (Cursor, VS Code, a Claude connector) are in MCP_CONNECT.md.
Nothing is pasted here that contains a token or an install link; you complete sign-in in the browser yourself.

## Permissions
Tools run with **the signed-in user's own Jira permissions**. If the user cannot do something in Jira, the tool cannot do it for them.
`propose-revision-from-text` additionally needs "Administer projects" and answers `NO_PERMISSION` otherwise. A user who has never opened Mission Gate and clicked
"Allow access" gets `CONSENT_REQUIRED` with that instruction.

## Write safety (the four write tools)
`propose-revision-from-text`, `create-reverification-tasks`, `create-rid-for-gap` and `comment-on-evidence-issue` are confirm-first:
1. **Dry run.** Call without `confirmationToken`. Nothing is written. The answer is a plan (what would be created or posted, plus any warning) and a one-time token.
2. **Token.** It is valid for **15 minutes**, works once, and is bound to **the user who asked for the plan** and to **that exact input**. Another user, a changed input or an expired token is refused (`INVALID_CONFIRMATION_TOKEN`, `PLAN_CHANGED`, `CONFIRMATION_EXPIRED`).
3. **Confirm.** After an explicit yes from the person, call again with the same inputs and the token.
4. **Idempotent.** Repeating the call writes nothing more.
5. **Audit.** Each write adds an audit entry with the real acting user. If the server cannot tell who is calling, the write is refused (`NO_ACTOR`).

## What is verified
- Over MCP with Claude Code: OAuth sign-in and all 20 tools (development, project PEGRV, sample data). Names: `get-gate-status`, `get-missing-evidence`, `get-open-rids`, `get-impact-dispositions`, `get-traceability-gaps`, `get-revision-impact`, `compare-interface-revisions`, `get-mission-risk-summary`, `get-team-impact`, `get-mission-audit-trail`, `get-space-weather`, `what-if-activation`, `get-board-questions`, `draft-rid-reminders`, `suggest-impact-rationale`, `draft-board-minutes`, `create-reverification-tasks`, `create-rid-for-gap`, `comment-on-evidence-issue` and `propose-revision-from-text`. `create-reverification-tasks` returned NOTHING_TO_CREATE, so no confirmed call was possible for it.
- All 20 tools are exposed over MCP and covered by unit tests (`test/mcp-registry.test.js` and the tool tests); all 20 also ran live in Rovo chat and over MCP.
- `rovo:mcp` is documented by Atlassian as a Preview module, and write tools reaching external clients depend on the site admin's tool settings.
