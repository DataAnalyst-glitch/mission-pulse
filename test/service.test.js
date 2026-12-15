import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeJira } from './fake-jira.js';
import * as svc from '../src/service.js';
import { registerAndAssess, createTasks, submitAndAccept } from './helpers.js';

/** Seed the sample, then return the fake Jira. */
async function seeded() {
  const jira = createFakeJira();
  await svc.seedSample(jira, { missionKey: 'PEGASUS', actor: 'u1' });
  return jira;
}
const ICD4 = { missionKey: 'PEGASUS', revisionId: 'ICD-POWER-004', summary: 's', actor: 'u1',
  changesText: 'sensor.fov: 60 -> 75\npower.budget_w: 85 -> 92\npower.redundancy: single -> hot standby' };

test('seed: dry run writes nothing; apply creates 6 evidence issues + a Gate Review issue; second apply is a no-op', async () => {
  const jira = createFakeJira();
  const dry = await svc.seedSample(jira, { missionKey: 'PEGASUS', actor: 'u', dryRun: true });
  assert.equal(dry.status, 'DRY_RUN');
  assert.equal(dry.issuesToCreate.length, 7, '6 evidence + the Gate Review issue');
  assert.equal(jira.state.issues.size, 0);
  const first = await svc.seedSample(jira, { missionKey: 'PEGASUS', actor: 'u' });
  assert.equal(first.created.length, 7);
  const second = await svc.seedSample(jira, { missionKey: 'PEGASUS', actor: 'u' });
  assert.equal(second.created.length, 0);
  assert.equal(jira.state.issues.size, 7);
  assert.ok([...jira.state.issues.values()].every((i) => i.fields.summary.startsWith('[SAMPLE]')));
});

test('fresh sample gate is CLEARED; unconfigured mission says so', async () => {
  const jira = await seeded();
  assert.equal((await svc.getGateStatus(jira, 'PEGASUS')).gateStatus, 'CLEARED');
  assert.equal((await svc.getGateStatus(createFakeJira(), 'PEGASUS')).status, 'NOT_CONFIGURED');
});

test('proposing ICD-POWER-004: preview writes nothing; proposing changes NO status; activating blocks with IMPACT_ASSESSMENT_REQUIRED', async () => {
  const jira = await seeded();
  const preview = await svc.proposeRevision(jira, { ...ICD4, dryRun: true });
  assert.equal(preview.status, 'PREVIEW');
  assert.equal(preview.impact.affected.length, 4);
  assert.equal((await svc.getGateStatus(jira, 'PEGASUS')).gateStatus, 'CLEARED');

  const done = await svc.proposeRevision(jira, ICD4);
  assert.equal(done.status, 'PROPOSED');
  assert.equal(done.needAssessment, 4);
  const stillClear = await svc.getGateStatus(jira, 'PEGASUS');
  assert.equal(stillClear.gateStatus, 'CLEARED', 'a proposal alone never blocks or changes the active baseline');
  assert.equal(stillClear.currentBaseline, 'ICD-POWER-003');
  assert.ok([...jira.state.issues.values()].filter((i) => i.property).every((i) => i.property.status === 'ACCEPTED'), 'no evidence was rewritten');

  const act = await svc.activateRevision(jira, { missionKey: 'PEGASUS', revisionId: 'ICD-POWER-004', actor: 'admin1' });
  assert.equal(act.status, 'ACTIVATED');
  assert.equal(act.gateAfter, 'BLOCKED');
  assert.equal(act.awaitingAssessment, 4);
  const gate = await svc.getGateStatus(jira, 'PEGASUS');
  assert.equal(gate.gateStatus, 'BLOCKED');
  assert.equal(gate.statusCounts.IMPACT_ASSESSMENT_REQUIRED, 4);
  assert.equal(gate.statusCounts.REVERIFY, 0, 'never auto-REVERIFY');
  assert.match(gate.blockedBecause, /4 await an impact assessment/);
  assert.equal(gate.currentBaseline, 'ICD-POWER-004');
  assert.equal((await svc.getRiskSummary(jira, 'PEGASUS')).riskLevel, 'CRITICAL');
  const m = await jira.loadMission('PEGASUS');
  assert.deepEqual(m.revisions.map((r) => [r.id, r.state || 'ACTIVE(legacy)']), [['ICD-POWER-003', 'SUPERSEDED'], ['ICD-POWER-004', 'ACTIVE']]);
});

