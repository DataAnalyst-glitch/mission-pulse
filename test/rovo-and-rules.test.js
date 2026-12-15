/**
 * v7.3: business-rule refusals, sample acceptance backfill, revision validity, Rovo work queues and board summary.
 * Everything runs against the in-memory fake Jira; no network.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFakeJira } from './fake-jira.js';
import * as svc from '../src/service.js';
import { safe } from '../src/errors.js';
import { RuleError, traceabilityGaps, revisionValidity, evaluateGate } from '../src/core/gate.js';
import { SAMPLE_LABEL } from '../src/sample-mission.js';

async function seeded() { const jira = createFakeJira(); await svc.seedSample(jira, { missionKey: 'SCRUM', actor: 'u1' }); return jira; }
const ICD4 = { missionKey: 'SCRUM', revisionId: 'ICD-POWER-004', summary: 's', changesText: 'sensor.fov: 60 -> 75\npower.budget_w: 85 -> 92\npower.redundancy: a -> b' };
const sampleIssues = (jira) => [...jira.state.issues.values()].filter((i) => i.property);

/** 004 proposed; EV-001 re-verify, EV-002/004/006 no impact; activated. EV-003 and EV-005 are untouched. */
async function activated004(jira) {
  await svc.proposeRevision(jira, { ...ICD4, actor: 'admin1' });
  await svc.recordDisposition(jira, { missionKey: 'SCRUM', evidenceId: 'EV-001', revisionId: 'ICD-POWER-004', decision: 'REVERIFY_REQUIRED', actor: 'eng1' });
  for (const id of ['EV-002', 'EV-004', 'EV-006']) {
    await svc.recordDisposition(jira, { missionKey: 'SCRUM', evidenceId: id, revisionId: 'ICD-POWER-004', decision: 'NO_IMPACT', rationale: 'Analysis envelope unchanged for this parameter', actor: 'eng1' });
  }
  await svc.activateRevision(jira, { missionKey: 'SCRUM', revisionId: 'ICD-POWER-004', actor: 'admin1' });
}

// ---------------------------------------------------------------- task 1: refusals are not errors
test('safe(): an expected rule refusal is REFUSED with a title; a real failure stays ERROR', async () => {
  const refused = await safe(async () => { throw new RuleError('ROLE_SEPARATION', 'Role separation', 'You submitted EV-001, so a different person must accept it.'); });
  assert.deepEqual([refused.status, refused.code, refused.title], ['REFUSED', 'ROLE_SEPARATION', 'Role separation']);
  assert.equal(refused.message, 'You submitted EV-001, so a different person must accept it.');
  const failed = await safe(async () => { throw new Error('boom'); });
  assert.equal(failed.status, 'ERROR');
});

test('role separation through the service surfaces as REFUSED (the page shows a warning)', async () => {
  const jira = await seeded();
  await activated004(jira);
  await svc.reviewEvidence(jira, { missionKey: 'SCRUM', evidenceId: 'EV-001', decision: 'SUBMITTED', actor: 'eng2' });
  const res = await safe(() => svc.reviewEvidence(jira, { missionKey: 'SCRUM', evidenceId: 'EV-001', decision: 'ACCEPTED', reason: 'my own work is fine', actor: 'eng2' }));
  assert.equal(res.status, 'REFUSED');
  assert.equal(res.title, 'Role separation');
  assert.equal(res.message, 'You submitted EV-001, so a different person must accept it.');
});

