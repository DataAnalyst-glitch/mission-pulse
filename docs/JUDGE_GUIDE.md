# Judge guide: the 5-minute path

> **Names used**
> - **MissionPulse** is the app.
> - **mission-pulse** is its technical name on the Atlassian install page and in the Forge developer console. Same app.
> - **Mission Gate** is the Jira project page the app adds (the page is named "Mission Gate").
> - **PEGASUS** is the fictional sample mission loaded by the "Load PEGASUS sample mission" button. SAMPLE DATA, not a real mission.

All data below is the fictional **PEGASUS** sample mission (baseline ICD-POWER-003, gate CDR, evidence EV-001 to EV-006). It describes no real spacecraft or supplier.
MissionPulse v7.7.0 (the code version) is deployed to the production environment as Forge app version 3.1.0 (see D-036 in [decisions.md](decisions.md)). The live checks recorded in the evidence files were done on the **development** environment; the Confluence publish was also verified once on production.

## The path (one route, about 5 minutes)
1. **Install.** Use the one-click install link in the [README](../README.md#install-one-click), choose your Jira site and approve the permissions. To try step 9, also install the app in Confluence on the same site and make sure at least one Confluence space exists.
2. **Open a project.** Open an existing Jira software project, or create one.
3. **Open Mission Gate.** Open the **Mission Gate** project page. The first time, Forge asks for permission: choose **Allow access**.
4. **Load the sample.** Choose **Load PEGASUS sample mission**.
   *Expect:* the **Gate Overview** tab shows **CLEARED**, 6 of 6 evidence items accepted. The sample is pre-accepted so the demo starts clear, and its acceptance record says so.
5. **Propose a change.** Open the **Revision Impact** tab, choose **Use sample ICD-POWER-004**, then **Propose revision** (needs the "Administer projects" permission; use **Preview impact** first if you like).
   *Expect:* ICD-POWER-004 is **Proposed**. The gate stays **CLEARED**, but 4 items show *Impact assessment required*. The sample changes `sensor.fov` 60 to 75 deg, `power.budget_w` 85 to 92 and `power.redundancy` single string to hot standby.
6. **Ask the Rovo agent (optional).** In Rovo chat pick **MissionPulse Agent** and ask "What is the gate status for the mission? List every pending proposal." (right after step 5 it names the pending proposal and its 4 items instead of an all-clear), or "What happens to the gate if we activate the proposed revision?" (CLEARED now, BLOCKED after; nothing saved). More prompts: [ROVO_AGENT.md](ROVO_AGENT.md). To try MCP instead, see [MCP.md](MCP.md); a site admin must first enable the tools.
7. **Record dispositions.** For each item choose **Re-verify required** or **No impact** (No impact needs a written rationale of at least 10 characters).
8. **Activate.** Choose **Approve and activate ICD-POWER-004** (needs "Administer projects").
   *Expect:* ICD-POWER-004 is Active and the gate turns **BLOCKED** while items still await assessment or re-verification. Only Re-verify items get tasks; the page offers **Create N re-verification tasks**. Evidence can then be accepted only by a person other than its submitter, with a rationale; two users are needed to see that.
9. **Publish to Confluence (optional).** Open the **Review Board** tab, choose **Choose Confluence space**, select a space, then **Publish Gate Review Pack to <space>**.
   *Expect:* a "Page created" message with the page title. Verified on the production environment on 15 Dec 2026 (one demo site, one space): Publish returned "Page created", titled "MissionPulse Gate Review Pack: <mission name>". It needs the app installed in Confluence on the same site and at least one space.

**Gate Guard (optional, needs a workflow edit).** Add the **MissionPulse Gate Guard** validator to a workflow transition. With the gate BLOCKED, moving the **Gate Review** issue to Done is refused. Verified live for the blocked path ([evidence/GATE_GUARD_ONBOARDING.md](evidence/GATE_GUARD_ONBOARDING.md)); the allowed path when CLEARED is covered by unit tests.

## What to remember
- Humans decide. No tool accepts evidence, records a disposition, closes a RID or clears a gate.
- 20 tools: all exercised live in Rovo, all 20 also over MCP (Claude Code, development, PEGRV: the 11 read tools, `what-if-activation`, `get-board-questions`, the 3 draft tools and the 4 write tools; `create-reverification-tasks` had nothing to create), all 20 covered by the 170 unit tests; `draft-rid-reminders` found no overdue RIDs and drafted nothing ([evidence/TOOLS.md](evidence/TOOLS.md)). Publishing the Confluence pack was verified on development and on production once.
- Gate names are NASA-style / ESA-style names.
