/**
 * v7.6: the pending-proposal fix shared with the UI (D-031) and the agent tools in three tiers (D-032):
 * analyse (read only), draft (text only) and confirm-first writes. In-memory fake Jira; no network.
 * "Unit-tested" only: none of this has been tried in Rovo chat yet.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFakeJira } from './fake-jira.js';
import * as svc from '../src/service.js';
import { safe } from '../src/errors.js';
import { impactBoard } from '../src/core/gate.js';

const K = 'SCRUM';
const ICD4 = { missionKey: K, revisionId: 'ICD-POWER-004', summary: 's', changesText: 'sensor.fov: 60 -> 75\npower.budget_w: 85 -> 92\npower.redundancy: a -> b' };
async function seeded() { const jira = createFakeJira(); await svc.seedSample(jira, { missionKey: K, actor: 'u1' }); return jira; }
async function proposed() { const jira = await seeded(); await svc.proposeRevision(jira, { ...ICD4, actor: 'admin1' }); return jira; }
const mission = (jira) => structuredClone(jira.state.projectProps[`${K}/missionpulse.mission`]);
const audit = (jira) => jira.state.projectProps[`${K}/missionpulse.audit`].entries;
const snapshot = (jira) => JSON.stringify([jira.state.projectProps, [...jira.state.issues.entries()], jira.state.comments]);
const noIds = (out) => !/admin1|eng1|\buser-1\b|@/.test(JSON.stringify(out)); // account ids and emails must never appear in a tool answer

// ---------------------------------------------------------------- the bug: PROPOSED revision hidden from the tools
test('proposed only: gate stays CLEARED, but every read tool reports the pending proposal (was: 0 awaiting)', async () => {
  const jira = await proposed();
  const gate = await svc.getGateStatus(jira, K);
  assert.equal(gate.gateStatus, 'CLEARED'); // D-026: unchanged until activation
  assert.equal(gate.pendingProposal.revisionId, 'ICD-POWER-004');
  assert.equal(gate.pendingProposal.awaitingImpactAssessment, 4);
  assert.deepEqual(gate.pendingProposal.affected.map((a) => a.evidenceId).sort(), ['EV-001', 'EV-002', 'EV-004', 'EV-006']);
  assert.match(gate.summary, /Pending proposal ICD-POWER-004: 4 item\(s\) need an impact assessment/);
  const a = gate.pendingProposal.affected.find((x) => x.evidenceId === 'EV-001');
  assert.deepEqual([a.subsystem, a.jiraLink.startsWith('/browse/'), a.changedParameters, a.disposition], ['Sensors', true, ['sensor.fov'], 'PENDING']);

  const missing = await svc.getMissingEvidence(jira, K, undefined, 'someone');
  assert.equal(missing.openCount, 0); // nothing blocks the gate today
  assert.equal(missing.queues.awaitingImpactAssessment.length, 4);
  assert.ok(missing.queues.awaitingImpactAssessment.every((q) => q.proposedOnly && q.pendingFor.includes('ICD-POWER-004')));
  assert.equal(missing.pendingProposal.revisionId, 'ICD-POWER-004');

  assert.equal((await svc.getRevisionImpact(jira, K, 'ICD-POWER-004')).pendingProposal.awaitingImpactAssessment, 4);
  assert.equal((await svc.getRiskSummary(jira, K)).pendingProposal.revisionId, 'ICD-POWER-004');
  assert.ok(noIds(gate) && noIds(missing));
});

test('the page and the tools share one function: impactBoard rows equal the tool rows', async () => {
  const jira = await proposed();
  const s = await svc.loadState(jira, K);
  const board = impactBoard(s.evidence, s.mission).find((b) => b.state === 'PROPOSED');
  const tool = (await svc.getGateStatus(jira, K)).pendingProposal;
  assert.deepEqual(board.rows.map((r) => r.evidenceId).sort(), tool.affected.map((a) => a.evidenceId).sort());
});

test('a disposition recorded on the proposal lowers the awaiting count (no stale 4)', async () => {
  const jira = await proposed();
  await svc.recordDisposition(jira, { missionKey: K, evidenceId: 'EV-001', revisionId: 'ICD-POWER-004', decision: 'REVERIFY_REQUIRED', actor: 'eng1' });
  const p = (await svc.getGateStatus(jira, K)).pendingProposal;
  assert.equal(p.awaitingImpactAssessment, 3);
  assert.equal(p.affected.find((a) => a.evidenceId === 'EV-001').disposition, 'REVERIFY_REQUIRED');
});

test('activated: no pending proposal, the same items now await assessment in the gate itself and the gate is BLOCKED', async () => {
  const jira = await proposed();
  await svc.activateRevision(jira, { missionKey: K, revisionId: 'ICD-POWER-004', actor: 'admin1' });
  const gate = await svc.getGateStatus(jira, K);
  assert.equal(gate.gateStatus, 'BLOCKED');
  assert.equal(gate.pendingProposal, null);
  const q = (await svc.getMissingEvidence(jira, K, undefined, 'x')).queues.awaitingImpactAssessment;
  assert.equal(q.length, 4);
  assert.ok(q.every((i) => !i.proposedOnly));
});

test('none: no proposal means pendingProposal is null and the summary says nothing about one', async () => {
  const jira = await seeded();
  const gate = await svc.getGateStatus(jira, K);
  assert.equal(gate.pendingProposal, null);
  assert.doesNotMatch(gate.summary, /Pending proposal/);
});

// ---------------------------------------------------------------- analyse + draft tools
test('what-if-activation: previews the gate after activation and writes nothing', async () => {
  const jira = await proposed();
  const before = snapshot(jira);
  const r = await svc.whatIfActivation(jira, K);
  assert.equal(snapshot(jira), before);
  assert.deepEqual([r.status, r.nothingSaved, r.gateNow, r.gateIfActivated, r.countsIfActivated.IMPACT_ASSESSMENT_REQUIRED], ['WHAT_IF', true, 'CLEARED', 'BLOCKED', 4]);
  assert.equal(r.itemsThatWouldChange.length, 4);
  assert.deepEqual([r.itemsThatWouldChange[0].from, r.itemsThatWouldChange[0].to], ['ACCEPTED', 'IMPACT_ASSESSMENT_REQUIRED']);
  assert.equal(mission(jira).baseline, 'ICD-POWER-003');
});

test('what-if-activation: with dispositions recorded it shows REVERIFY / still-valid, and refuses a non-proposed revision', async () => {
  const jira = await proposed();
  for (const id of ['EV-002', 'EV-004', 'EV-006']) await svc.recordDisposition(jira, { missionKey: K, evidenceId: id, revisionId: 'ICD-POWER-004', decision: 'NO_IMPACT', rationale: 'Analysis envelope unchanged here', actor: 'eng1' });
  await svc.recordDisposition(jira, { missionKey: K, evidenceId: 'EV-001', revisionId: 'ICD-POWER-004', decision: 'REVERIFY_REQUIRED', actor: 'eng1' });
  const r = await svc.whatIfActivation(jira, K, 'ICD-POWER-004');
  assert.equal(r.gateIfActivated, 'BLOCKED');
  assert.deepEqual(r.itemsThatWouldChange.map((c) => [c.evidenceId, c.to]), [['EV-001', 'REVERIFY']]);
  assert.equal((await svc.whatIfActivation(jira, K, 'ICD-POWER-003')).status, 'NO_PROPOSED_REVISION');
  assert.equal((await svc.whatIfActivation(await seeded(), K)).status, 'NO_PROPOSED_REVISION');
});

test('compare-interface-revisions adds a summary and the subsystem impact', async () => {
  const jira = await proposed();
  const r = await svc.compareRevisions(jira, K, 'ICD-POWER-003', 'ICD-POWER-004');
  assert.match(r.summary, /3 parameter change\(s\) across 1 revision\(s\); 4 evidence item\(s\) affected/);
  assert.deepEqual(r.blastRadiusBySubsystem.find((b) => b.subsystem === 'Power'), { subsystem: 'Power', count: 2 });
});

test('board questions: ranked, Critical RID first, pending proposal asked about, nothing recorded', async () => {
  const jira = await proposed();
  await svc.raiseRid(jira, { missionKey: K, input: { title: 'Thermal margin', severity: 'Critical', dueDate: '2020-01-01' }, actor: 'rev' });
  await svc.raiseRid(jira, { missionKey: K, input: { title: 'Docs', severity: 'Minor' }, actor: 'rev' });
  const before = snapshot(jira);
  const r = await svc.getBoardQuestions(jira, K);
  assert.equal(snapshot(jira), before);
  assert.deepEqual(r.questions.map((q) => q.rank), r.questions.map((_, i) => i + 1));
  assert.equal(r.questions[0].topic, 'RID');
  assert.match(r.questions[0].question, /Critical RID/);
  assert.ok(r.questions.some((q) => q.topic === 'Change control' && /ICD-POWER-004 is proposed/.test(q.question)));
  assert.ok(noIds(r));
});

test('overdue RID reminder drafts: one text per owner, unassigned flagged, nothing sent or written', async () => {
  const jira = await seeded();
  const a = await svc.raiseRid(jira, { missionKey: K, input: { title: 'Thermal margin', severity: 'Major', dueDate: '2020-01-01', ownerAccountId: 'acc-9' }, actor: 'rev' });
  await svc.raiseRid(jira, { missionKey: K, input: { title: 'No owner', severity: 'Minor', dueDate: '2020-02-01' }, actor: 'rev' });
  await svc.raiseRid(jira, { missionKey: K, input: { title: 'Future', severity: 'Minor', dueDate: '2999-01-01' }, actor: 'rev' });
  const before = snapshot(jira);
  const r = await svc.getRidReminderDrafts(jira, K);
  assert.equal(snapshot(jira), before);
  assert.equal(r.draftCount, 2);
  const owned = r.overdueDrafts.find((d) => d.owner === 'Owner acc-9');
  assert.deepEqual(owned.rids, [a.rid]);
  assert.match(owned.text, /Nothing has been sent/);
  assert.ok(r.overdueDrafts.some((d) => d.owner === 'Unassigned' && /no owner/.test(d.text)));
  assert.ok(!JSON.stringify(r).includes('Future'));
});

test('impact rationale suggestions: labelled as a suggestion, per pending item, no disposition recorded', async () => {
  const jira = await proposed();
  await svc.recordDisposition(jira, { missionKey: K, evidenceId: 'EV-001', revisionId: 'ICD-POWER-004', decision: 'REVERIFY_REQUIRED', actor: 'eng1' });
  const before = snapshot(jira);
  const r = await svc.getRationaleSuggestions(jira, K);
  assert.equal(snapshot(jira), before);
  assert.equal(r.label, 'Suggestion for the engineer, not a disposition.');
  assert.equal(r.suggestions.length, 3); // EV-001 is already decided
  assert.ok(r.suggestions.every((s) => s.label === r.label && /not a disposition|engineer/i.test(s.decisionBelongsTo)));
  assert.match(r.suggestions.find((s) => s.evidenceId === 'EV-004').context, /power\.budget_w: 85 -> 92/);
  assert.equal((await svc.getRationaleSuggestions(await seeded(), K)).status, 'NOTHING_TO_ASSESS');
});

test('board minutes draft: facts and ranked questions, decision line left blank, nothing recorded', async () => {
  const jira = await proposed();
  const before = snapshot(jira);
  const r = await svc.getBoardMinutesDraft(jira, K, undefined);
  assert.equal(snapshot(jira), before);
  assert.match(r.minutes, /DECISION \(review board\): <to be recorded by the board>/);
  assert.match(r.minutes, /Proposed revision ICD-POWER-004: 4 affected, 4 awaiting impact assessment/);
  assert.match(r.minutes, /QUESTIONS FOR THE BOARD/);
});

// ---------------------------------------------------------------- confirm-first write: propose-revision-from-text
const PROPOSE = { missionKey: K, revisionId: 'ICD-POWER-005', summary: 'FOV up', changesText: 'sensor.fov: 60 -> 80; power.budget_w: 85 -> 95' };

test('propose from text, permission denied: refused with a clear message at the dry run, nothing written', async () => {
  const jira = await seeded();
  jira.denyProjectWrites = true;
  const before = snapshot(jira);
  const r = await safe(() => svc.proposeRevisionFromText(jira, { ...PROPOSE, actor: 'eng1' }));
  assert.deepEqual([r.status, r.code], ['REFUSED', 'NO_PERMISSION']);
  assert.match(r.message, /Administer projects/);
  assert.equal(snapshot(jira), before);
});

test('propose from text: dry run writes nothing; confirm creates PROPOSED only, with an audit entry for the real actor', async () => {
  const jira = await seeded();
  const before = JSON.stringify(mission(jira));
  const plan = await svc.proposeRevisionFromText(jira, { ...PROPOSE, actor: 'admin1' });
  assert.deepEqual([plan.status, plan.dryRun, plan.nothingWritten, plan.willNeedImpactAssessment], ['CONFIRMATION_REQUIRED', true, true, 3]);
  assert.ok(plan.confirmationToken);
  assert.equal(JSON.stringify(mission(jira)), before);
  assert.equal(jira.state.comments.length, 0);

  const done = await svc.proposeRevisionFromText(jira, { ...PROPOSE, actor: 'admin1', confirmationToken: plan.confirmationToken });
  assert.equal(done.status, 'DONE');
  const m = mission(jira);
  const rev = m.revisions.find((r) => r.id === 'ICD-POWER-005');
  assert.deepEqual([rev.state, m.baseline], ['PROPOSED', 'ICD-POWER-003']); // never active
  assert.ok(sampleStatuses(jira).every((s) => s === 'ACCEPTED')); // no evidence status changed
  assert.equal(audit(jira).filter((e) => e.action === 'REVISION_PROPOSED' && e.actor === 'admin1' && e.object === 'ICD-POWER-005').length, 1);
  assert.equal((await svc.getGateStatus(jira, K)).gateStatus, 'CLEARED');
});
const sampleStatuses = (jira) => [...jira.state.issues.values()].filter((i) => i.property).map((i) => i.property.status);

test('propose from text is idempotent and guarded: same token twice, wrong token, other user, changed input, already registered', async () => {
  const jira = await seeded();
  const plan = await svc.proposeRevisionFromText(jira, { ...PROPOSE, actor: 'admin1' });
  const args = { ...PROPOSE, actor: 'admin1', confirmationToken: plan.confirmationToken };
  assert.equal((await svc.proposeRevisionFromText(jira, { ...args, confirmationToken: 'guess' })).status, 'INVALID_CONFIRMATION_TOKEN');
  assert.equal((await svc.proposeRevisionFromText(jira, { ...args, actor: 'admin2' })).status, 'INVALID_CONFIRMATION_TOKEN'); // someone else's plan
  assert.equal((await svc.proposeRevisionFromText(jira, { ...args, changesText: 'sensor.fov: 60 -> 99' })).status, 'PLAN_CHANGED');
  assert.equal((await svc.proposeRevisionFromText(jira, args)).status, 'DONE');
  assert.equal((await svc.proposeRevisionFromText(jira, args)).status, 'ALREADY_REGISTERED'); // the same confirmed call again writes nothing
  assert.equal(mission(jira).revisions.filter((r) => r.id === 'ICD-POWER-005').length, 1);
  assert.equal(audit(jira).filter((e) => e.action === 'REVISION_PROPOSED').length, 1);
  assert.equal((await svc.proposeRevisionFromText(jira, { ...PROPOSE, actor: 'admin1' })).status, 'ALREADY_REGISTERED'); // new dry run: nothing to confirm
});

test('write tools refuse when the caller cannot be identified (no actor) and when the token expired', async () => {
  const jira = await seeded();
  const r = await safe(() => svc.proposeRevisionFromText(jira, { ...PROPOSE, actor: 'unknown' }));
  assert.deepEqual([r.status, r.code], ['REFUSED', 'NO_ACTOR']);
  let t = 1_000_000;
  const env = { now: () => t, newToken: () => 'tok-1' };
  const plan = await svc.proposeRevisionFromText(jira, { ...PROPOSE, actor: 'admin1', env });
  t += 16 * 60 * 1000;
  assert.equal((await svc.proposeRevisionFromText(jira, { ...PROPOSE, actor: 'admin1', env, confirmationToken: plan.confirmationToken })).status, 'CONFIRMATION_EXPIRED');
  assert.equal(mission(jira).revisions.some((x) => x.id === 'ICD-POWER-005'), false);
});

// ---------------------------------------------------------------- confirm-first write: create-rid-for-gap
async function withGap(jira) {
  const ev = [...jira.state.issues.values()].find((i) => i.property && i.property.evidenceId === 'EV-003');
  await svc.updateEvidenceDetails(jira, { missionKey: K, issueKey: ev.key, input: { requirementId: '', method: 'Inspection', subsystem: 'Structures', parameters: 'dock.clearance_deg' }, actor: 'eng1' });
}

test('create RID for a gap: dry run writes nothing, confirm raises one RID, audit actor, second confirm and new dry run create no duplicate', async () => {
  const jira = await seeded();
  await withGap(jira);
  const rids = () => [...jira.state.issues.values()].filter((i) => i.fields.labels.includes('RID'));
  const plan = await svc.createRidForGap(jira, { missionKey: K, evidenceId: 'EV-003', severity: 'Major', actor: 'rev1' });
  assert.equal(plan.status, 'CONFIRMATION_REQUIRED');
  assert.equal(plan.willCreate.title, 'RID: Traceability gap NO_REQUIREMENT_ID on EV-003');
  assert.match(plan.warning, /blocks the CDR gate/);
  assert.equal(rids().length, 0);

  const args = { missionKey: K, evidenceId: 'EV-003', severity: 'Major', actor: 'rev1', confirmationToken: plan.confirmationToken };
  const done = await svc.createRidForGap(jira, args);
  assert.equal(done.status, 'DONE');
  assert.equal(rids().length, 1);
  assert.equal(audit(jira).filter((e) => e.action === 'RID_RAISED' && e.actor === 'rev1').length, 1);
  assert.equal((await svc.createRidForGap(jira, args)).status, 'ALREADY_EXISTS'); // the same confirmed call again writes nothing
  assert.equal((await svc.createRidForGap(jira, { ...args, confirmationToken: undefined })).status, 'ALREADY_EXISTS');
  assert.equal(rids().length, 1);
  assert.equal((await svc.getGateStatus(jira, K)).gateStatus, 'BLOCKED'); // an open RID blocks; only a person closes it
});

test('create RID for a gap: refuses an item without a gap, an unknown item and an unclear gap', async () => {
  const jira = await seeded();
  assert.equal((await safe(() => svc.createRidForGap(jira, { missionKey: K, evidenceId: 'EV-001', actor: 'rev1' }))).code, 'NO_GAP');
  assert.equal((await safe(() => svc.createRidForGap(jira, { missionKey: K, evidenceId: 'EV-999', actor: 'rev1' }))).code, 'EVIDENCE_NOT_FOUND');
  await withGap(jira);
  assert.equal((await safe(() => svc.createRidForGap(jira, { missionKey: K, evidenceId: 'EV-003', gap: 'NO_VERIFICATION_METHOD', actor: 'rev1' }))).code, 'GAP_UNCLEAR');
});

// ---------------------------------------------------------------- confirm-first write: comment-on-evidence-issue
test('comment on evidence: dry run shows the text and posts nothing; confirm posts once; audit actor; no status change', async () => {
  const jira = await seeded();
  const args = { missionKey: K, evidenceId: 'EV-001', comment: 'Please attach the TVAC report.', actor: 'rev1' };
  const plan = await svc.commentOnEvidenceIssue(jira, args);
  assert.equal(plan.status, 'CONFIRMATION_REQUIRED');
  assert.match(plan.willComment.text, /Please attach the TVAC report\./);
  assert.equal(jira.state.comments.length, 0);
  const done = await svc.commentOnEvidenceIssue(jira, { ...args, confirmationToken: plan.confirmationToken });
  assert.equal(done.status, 'DONE');
  assert.equal(jira.state.comments.length, 1);
  assert.ok(jira.state.comments[0].lines.includes('Please attach the TVAC report.'));
  assert.equal((await svc.commentOnEvidenceIssue(jira, { ...args, confirmationToken: plan.confirmationToken })).status, 'ALREADY_EXECUTED');
  assert.equal(jira.state.comments.length, 1);
  assert.equal(audit(jira).filter((e) => e.action === 'EVIDENCE_COMMENTED' && e.actor === 'rev1').length, 1);
  assert.ok(sampleStatuses(jira).every((s) => s === 'ACCEPTED'));
});

test('comment on evidence: empty, too long and unknown evidence are refused; a Jira 403 becomes NO_PERMISSION', async () => {
  const jira = await seeded();
  assert.equal((await safe(() => svc.commentOnEvidenceIssue(jira, { missionKey: K, evidenceId: 'EV-001', comment: '  ', actor: 'r' }))).code, 'INPUT_REQUIRED');
  assert.equal((await safe(() => svc.commentOnEvidenceIssue(jira, { missionKey: K, evidenceId: 'EV-001', comment: 'x'.repeat(1001), actor: 'r' }))).code, 'COMMENT_TOO_LONG');
  assert.equal((await safe(() => svc.commentOnEvidenceIssue(jira, { missionKey: K, evidenceId: 'EV-404', comment: 'hi', actor: 'r' }))).code, 'EVIDENCE_NOT_FOUND');
  const args = { missionKey: K, evidenceId: 'EV-001', comment: 'hello', actor: 'r' };
  const plan = await svc.commentOnEvidenceIssue(jira, args);
  jira.addComment = async () => { const e = new Error('403'); e.status = 403; throw e; };
  const res = await safe(() => svc.commentOnEvidenceIssue(jira, { ...args, confirmationToken: plan.confirmationToken }));
  assert.deepEqual([res.status, res.code], ['REFUSED', 'NO_PERMISSION']);
});

// ---------------------------------------------------------------- registration
test('manifest: every new tool is an action, an MCP tool, an agent action and a skill dependency; function keys are <= 23 chars', () => {
  const manifest = readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const NEW = ['what-if-activation', 'get-board-questions', 'draft-rid-reminders', 'suggest-impact-rationale', 'draft-board-minutes', 'propose-revision-from-text', 'create-rid-for-gap', 'comment-on-evidence-issue'];
  for (const n of NEW) {
    assert.equal([...manifest.matchAll(new RegExp(`^\\s+- ${n}$`, 'gm'))].length, 3, `${n}: mcp + agent + skill`);
    assert.match(manifest, new RegExp(`- key: ${n}\\n\\s+name:`));
  }
  for (const m of manifest.matchAll(/^\s+- key: (rv-[a-z-]+)$/gm)) assert.ok(m[1].length <= 23, `${m[1]} is ${m[1].length} chars`);
  const agent = manifest.slice(manifest.indexOf('rovo:agent:'), manifest.indexOf('# ---- Actions'));
  const starters = agent.slice(agent.indexOf('conversationStarters:'), agent.indexOf('      actions:'));
  assert.equal((starters.match(/^\s+- /gm) || []).length, 8, 'eight conversation starters');
  assert.match(agent, /never say the gate is clear or "all clear" without also mentioning a\s+pending proposal/);
  assert.match(agent, /never accept or reject evidence, never record an impact disposition/);
});

// ---------------------------------------------------------------- D-033: pending proposal detail, overlap and "from" warnings
const addProposal = (jira, id, changesText) => svc.proposeRevision(jira, { missionKey: K, revisionId: id, summary: 's', changesText, actor: 'admin1' });

test('D-033 (a): gate status gives full detail for EVERY pending proposal, not only the first', async () => {
  const jira = await proposed(); // ICD-POWER-004
  await addProposal(jira, 'ICD-POWER-005', 'sensor.fov: 75 -> 80');
  const gate = await svc.getGateStatus(jira, K);
  assert.equal(gate.gateStatus, 'CLEARED');
  assert.equal(gate.pendingProposal.revisionId, 'ICD-POWER-004');
  assert.equal(gate.otherPendingProposals.length, 1);
  const o = gate.otherPendingProposals[0];
  assert.equal(o.revisionId, 'ICD-POWER-005');
  assert.deepEqual(o.changes, [{ parameter: 'sensor.fov', from: '75', to: '80' }]);
  assert.ok(o.awaitingImpactAssessment > 0 && o.awaitingImpactAssessment === o.affected.length);
  const a = o.affected[0];
  assert.ok(a.evidenceId && a.jiraIssue && a.jiraLink.startsWith('/browse/') && a.subsystem && a.changedParameters.includes('sensor.fov'));
  assert.ok(noIds(gate));
});

test('D-033 (b): overlapping proposals on the same parameter are listed by gate status and warned in the dry run, which can still be confirmed', async () => {
  const jira = await proposed(); // 004 changes sensor.fov
  await addProposal(jira, 'ICD-POWER-005', 'sensor.fov: 75 -> 80');
  const gate = await svc.getGateStatus(jira, K);
  assert.equal(gate.overlappingProposals.length, 1);
  assert.equal(gate.overlappingProposals[0].parameter, 'sensor.fov');
  assert.deepEqual(gate.overlappingProposals[0].revisions.map((r) => r.revisionId), ['ICD-POWER-004', 'ICD-POWER-005']);

  const req = { missionKey: K, revisionId: 'ICD-POWER-006', summary: 'fov', changesText: 'sensor.fov: 80 -> 85', actor: 'admin1' };
  const plan = await svc.proposeRevisionFromText(jira, req);
  assert.equal(plan.status, 'CONFIRMATION_REQUIRED'); // a warning, not a block
  assert.deepEqual(plan.overlappingProposals[0].revisions.map((r) => r.revisionId), ['ICD-POWER-004', 'ICD-POWER-005']);
  assert.match(plan.warning, /warning/);
  assert.ok(plan.warnings.some((w) => /^OVERLAP: sensor\.fov/.test(w)));
  const done = await svc.proposeRevisionFromText(jira, { ...req, confirmationToken: plan.confirmationToken });
  assert.deepEqual([done.status, done.outcome], ['DONE', 'PROPOSED']);
  assert.equal((await svc.getGateStatus(jira, K)).otherPendingProposals.length, 2);
});

test('D-033: no overlap means no overlap fields (an unknown "from" still warns)', async () => {
  const jira = await seeded();
  const plan = await svc.proposeRevisionFromText(jira, { ...PROPOSE, changesText: 'power.budget_w: 85 -> 95', actor: 'admin1' });
  assert.ok(plan.warnings.every((w) => !/^OVERLAP/.test(w)));
  assert.equal(plan.overlappingProposals.length, 0);
  assert.equal((await svc.getGateStatus(jira, K)).overlappingProposals, undefined);
});

test('D-033 (c): "from" is compared with the baseline value; a difference or an unknown parameter warns but does not block', async () => {
  const jira = await seeded();
  // The sample baseline records no parameter values, so every "from" is unknown.
  const unknown = await svc.proposeRevisionFromText(jira, { ...PROPOSE, actor: 'admin1' });
  assert.equal(unknown.status, 'CONFIRMATION_REQUIRED');
  assert.ok(unknown.fromValueWarnings.every((w) => w.kind === 'UNKNOWN_PARAMETER'));
  assert.equal(unknown.fromValueWarnings.length, 2);

  // Activate a revision that sets sensor.fov to 75 (the humans' steps are done directly on the store, as the page would).
  const m = mission(jira);
  m.revisions.push({ id: 'ICD-POWER-004', state: 'ACTIVE', changes: [{ parameter: 'sensor.fov', from: '60', to: '75 deg' }] });
  m.revisions.find((r) => r.id === 'ICD-POWER-003').state = 'SUPERSEDED';
  m.baseline = 'ICD-POWER-004';
  jira.state.projectProps[`${K}/missionpulse.mission`] = m;
  const req = { missionKey: K, revisionId: 'ICD-POWER-007', changesText: 'sensor.fov: 80 -> 85', actor: 'admin1' };
  const differs = await svc.proposeRevisionFromText(jira, req);
  assert.equal(differs.status, 'CONFIRMATION_REQUIRED');
  const w = differs.fromValueWarnings[0];
  assert.deepEqual([w.kind, w.statedFrom, w.baselineValue, w.baselineSetBy], ['DIFFERS', '80', '75 deg', 'ICD-POWER-004']);
  assert.ok(differs.warnings.some((x) => /^FROM VALUE: /.test(x)));
  // A matching "from" (unit-lenient: "75" matches "75 deg") gives no from-warning.
  const ok = await svc.proposeRevisionFromText(jira, { ...req, revisionId: 'ICD-POWER-008', changesText: 'sensor.fov: 75 -> 85' });
  assert.equal(ok.fromValueWarnings, undefined);
});