test('other expected refusals are REFUSED: awaiting assessment, missing rationale, no permission', async () => {
  const jira = await seeded();
  await svc.proposeRevision(jira, { ...ICD4, actor: 'admin1' });
  await svc.activateRevision(jira, { missionKey: 'SCRUM', revisionId: 'ICD-POWER-004', actor: 'admin1' });
  const awaiting = await safe(() => svc.reviewEvidence(jira, { missionKey: 'SCRUM', evidenceId: 'EV-001', decision: 'SUBMITTED', actor: 'e' }));
  assert.deepEqual([awaiting.status, awaiting.code], ['REFUSED', 'AWAITING_ASSESSMENT']);
  const noRationale = await safe(() => svc.recordDisposition(jira, { missionKey: 'SCRUM', evidenceId: 'EV-001', revisionId: 'ICD-POWER-004', decision: 'NO_IMPACT', rationale: 'x', actor: 'e' }));
  assert.deepEqual([noRationale.status, noRationale.code], ['REFUSED', 'RATIONALE_REQUIRED']);
  const jira2 = await seeded();
  await svc.proposeRevision(jira2, { ...ICD4, actor: 'admin1' });
  jira2.denyProjectWrites = true;
  const noPerm = await safe(() => svc.activateRevision(jira2, { missionKey: 'SCRUM', revisionId: 'ICD-POWER-004', actor: 'eng' }));
  assert.deepEqual([noPerm.status, noPerm.code, noPerm.title], ['REFUSED', 'NO_PERMISSION', 'No permission']);
});

test('an unexpected failure (evidence not found) is still an ERROR', async () => {
  const jira = await seeded();
  const res = await safe(() => svc.reviewEvidence(jira, { missionKey: 'SCRUM', evidenceId: 'EV-999', decision: 'SUBMITTED', actor: 'e' }));
  assert.equal(res.status, 'ERROR');
});

// ---------------------------------------------------------------- task 2: acceptance records for the sample
test('fresh sample items carry an acceptance record marked as a pre-accepted fictional sample; no traceability gap for it', async () => {
  const jira = await seeded();
  for (const i of sampleIssues(jira)) {
    assert.equal(i.property.acceptance.preAcceptedSample, true);
    assert.match(i.property.acceptance.rationale, /Pre-accepted fictional sample/);
  }
  const gaps = await svc.getTraceabilityGaps(jira, 'SCRUM');
  assert.equal(gaps.gaps.filter((g) => g.gap === 'ACCEPTED_WITHOUT_ACCEPTANCE_RECORD').length, 0);
});

test('backfill: old sample issues get a pre-accepted record; idempotent; real and human-reviewed items are never touched', async () => {
  const jira = await seeded();
  const sample = sampleIssues(jira);
  for (const i of sample) delete i.property.acceptance; // simulate sample data created by v7.0 / v7.1
  // a REAL evidence issue (no SAMPLE label), accepted without a record
  const real = jira.addIssue({ summary: 'Real verification', labels: ['mp-evidence'] });
  await jira.setIssueProperty(real, { evidenceId: 'REAL-1', status: 'ACCEPTED', revision: 'ICD-POWER-003', parameters: [] });
  // a real issue that merely re-uses a sample evidence id but has no SAMPLE label
  const lookalike = jira.addIssue({ summary: 'Looks like a sample', labels: ['mp-evidence'] });
  await jira.setIssueProperty(lookalike, { evidenceId: 'EV-001', status: 'ACCEPTED', revision: 'ICD-POWER-003', parameters: [] });
  // a sample item a human already reviewed (has review history) but whose record is missing
  const reviewed = sample[0];
  reviewed.property.previousStatus = 'SUBMITTED';
  const m = await jira.loadMission('SCRUM');
  await jira.setProjectProperty('SCRUM', 'missionpulse.mission', { ...m, schema: 2 });

  const dry = await svc.seedSample(jira, { missionKey: 'SCRUM', actor: 'u2', dryRun: true });
  assert.equal(dry.acceptanceRecordsToBackfill.length, 5);
  assert.equal(sample[1].property.acceptance, undefined, 'dry run writes nothing');

  const r = await svc.seedSample(jira, { missionKey: 'SCRUM', actor: 'u2' });
  assert.equal(r.backfilled.length, 5);
  for (const i of sample.slice(1)) assert.equal(i.property.acceptance.preAcceptedSample, true);
  assert.equal(reviewed.property.acceptance, undefined, 'human-reviewed item untouched');
  assert.equal(jira.state.issues.get(real).property.acceptance, undefined, 'real data untouched');
  assert.equal(jira.state.issues.get(lookalike).property.acceptance, undefined, 'no SAMPLE label, untouched');
  assert.equal(r.created.length, 0);
  const again = await svc.seedSample(jira, { missionKey: 'SCRUM', actor: 'u2' });
  assert.deepEqual(again.backfilled, [], 'second run changes nothing');
  assert.equal(jira.state.issues.get(real).fields.labels.includes(SAMPLE_LABEL), false);
});

