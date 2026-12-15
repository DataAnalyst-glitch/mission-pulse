# Judge guide: the 5-minute path

All data below is the fictional **PEGASUS** sample mission (baseline ICD-POWER-003, gate CDR, evidence EV-001 to EV-006). It describes no real spacecraft or supplier.
MissionPulse v7.7.0 is deployed to the production environment. The live checks recorded in the evidence files were done on the **development** environment.

## 0. Install
**Install link: provided in the Devpost submission.** (No install link is stored in this repository.)
Install the app on a Jira site, open any Jira project, and open **Mission Gate** once and click "Allow access". To try the Confluence step, install on Confluence too.

## 1. Open Mission Gate on sample data (30 s)
Open **Mission Gate** in the project and choose **Load PEGASUS sample mission**. Gate Overview shows **CLEARED**, 6 of 6 evidence items accepted.
The sample is pre-accepted so the demo starts clear, and its acceptance record says so.

## 2. The revision-impact flow (2 min)
1. **Revision Impact** tab, "Use sample ICD-POWER-004", register it. It is **Proposed**: the gate stays CLEARED, but 4 items now show *Impact assessment required*.
   The sample changes `sensor.fov` 60 to 75 deg, `power.budget_w` 85 to 92 and `power.redundancy` single string to hot standby.
2. An engineer records a **disposition** per item: re-verify required, or no impact with a rationale.
3. A project admin uses **Approve & activate**. The gate turns **BLOCKED**, and only re-verify items get tasks.
4. Evidence can then be accepted only by a person other than its submitter, with a rationale. Two users are needed to see this.

## 3. Gate Guard (1 min)
Add the **MissionPulse Gate Guard** validator to a workflow transition in the project. With the gate BLOCKED, moving the **Gate Review** issue to Done is refused.
Recorded as verified live for the blocked path ([evidence/GATE_GUARD_ONBOARDING.md](evidence/GATE_GUARD_ONBOARDING.md)); the allowed path when CLEARED is unit-tested only.

## 4. Ask the Rovo agent (1 min)
In Rovo chat, pick **MissionPulse Agent** and ask:
- "What is the gate status for the mission? List every pending proposal." It names the pending proposal and its 4 items instead of an all-clear.
- "What happens to the gate if we activate the proposed revision?" Gate CLEARED now, BLOCKED after; nothing saved.

More prompts: [ROVO_AGENT.md](ROVO_AGENT.md).

## 5. Connect over MCP (optional, 30 s plus admin setup)
A site admin must first enable the tools under Connected apps > MissionPulse > Tools (off by default). Then:
```
claude mcp add --transport http missionpulse https://mcp.atlassian.com/forge/3e9da7b7-dfeb-4f1e-9bbc-9a48c51d6b56
```
(The UUID is `app.id` in `manifest.yml`.) Run `/mcp`, sign in with Atlassian in the browser, and expect `missionpulse` connected with 20 tools.
Ask the same gate-status question. Details and write safety: [MCP.md](MCP.md).

## 6. Publish (optional, needs the Confluence install)
**Review Board** tab, "Publish Gate Review Pack", choose a space: one Confluence page with the mission, gate, evidence matrix and Jira links.
Verified on the production environment on 15 Dec 2026 (one demo site, one space): Publish returned "Page created", titled "MissionPulse Gate Review Pack: <mission name>". It needs the app installed in Confluence on the same site and at least one space.

## What to remember
- Humans decide. No tool accepts evidence, records a disposition, closes a RID or clears a gate.
- Verified live: only the items listed in [evidence/](evidence/). Everything else is unit-tested only ([evidence/TOOLS.md](evidence/TOOLS.md)).
- Not claimed: Teamwork Graph, live conjunction data, a Marketplace listing, or any NASA/ESA/ECSS compliance.