test('proposing twice is idempotent: no extra audit entries or comments', async () => {
  const jira = await seeded();
  await svc.proposeRevision(jira, ICD4);
  const audit = (await jira.loadAudit('PEGASUS')).length;
  const comments = jira.state.comments.length;
  const again = await svc.proposeRevision(jira, ICD4);
  assert.equal(again.status, 'ALREADY_REGISTERED');
  assert.equal((await jira.loadAudit('PEGASUS')).length, audit);
  assert.equal(jira.state.comments.length, comments);
});

test('create-reverification-tasks: dry run + token first, executes once, never touches status', async () => {
  const jira = await seeded();
  await registerAndAssess(jira, ICD4);
  const issuesBefore = jira.state.issues.size;

  const plan = await svc.createReverificationTasks(jira, { missionKey: 'PEGASUS', revisionId: 'ICD-POWER-004', actor: 'u1' });
  assert.equal(plan.status, 'CONFIRMATION_REQUIRED');
  assert.equal(plan.willCreate.length, 4);
  assert.ok(plan.confirmationToken && plan.expiresAt);
  assert.equal(jira.state.issues.size, issuesBefore, 'dry run must not create anything');

  const made = await svc.createReverificationTasks(jira, { missionKey: 'PEGASUS', revisionId: 'ICD-POWER-004', confirmationToken: plan.confirmationToken, actor: 'u1' });
  assert.equal(made.status, 'CREATED');
  assert.equal(made.created.length, 4);
  assert.equal(jira.state.issues.size, issuesBefore + 4);

  const same = await svc.createReverificationTasks(jira, { missionKey: 'PEGASUS', revisionId: 'ICD-POWER-004', confirmationToken: plan.confirmationToken, actor: 'u1' });
  assert.equal(same.status, 'ALREADY_EXECUTED');
  assert.equal(jira.state.issues.size, issuesBefore + 4, 'same plan twice creates nothing new');
  assert.deepEqual(same.created, made.created);

  const fresh = await svc.createReverificationTasks(jira, { missionKey: 'PEGASUS', revisionId: 'ICD-POWER-004', actor: 'u1' });
  assert.equal(fresh.status, 'NOTHING_TO_CREATE', 'items already have a task');

  const gate = await svc.getGateStatus(jira, 'PEGASUS');
  assert.equal(gate.gateStatus, 'BLOCKED', 'tasks never clear the gate');
  assert.ok((await svc.getAuditTrail(jira, 'PEGASUS', 50)).entries.some((e) => e.action === 'REVERIFY_TASK_CREATED'));
});

test('full human loop: assess -> activate -> SUBMITTED -> ACCEPTED (different person, with rationale) clears the gate again', async () => {
  const jira = await seeded();
  await registerAndAssess(jira, ICD4);
  for (const id of ['EV-001', 'EV-002', 'EV-004', 'EV-006']) {
    await svc.reviewEvidence(jira, { missionKey: 'PEGASUS', evidenceId: id, decision: 'SUBMITTED', actor: 'eng2' });
    assert.equal((await svc.getGateStatus(jira, 'PEGASUS')).gateStatus, 'BLOCKED');
    await svc.reviewEvidence(jira, { missionKey: 'PEGASUS', evidenceId: id, decision: 'ACCEPTED', reason: 'Re-verified against the new FOV', actor: 'reviewer1' });
  }
  assert.equal((await svc.getGateStatus(jira, 'PEGASUS')).gateStatus, 'CLEARED');
});