test('backfill never runs on a mission that is not the sample', async () => {
  const jira = await seeded();
  const m = await jira.loadMission('SCRUM');
  await jira.setProjectProperty('SCRUM', 'missionpulse.mission', { ...m, sample: false });
  for (const i of sampleIssues(jira)) delete i.property.acceptance;
  const r = await svc.seedSample(jira, { missionKey: 'SCRUM', actor: 'u1' });
  assert.deepEqual(r.backfilled, []);
});

// ---------------------------------------------------------------- task 3: revision clarity
test('Revision column says WHY an item is valid: untouched since, or no impact with who decided', async () => {
  const jira = await seeded();
  await activated004(jira);
  const res = await svc.getMissingEvidence(jira, 'SCRUM');
  const gate = await svc.getGateStatus(jira, 'SCRUM');
  assert.equal(gate.gateStatus, 'BLOCKED');
  // EV-003/EV-005 are accepted and untouched; read them through the matrix row shape used by the page and tools
  const s = await svc.loadState(jira, 'SCRUM');
  const rowOf = (id) => svc.row(s.gate.items.find((i) => i.evidenceId === id));
  assert.equal(rowOf('EV-003').revisionValidity.text, 'Valid for ICD-POWER-004 (untouched since ICD-POWER-003).');
  assert.equal(rowOf('EV-003').revisionValidity.basis, 'UNTOUCHED');
  assert.equal(rowOf('EV-005').revisionValidity.basis, 'UNTOUCHED');
  assert.equal(rowOf('EV-002').revisionValidity.text, 'Valid for ICD-POWER-004 (no impact from ICD-POWER-004, disposition by eng1).');
  assert.deepEqual(rowOf('EV-002').revisionValidity.decidedBy, ['eng1']);
  assert.equal(rowOf('EV-001').revisionValidity.valid, false);
  assert.match(rowOf('EV-001').revisionValidity.text, /^Not valid for ICD-POWER-004: re-verification required/);
  // the same sentence reaches the MCP tool output
  assert.ok(res.items.every((i) => i.revisionValidity));
});

test('revisionValidity: current baseline, submitted, awaiting assessment', () => {
  const revs = [{ id: 'R3', changes: [{ parameter: 'baseline' }] }, { id: 'R4', state: 'ACTIVE', changes: [{ parameter: 'x', from: '1', to: '2' }] }];
  const base = { revision: 'R4', parameters: ['x'], dispositions: {}, effectiveStatus: 'ACCEPTED' };
  assert.equal(revisionValidity(base, revs, 'R4').basis, 'CURRENT');
  assert.match(revisionValidity({ ...base, effectiveStatus: 'SUBMITTED' }, revs, 'R4').text, /would be valid once accepted/);
  const g = evaluateGate([{ evidenceId: 'A', issueKey: 'P-1', status: 'ACCEPTED', revision: 'R3', parameters: ['x'], dispositions: {} }], revs, 'R4');
  assert.equal(g.items[0].validity.basis, 'NEEDS_ASSESSMENT');
  assert.equal(g.items[0].validity.valid, false);
});

test('traceability: accepted against an older revision is NOT a gap when untouched or NO_IMPACT; it is when touched and not valid', async () => {
  const jira = await seeded();
  await activated004(jira);
  const gaps = await svc.getTraceabilityGaps(jira, 'SCRUM');
  const nonActive = gaps.gaps.filter((g) => g.gap === 'ACCEPTED_AGAINST_NON_ACTIVE_BASELINE').map((g) => g.evidenceId);
  assert.deepEqual(nonActive, ['EV-001'], 'only the touched, not-valid item is flagged');
  // unregistered revision is still flagged
  const mission = { baseline: 'R4', revisions: [{ id: 'R4', state: 'ACTIVE', changes: [] }] };
  const e = { evidenceId: 'A', issueKey: 'P-1', requirementId: 'r', method: 'Test', status: 'ACCEPTED', revision: 'GHOST', acceptance: { by: 'x' }, effectiveStatus: 'REVERIFY' };
  assert.equal(traceabilityGaps([e], mission)[0].gap, 'ACCEPTED_AGAINST_NON_ACTIVE_BASELINE');
});

// ---------------------------------------------------------------- task 5: Rovo queues, RIDs, board summary
test('queues: assessment, re-verify and review are separated; "my review" respects role separation', async () => {
  const jira = await seeded();
  await svc.proposeRevision(jira, { ...ICD4, actor: 'admin1' });
  await svc.recordDisposition(jira, { missionKey: 'SCRUM', evidenceId: 'EV-001', revisionId: 'ICD-POWER-004', decision: 'REVERIFY_REQUIRED', actor: 'eng1' });
  await svc.activateRevision(jira, { missionKey: 'SCRUM', revisionId: 'ICD-POWER-004', actor: 'admin1' });
  await svc.reviewEvidence(jira, { missionKey: 'SCRUM', evidenceId: 'EV-001', decision: 'SUBMITTED', actor: 'eng2' });

  const asReviewer = (await svc.getMissingEvidence(jira, 'SCRUM', undefined, 'reviewer1')).queues;
  assert.deepEqual(asReviewer.awaitingImpactAssessment.map((x) => x.evidenceId).sort(), ['EV-002', 'EV-004', 'EV-006']);
  assert.deepEqual(asReviewer.awaitingReview.map((x) => x.evidenceId), ['EV-001']);
  assert.deepEqual(asReviewer.awaitingYourReview.map((x) => x.evidenceId), ['EV-001']);
  assert.ok(asReviewer.awaitingImpactAssessment[0].jiraLink.startsWith('/browse/SCRUM-'));

  const asSubmitter = (await svc.getMissingEvidence(jira, 'SCRUM', undefined, 'eng2')).queues;
  assert.deepEqual(asSubmitter.awaitingYourReview, []);
  assert.deepEqual(asSubmitter.youCannotReview.map((x) => [x.evidenceId, x.why]), [['EV-001', 'you submitted it']]);

  const asAssessor = (await svc.getMissingEvidence(jira, 'SCRUM', undefined, 'eng1')).queues;
  assert.equal(asAssessor.youCannotReview[0].why, 'you recorded its impact disposition');
  // nobody identified: nothing is offered as "yours"
  assert.deepEqual((await svc.getMissingEvidence(jira, 'SCRUM')).queues.awaitingYourReview, []);
});

test('re-verification tasks queue shows REVERIFY items with their task key', async () => {
  const jira = await seeded();
  await activated004(jira);
  const plan = await svc.createReverificationTasks(jira, { missionKey: 'SCRUM', revisionId: 'ICD-POWER-004', actor: 'u' });
  await svc.createReverificationTasks(jira, { missionKey: 'SCRUM', revisionId: 'ICD-POWER-004', actor: 'u', confirmationToken: plan.confirmationToken });
  const q = (await svc.getMissingEvidence(jira, 'SCRUM', undefined, 'x')).queues;
  assert.equal(q.awaitingReverification.length, 1);
  assert.match(q.awaitingReverification[0].reverifyTask, /^SCRUM-/);
});