test('read tools: revision impact, compare, missing evidence, team impact, audit trail', async () => {
  const jira = await seeded();
  await registerAndAssess(jira, ICD4);
  const impact = await svc.getRevisionImpact(jira, 'PEGASUS', 'ICD-POWER-004');
  assert.equal(impact.evidenceAffected, 4);
  const cmp = await svc.compareRevisions(jira, 'PEGASUS', 'ICD-POWER-003', 'ICD-POWER-004');
  assert.equal(cmp.changes.length, 3);
  assert.equal(cmp.evidenceRequiringReverification.length, 4);
  assert.equal((await svc.compareRevisions(jira, 'PEGASUS', 'ICD-POWER-004', 'ICD-POWER-003')).status, 'ERROR');
  const missing = await svc.getMissingEvidence(jira, 'PEGASUS');
  assert.equal(missing.openCount, 4);
  assert.ok(missing.items.every((i) => i.status === 'REVERIFY'));
  assert.equal((await svc.getTeamImpact(jira, 'PEGASUS')).teams[0].openItems, 4);
  const trail = await svc.getAuditTrail(jira, 'PEGASUS', 3);
  assert.equal(trail.entries.length, 3);
  assert.ok(trail.dataSource.includes('Jira'));
});

test('invalid project key is rejected before any Jira call', async () => {
  await assert.rejects(() => svc.getGateStatus(createFakeJira(), 'bad key"'));
});

test('no hard-coded key: project is found by name (PEGASUS -> SCRUM) and discovered when omitted', async () => {
  const jira = createFakeJira();
  assert.equal((await svc.getGateStatus(jira, undefined)).status, 'NOT_CONFIGURED', 'nothing set up yet');
  await svc.seedSample(jira, { missionKey: 'SCRUM', actor: 'u' });
  const byDiscovery = await svc.getGateStatus(jira, undefined);
  assert.equal(byDiscovery.missionId, 'SCRUM');
  assert.equal(byDiscovery.gateStatus, 'CLEARED');
  assert.equal((await svc.getGateStatus(jira, 'PEGASUS')).missionId, 'SCRUM', 'project NAME resolves to its key');
  assert.equal((await svc.getGateStatus(jira, 'SCRUM')).missionId, 'SCRUM');
});

test('two projects with missions: omitted key is ambiguous and says so', async () => {
  const jira = createFakeJira();
  await svc.seedSample(jira, { missionKey: 'SCRUM', actor: 'u' });
  await svc.seedSample(jira, { missionKey: 'OTHER', actor: 'u' });
  await assert.rejects(() => svc.getGateStatus(jira, undefined), /More than one project/);
});

test('non-admin: registering a revision explains the permission instead of a bare 403', async () => {
  const jira = await seeded();
  jira.denyProjectWrites = true;
  await assert.rejects(() => svc.proposeRevision(jira, ICD4), /Administer projects/);
  jira.denyProjectWrites = false;
  assert.equal((await svc.getGateStatus(jira, 'PEGASUS')).gateStatus, 'CLEARED', 'nothing was half-written');
});

test('seed uses ONE bulk create call and writes properties for every issue', async () => {
  const jira = createFakeJira();
  await svc.seedSample(jira, { missionKey: 'SCRUM', actor: 'u' });
  assert.equal(jira.calls.bulk, 1);
  assert.ok([...jira.state.issues.values()].filter((i) => i.fields.labels.includes('mp-evidence')).every((i) => i.property && i.property.status === 'ACCEPTED'));
  await svc.seedSample(jira, { missionKey: 'SCRUM', actor: 'u' });
  assert.equal(jira.calls.bulk, 1, 'second seed finds the issues and makes no bulk call');
});

test('seed: if Jira rejects the bulk create, the real error surfaces and no properties are written', async () => {
  const jira = createFakeJira();
  jira.failBulk = 'Field "customfield_10010" is required';
  await assert.rejects(() => svc.seedSample(jira, { missionKey: 'SCRUM', actor: 'u' }), /customfield_10010/);
  assert.equal(jira.state.issues.size, 0);
});