test('open RIDs: overdue ones are listed separately with owner and link', async () => {
  const jira = await seeded();
  jira.denyAssign = false;
  await svc.raiseRid(jira, { missionKey: 'SCRUM', input: { title: 'Old thermal issue', severity: 'Major', dueDate: '2020-01-01' }, actor: 'rev' });
  await svc.raiseRid(jira, { missionKey: 'SCRUM', input: { title: 'Fresh one', severity: 'Minor', dueDate: '2999-01-01' }, actor: 'rev' });
  const r = await svc.getOpenRids(jira, 'SCRUM');
  assert.equal(r.openCount, 2);
  assert.deepEqual(r.overdueRids.map((x) => x.title), ['RID: Old thermal issue']);
  assert.match(r.overdueRids[0].jiraLink, /^\/browse\/SCRUM-/);
  assert.equal(r.overdueRids[0].overdue, true);
});

test('gate status carries a board summary DRAFT: facts, keys, RIDs, never "the gate can pass"', async () => {
  const jira = await seeded();
  await activated004(jira);
  await svc.raiseRid(jira, { missionKey: 'SCRUM', input: { title: 'Thermal margin', severity: 'Major', dueDate: '2020-01-01' }, actor: 'rev' });
  const env = { load: async () => ({ weather: { status: 'OK', flareClass: 'C1.2', observedAt: '2026-12-15T10:00:00Z' } }), getReadings: async () => [] };
  const g = await svc.getGateStatus(jira, 'SCRUM', env);
  const text = g.boardSummaryDraft;
  assert.match(text, /gate review: MissionPulse reports the gate BLOCKED for active baseline ICD-POWER-004/);
  assert.match(text, /Re-verification required: EV-001 \(SCRUM-\d+\)/);
  assert.match(text, /OVERDUE/);
  assert.match(text, /NOAA flare class C1\.2/);
  assert.match(text, /Decision by the review board, not by MissionPulse\.$/);
  assert.doesNotMatch(text, /can pass|ready to pass|approved/i);
  // without weather the summary says so instead of implying an all-clear
  assert.match((await svc.getGateStatus(jira, 'SCRUM')).boardSummaryDraft, /Space weather: NOAA data unavailable \(not an all-clear\)/);
});

// ---------------------------------------------------------------- Rovo agent definition (manifest) stays honest
const manifest = readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n'); // Windows checkouts use CRLF
const agentBlock = manifest.slice(manifest.indexOf('rovo:agent:'), manifest.indexOf('# ---- Actions'));

test('Rovo agent: 6-8 starters, only existing actions, and the prompt keeps the human-decides rules', () => {
  const starters = agentBlock.slice(agentBlock.indexOf('conversationStarters:'), agentBlock.indexOf('actions:'))
    .split('\n').filter((l) => /^\s+- /.test(l));
  assert.ok(starters.length >= 6 && starters.length <= 8, `starters: ${starters.length}`);
  const agentActions = agentBlock.slice(agentBlock.lastIndexOf('actions:')).split('\n').filter((l) => /^\s+- /.test(l)).map((l) => l.replace(/^\s+- /, '').trim());
  const defined = [...manifest.matchAll(/^\s+- key: ([a-z-]+)\n\s+name:.*\n\s+function: rv-[a-z-]+/gm)].map((m) => m[1]);
  for (const a of agentActions) assert.ok(defined.includes(a), `${a} is a defined action`);
  assert.ok(agentActions.includes('create-reverification-tasks'));
  for (const rule of [/never accept or reject evidence/i, /never record an impact disposition/i, /never close a RID/i, /never clear a gate/i, /decision by the review board/i, /confirmationToken/, /dry run/i]) {
    assert.match(agentBlock, rule);
  }
  assert.doesNotMatch(agentBlock, /Teamwork Graph|NASA compliant|ESA compliant|Marketplace/i);
});
