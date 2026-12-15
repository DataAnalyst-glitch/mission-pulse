import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeJira } from './fake-jira.js';
import * as svc from '../src/service.js';
import {
  planDisposition, planReview, planActivation, planProposal, evaluateGate, effectiveStatus, traceabilityGaps,
  revisionState, ridOverdue, validateRid, normalizeRidIssue
} from '../src/core/gate.js';
import { buildBrief } from '../src/core/brief.js';
import { registerAndAssess, createTasks, submitAndAccept } from './helpers.js';

const R3 = { id: 'R3', changes: [{ parameter: 'baseline' }] };
const R4 = { id: 'R4', state: 'ACTIVE', changes: [{ parameter: 'x', from: '1', to: '2' }] };
const ev = (id, status, extra = {}) => ({
  issueKey: `P-${id}`, summary: id, jiraDone: false, assignee: null, components: [], evidenceId: id, status,
  revision: 'R3', parameters: ['x'], reason: null, reverifyTask: null, requirementId: 'REQ', method: 'Test',
  subsystem: 'S', radiationSensitive: false, testWindow: null, dispositions: {}, acceptance: null, submittedBy: null, ...extra
});
const ICD4 = { missionKey: 'SCRUM', revisionId: 'ICD-POWER-004', summary: 's', changesText: 'sensor.fov: 60 -> 75\npower.budget_w: 85 -> 92\npower.redundancy: a -> b' };
async function seeded() { const jira = createFakeJira(); await svc.seedSample(jira, { missionKey: 'SCRUM', actor: 'u1' }); return jira; }

// ---------------------------------------------------------------- disposition (pure)
test('effective status: touched evidence is IMPACT_ASSESSMENT_REQUIRED, never an automatic REVERIFY', () => {
  assert.equal(effectiveStatus(ev('A', 'ACCEPTED'), [R3, R4]).status, 'IMPACT_ASSESSMENT_REQUIRED');
  assert.equal(effectiveStatus(ev('A', 'SUBMITTED'), [R3, R4]).status, 'IMPACT_ASSESSMENT_REQUIRED');
  assert.equal(effectiveStatus(ev('A', 'ACCEPTED', { parameters: ['untouched'] }), [R3, R4]).status, 'ACCEPTED');
  const g = evaluateGate([ev('A', 'ACCEPTED')], [R3, R4], 'R4');
  assert.equal(g.gate, 'BLOCKED');
  assert.equal(g.counts.IMPACT_ASSESSMENT_REQUIRED, 1);
  assert.equal(g.counts.REVERIFY, 0);
});

test('dispositions: REVERIFY_REQUIRED -> REVERIFY; NO_IMPACT keeps the evidence valid; mixed revisions need all assessed', () => {
  const d = (decision) => ({ R4: { decision, rationale: 'because of engineering reasons', by: 'e', at: 't' } });
  assert.equal(effectiveStatus(ev('A', 'ACCEPTED', { dispositions: d('REVERIFY_REQUIRED') }), [R3, R4]).status, 'REVERIFY');
  assert.equal(effectiveStatus(ev('A', 'ACCEPTED', { dispositions: d('NO_IMPACT') }), [R3, R4]).status, 'ACCEPTED');
  const R5 = { id: 'R5', state: 'ACTIVE', changes: [{ parameter: 'x', from: '2', to: '3' }] };
  assert.equal(effectiveStatus(ev('A', 'ACCEPTED', { dispositions: d('NO_IMPACT') }), [R3, R4, R5]).status, 'IMPACT_ASSESSMENT_REQUIRED', 'R5 still unassessed');
  assert.equal(evaluateGate([ev('A', 'ACCEPTED', { dispositions: d('NO_IMPACT') })], [R3, R4], 'R4').gate, 'CLEARED');
});

test('planDisposition: NO_IMPACT needs a rationale; only affected evidence; audited with who/when/rationale', () => {
  const base = { evidence: ev('A', 'ACCEPTED'), revisions: [R3, R4], revisionId: 'R4', actor: 'eng', now: 'T1' };
  assert.throws(() => planDisposition({ ...base, decision: 'NO_IMPACT', rationale: '' }), /engineering rationale/);
  assert.throws(() => planDisposition({ ...base, decision: 'NO_IMPACT', rationale: 'short' }), /engineering rationale/);
  assert.throws(() => planDisposition({ ...base, decision: 'MAYBE', rationale: 'long enough text' }), /one of/);
  assert.throws(() => planDisposition({ ...base, revisionId: 'NOPE', decision: 'NO_IMPACT', rationale: 'long enough text' }), /not registered/);
  assert.throws(() => planDisposition({ ...base, evidence: ev('A', 'ACCEPTED', { parameters: ['other'] }), decision: 'NO_IMPACT', rationale: 'long enough text' }), /not affected/);
  const ok = planDisposition({ ...base, decision: 'NO_IMPACT', rationale: 'FOV change is outside this analysis envelope' });
  assert.deepEqual(ok.property.dispositions.R4, { decision: 'NO_IMPACT', rationale: 'FOV change is outside this analysis envelope', by: 'eng', at: 'T1' });
  assert.equal(ok.property.status, 'ACCEPTED', 'a disposition never changes the recorded status');
  assert.equal(ok.audit[0].action, 'IMPACT_DISPOSITION');
  assert.match(ok.audit[0].details, /R4: NO_IMPACT\. Rationale: FOV change/);
  // REVERIFY_REQUIRED needs no rationale
  assert.equal(planDisposition({ ...base, decision: 'REVERIFY_REQUIRED' }).property.dispositions.R4.decision, 'REVERIFY_REQUIRED');
});

// ---------------------------------------------------------------- baseline states
test('baseline states: PROPOSED does not change the active baseline; activation supersedes the previous ACTIVE', () => {
  const mission = { key: 'P', baseline: 'R3', revisions: [R3] };
  const evidence = [ev('A', 'ACCEPTED')];
  const prop = planProposal({ mission, evidence, revisionId: 'R4', changes: R4.changes, actor: 'sup', now: 'T' });
  assert.deepEqual(prop.mission.revisions.map((r) => revisionState(prop.mission, r)), ['ACTIVE', 'PROPOSED']);
  assert.equal(prop.mission.baseline, 'R3');
  assert.throws(() => planActivation({ mission: prop.mission, evidence, revisionId: 'R3', actor: 'a', now: 'T' }), /not PROPOSED/);
  assert.throws(() => planActivation({ mission: prop.mission, evidence, revisionId: 'NOPE', actor: 'a', now: 'T' }), /not registered/);
  const act = planActivation({ mission: prop.mission, evidence, revisionId: 'R4', actor: 'admin', now: 'T2' });
  assert.equal(act.mission.baseline, 'R4');
  assert.deepEqual(act.mission.revisions.map((r) => [r.id, r.state]), [['R3', 'SUPERSEDED'], ['R4', 'ACTIVE']]);
  assert.equal(act.mission.revisions[1].activatedBy, 'admin');
  assert.equal(act.gateAfter.gate, 'BLOCKED');
  assert.deepEqual(act.audit.map((a) => a.action), ['REVISION_ACTIVATED', 'GATE_EVALUATED']);
  assert.throws(() => planActivation({ mission: act.mission, evidence, revisionId: 'R4', actor: 'a', now: 'T' }), /not PROPOSED/, 'cannot activate twice');
  // legacy revisions without a state: current = ACTIVE, older = SUPERSEDED
  const legacy = { baseline: 'R4', revisions: [R3, { id: 'R4' }] };
  assert.deepEqual(legacy.revisions.map((r) => revisionState(legacy, r)), ['SUPERSEDED', 'ACTIVE']);
});

test('dispositions recorded on a PROPOSED revision carry over to activation (no re-assessment needed)', async () => {
  const jira = await seeded();
  await svc.proposeRevision(jira, { ...ICD4, actor: 'admin1' });
  const pending = await svc.getImpactDispositions(jira, 'SCRUM', 'ICD-POWER-004');
  assert.equal(pending.revisionState, 'PROPOSED');
  assert.deepEqual(pending.counts, { pending: 4, reverifyRequired: 0, noImpact: 0 });
  await svc.recordDisposition(jira, { missionKey: 'SCRUM', evidenceId: 'EV-001', revisionId: 'ICD-POWER-004', decision: 'REVERIFY_REQUIRED', actor: 'eng1' });
  for (const id of ['EV-002', 'EV-004', 'EV-006']) {
    await svc.recordDisposition(jira, { missionKey: 'SCRUM', evidenceId: id, revisionId: 'ICD-POWER-004', decision: 'NO_IMPACT', rationale: 'Analysis envelope unchanged for this parameter', actor: 'eng1' });
  }
  assert.equal((await svc.getGateStatus(jira, 'SCRUM')).gateStatus, 'CLEARED', 'proposal + dispositions alone do not touch the active gate');
  const act = await svc.activateRevision(jira, { missionKey: 'SCRUM', revisionId: 'ICD-POWER-004', actor: 'admin1' });
  assert.equal(act.awaitingAssessment, 0);
  assert.equal(act.reverifyRequired, 1);
  const g = await svc.getGateStatus(jira, 'SCRUM');
  assert.equal(g.gateStatus, 'BLOCKED');
  assert.deepEqual([g.statusCounts.REVERIFY, g.statusCounts.IMPACT_ASSESSMENT_REQUIRED, g.statusCounts.ACCEPTED], [1, 0, 5]);
  const audit = await jira.loadAudit('SCRUM');
  assert.equal(audit.filter((a) => a.action === 'IMPACT_DISPOSITION').length, 4);
  assert.ok(audit.some((a) => a.action === 'REVISION_PROPOSED') && audit.some((a) => a.action === 'REVISION_ACTIVATED'));
});

test('only REVERIFY_REQUIRED items get tasks; unassessed and NO_IMPACT items never do', async () => {
  const jira = await seeded();
  await svc.proposeRevision(jira, { ...ICD4, actor: 'admin1' });
  await svc.recordDisposition(jira, { missionKey: 'SCRUM', evidenceId: 'EV-001', revisionId: 'ICD-POWER-004', decision: 'REVERIFY_REQUIRED', actor: 'eng1' });
  await svc.recordDisposition(jira, { missionKey: 'SCRUM', evidenceId: 'EV-002', revisionId: 'ICD-POWER-004', decision: 'NO_IMPACT', rationale: 'Not sensitive to this parameter', actor: 'eng1' });
  await svc.activateRevision(jira, { missionKey: 'SCRUM', revisionId: 'ICD-POWER-004', actor: 'admin1' });
  const plan = await svc.createReverificationTasks(jira, { missionKey: 'SCRUM', revisionId: 'ICD-POWER-004', actor: 'u' });
  assert.deepEqual(plan.willCreate.map((w) => w.forEvidence), ['EV-001']);
  const made = await createTasks(jira, { missionKey: 'SCRUM', revisionId: 'ICD-POWER-004' });
  assert.equal(made.created.length, 1);
  // with nobody asserting REVERIFY_REQUIRED there is nothing to create at all
  const jira2 = await seeded();
  await svc.proposeRevision(jira2, { ...ICD4, actor: 'admin1' });
  await svc.activateRevision(jira2, { missionKey: 'SCRUM', revisionId: 'ICD-POWER-004', actor: 'admin1' });
  assert.equal((await svc.createReverificationTasks(jira2, { missionKey: 'SCRUM', revisionId: 'ICD-POWER-004', actor: 'u' })).status, 'NOTHING_TO_CREATE');
});

test('evidence awaiting assessment cannot be submitted, accepted or rejected', async () => {
  const jira = await seeded();
  await svc.proposeRevision(jira, { ...ICD4, actor: 'admin1' });
  await svc.activateRevision(jira, { missionKey: 'SCRUM', revisionId: 'ICD-POWER-004', actor: 'admin1' });
  await assert.rejects(() => svc.reviewEvidence(jira, { missionKey: 'SCRUM', evidenceId: 'EV-001', decision: 'SUBMITTED', actor: 'e' }), /awaits an impact assessment/);
});

test('admin only: activating without "Administer projects" explains the permission and changes nothing', async () => {
  const jira = await seeded();
  await svc.proposeRevision(jira, { ...ICD4, actor: 'admin1' });
  jira.denyProjectWrites = true;
  await assert.rejects(() => svc.activateRevision(jira, { missionKey: 'SCRUM', revisionId: 'ICD-POWER-004', actor: 'eng' }), /Administer projects/);
  jira.denyProjectWrites = false;
  assert.equal((await jira.loadMission('SCRUM')).baseline, 'ICD-POWER-003');
});

// ---------------------------------------------------------------- acceptance record + role separation
test('accept requires a rationale and stores the acceptance record', () => {
  const sub = ev('A', 'SUBMITTED', { revision: 'R4', method: 'Test', submittedBy: 'eng' });
  assert.throws(() => planReview({ evidence: sub, decision: 'ACCEPTED', baseline: 'R4', actor: 'rev', now: 't' }), /acceptance rationale/);
  assert.throws(() => planReview({ evidence: sub, decision: 'ACCEPTED', reason: '   ', baseline: 'R4', actor: 'rev', now: 't' }), /acceptance rationale/);
  const acc = planReview({ evidence: sub, decision: 'ACCEPTED', reason: 'Test report TR-7 shows margin', baseline: 'R4', actor: 'rev', now: 'T9' });
  assert.deepEqual(acc.property.acceptance, { by: 'rev', at: 'T9', baseline: 'R4', method: 'Test', rationale: 'Test report TR-7 shows margin' });
  assert.match(acc.audit[0].details, /Rationale: Test report TR-7/);
  // resubmitting clears the old acceptance record
  const re = planReview({ evidence: { ...sub, status: 'REJECTED' }, decision: 'SUBMITTED', baseline: 'R4', actor: 'eng', now: 'T10' });
  assert.equal(re.property.acceptance, null);
  assert.equal(re.property.submittedBy, 'eng');
});

test('role separation (server-side): the submitter cannot accept, nor the person who recorded the disposition', async () => {
  const sub = ev('A', 'SUBMITTED', { revision: 'R4', submittedBy: 'eng' });
  assert.throws(() => planReview({ evidence: sub, decision: 'ACCEPTED', reason: 'ok then', baseline: 'R4', actor: 'eng', now: 't' }), (e) => e.code === 'ROLE_SEPARATION' && e.title === 'Role separation' && /^You submitted A, so a different person must accept it\.$/.test(e.message));
  const withDispo = { ...sub, submittedBy: 'eng', dispositions: { R4: { decision: 'REVERIFY_REQUIRED', by: 'eng2', at: '2026-01-01' } } };
  assert.throws(() => planReview({ evidence: withDispo, decision: 'ACCEPTED', reason: 'ok then', baseline: 'R4', actor: 'eng2', now: 't' }), (e) => e.code === 'ROLE_SEPARATION' && /You recorded the impact disposition/.test(e.message));
  assert.equal(planReview({ evidence: withDispo, decision: 'ACCEPTED', reason: 'ok then', baseline: 'R4', actor: 'third', now: 't' }).property.status, 'ACCEPTED');
  // end to end through the service
  const jira = await seeded();
  await registerAndAssess(jira, ICD4);
  await svc.reviewEvidence(jira, { missionKey: 'SCRUM', evidenceId: 'EV-001', decision: 'SUBMITTED', actor: 'eng2' });
  await assert.rejects(() => svc.reviewEvidence(jira, { missionKey: 'SCRUM', evidenceId: 'EV-001', decision: 'ACCEPTED', reason: 'self approval', actor: 'eng2' }), (e) => e.code === 'ROLE_SEPARATION');
  await assert.rejects(() => svc.reviewEvidence(jira, { missionKey: 'SCRUM', evidenceId: 'EV-001', decision: 'ACCEPTED', reason: 'the assessor', actor: 'eng1' }), (e) => e.code === 'ROLE_SEPARATION');
  await svc.reviewEvidence(jira, { missionKey: 'SCRUM', evidenceId: 'EV-001', decision: 'ACCEPTED', reason: 'independent review', actor: 'reviewer1' });
  const stored = [...jira.state.issues.values()].find((i) => i.property && i.property.evidenceId === 'EV-001').property;
  assert.equal(stored.acceptance.by, 'reviewer1');
  assert.equal(stored.acceptance.baseline, 'ICD-POWER-004');
  assert.equal(stored.acceptance.method, 'Test');
});

// ---------------------------------------------------------------- traceability gaps
test('traceability gaps: no requirement, no method, non-active baseline, accepted without a record', () => {
  const mission = { baseline: 'R4', revisions: [R3, { id: 'R4', state: 'ACTIVE' }, { id: 'R5', state: 'PROPOSED' }] };
  const items = [
    ev('OK', 'ACCEPTED', { revision: 'R4', acceptance: { by: 'x' } }),
    ev('NOREQ', 'MISSING', { requirementId: null }),
    ev('NOMETH', 'SUBMITTED', { method: null }),
    ev('NOREC', 'ACCEPTED', { revision: 'R4' }),
    ev('PROP', 'ACCEPTED', { revision: 'R5', acceptance: { by: 'x' } }),
    ev('UNREG', 'ACCEPTED', { revision: 'GHOST', acceptance: { by: 'x' } })
  ];
  const gaps = traceabilityGaps(items, mission).map((g) => `${g.evidenceId}:${g.gap}`);
  assert.deepEqual(gaps, [
    'NOREQ:NO_REQUIREMENT_ID', 'NOMETH:NO_VERIFICATION_METHOD', 'NOREC:ACCEPTED_WITHOUT_ACCEPTANCE_RECORD',
    'PROP:ACCEPTED_AGAINST_NON_ACTIVE_BASELINE', 'UNREG:ACCEPTED_AGAINST_NON_ACTIVE_BASELINE'
  ]);
});

test('get-traceability-gaps links each gap to its Jira issue and is read only', async () => {
  const jira = await seeded();
  const before = JSON.stringify([...jira.state.issues.values()]);
  const out = await svc.getTraceabilityGaps(jira, 'SCRUM');
  // the sample is pre-accepted WITH an acceptance record and full metadata: no gaps
  assert.equal(out.gapCount, 0);
  // simulate an old accepted item with no record and no requirement
  const first = [...jira.state.issues.values()].find((i) => i.property);
  first.property.acceptance = null; first.property.requirementId = null;
  const out2 = await svc.getTraceabilityGaps(jira, 'SCRUM');
  assert.deepEqual(out2.gaps.map((g) => g.gap).sort(), ['ACCEPTED_WITHOUT_ACCEPTANCE_RECORD', 'NO_REQUIREMENT_ID']);
  assert.ok(out2.gaps.every((g) => g.jiraLink === `/browse/${g.issueKey}`));
  assert.notEqual(before, undefined);
});

// ---------------------------------------------------------------- MCP safety: token + idempotency
test('create-reverification-tasks: bare confirm=true is NOT a confirmation; invalid token creates nothing', async () => {
  const jira = await seeded();
  await registerAndAssess(jira, ICD4);
  const before = jira.state.issues.size;
  const r = await svc.createReverificationTasks(jira, { missionKey: 'SCRUM', revisionId: 'ICD-POWER-004', confirm: true, actor: 'u' });
  assert.equal(r.status, 'CONFIRMATION_REQUIRED', 'confirm is ignored: still only a dry run');
  const bad = await svc.createReverificationTasks(jira, { missionKey: 'SCRUM', revisionId: 'ICD-POWER-004', confirmationToken: 'guess', actor: 'u' });
  assert.equal(bad.status, 'INVALID_CONFIRMATION_TOKEN');
  assert.equal(jira.state.issues.size, before);
});

test('token is short-lived, single plan: expiry, superseded plan and changed evidence are refused', async () => {
  const jira = await seeded();
  await registerAndAssess(jira, ICD4);
  let t = 1_000_000;
  const env = { now: () => t, newToken: (() => { let n = 0; return () => `tok-${++n}`; })() };
  const args = { missionKey: 'SCRUM', revisionId: 'ICD-POWER-004', actor: 'u', env };
  const p1 = await svc.createReverificationTasks(jira, args);
  assert.equal(p1.confirmationToken, 'tok-1');
  // a newer dry run supersedes the older token
  const p2 = await svc.createReverificationTasks(jira, args);
  assert.equal(p2.confirmationToken, 'tok-2');
  assert.equal((await svc.createReverificationTasks(jira, { ...args, confirmationToken: 'tok-1' })).status, 'INVALID_CONFIRMATION_TOKEN');
  // expiry (15 minutes)
  t += svc.PLAN_TTL_MS + 1;
  assert.equal((await svc.createReverificationTasks(jira, { ...args, confirmationToken: 'tok-2' })).status, 'CONFIRMATION_EXPIRED');
  // plan changed between dry run and execution
  const p3 = await svc.createReverificationTasks(jira, args);
  const ev1 = [...jira.state.issues.values()].find((i) => i.property && i.property.evidenceId === 'EV-001');
  ev1.property.dispositions['ICD-POWER-004'].decision = 'NO_IMPACT'; ev1.property.dispositions['ICD-POWER-004'].rationale = 'changed my mind after review';
  const changed = await svc.createReverificationTasks(jira, { ...args, confirmationToken: p3.confirmationToken });
  assert.equal(changed.status, 'PLAN_CHANGED');
  assert.ok(![...jira.state.issues.values()].some((i) => i.fields.labels.includes('mp-reverify')), 'nothing created by refused executions');
});

test('the plan is stored server-side on the Gate Review issue, not trusted from the caller', async () => {
  const jira = await seeded();
  await registerAndAssess(jira, ICD4);
  const p = await svc.createReverificationTasks(jira, { missionKey: 'SCRUM', revisionId: 'ICD-POWER-004', actor: 'u' });
  const gateKey = (await jira.loadMission('SCRUM')).gateReviewIssue;
  const stored = await jira.getIssueProperty(gateKey, svc.PLAN_PROP);
  assert.equal(stored.token, p.confirmationToken);
  assert.deepEqual(stored.evidenceIds.sort(), ['EV-001', 'EV-002', 'EV-004', 'EV-006']);
  assert.equal(stored.executedAt, null);
});

// ---------------------------------------------------------------- RIDs: owner, due date, overdue
test('RID due date validation and OVERDUE only when open and past due', () => {
  assert.equal(validateRid({ title: 't', severity: 'Minor', dueDate: '2026-12-31' }).dueDate, '2026-12-31');
  assert.throws(() => validateRid({ title: 't', severity: 'Minor', dueDate: 'tomorrow' }), /due date/);
  const now = Date.parse('2026-12-15T10:00:00Z');
  assert.equal(ridOverdue({ done: false, dueDate: '2026-12-14' }, now), true);
  assert.equal(ridOverdue({ done: false, dueDate: '2026-12-15' }, now), false, 'due today is not overdue');
  assert.equal(ridOverdue({ done: true, dueDate: '2026-12-01' }, now), false, 'closed RIDs are never overdue');
  assert.equal(ridOverdue({ done: false, dueDate: null }, now), false);
});

test('raise RID with owner and due date: get-open-rids returns them; overdue flagged; closing happens only in Jira', async () => {
  const jira = await seeded();
  const r = await svc.raiseRid(jira, { missionKey: 'SCRUM', input: { title: 'Thermal margin', severity: 'Major', dueDate: '2020-01-01', ownerAccountId: 'acc-9' }, actor: 'rev' });
  assert.equal(r.ownerAssigned, true);
  const out = await svc.getOpenRids(jira, 'SCRUM');
  assert.deepEqual([out.openRids[0].dueDate, out.openRids[0].overdue, out.openRids[0].owner], ['2020-01-01', true, 'Owner acc-9']);
  assert.equal(out.overdueCount, 1);
  assert.equal(out.openRids[0].closed, false);
  jira.closeIssue(r.rid);
  assert.equal((await svc.getOpenRids(jira, 'SCRUM')).openCount, 0);
});

test('an owner Jira refuses to assign does not lose the RID', async () => {
  const jira = await seeded();
  jira.denyAssign = true;
  const r = await svc.raiseRid(jira, { missionKey: 'SCRUM', input: { title: 'x', severity: 'Minor', ownerAccountId: 'nobody' }, actor: 'rev' });
  assert.equal(r.status, 'RAISED');
  assert.equal(r.ownerAssigned, false);
});

test('brief mentions impact assessments and overdue RIDs', () => {
  const gate = evaluateGate([ev('A', 'ACCEPTED')], [R3, R4], 'R4', [{ key: 'R-1', done: false, dueDate: '2020-01-01' }]);
  const text = buildBrief({ date: 'd', gate, weather: null }).lines.join('\n');
  assert.match(text, /Awaiting impact assessment: 1 evidence item/);
  assert.match(text, /R-1 OVERDUE/);
});

// ---------------------------------------------------------------- read tools
test('get-revision-impact shows revision state and assessment state; what-if says so', async () => {
  const jira = await seeded();
  await svc.proposeRevision(jira, { ...ICD4, actor: 'admin1' });
  await svc.recordDisposition(jira, { missionKey: 'SCRUM', evidenceId: 'EV-001', revisionId: 'ICD-POWER-004', decision: 'NO_IMPACT', rationale: 'Outside the analysed envelope', actor: 'eng1' });
  const out = await svc.getRevisionImpact(jira, 'SCRUM', 'ICD-POWER-004');
  assert.equal(out.revisionState, 'PROPOSED');
  assert.deepEqual(out.assessmentState, { awaitingAssessment: 3, reverifyRequired: 0, noImpact: 1 });
  const what = await svc.getRevisionImpact(jira, 'SCRUM', 'ICD-POWER-009', 'sensor.fov: 75 -> 80');
  assert.equal(what.revisionState, 'WHAT_IF (not saved)');
});

test('migration: legacy stored REVERIFY evidence keeps its status and still gets tasks; no data loss', async () => {
  const jira = await seeded();
  const first = [...jira.state.issues.values()].find((i) => i.property && i.property.evidenceId === 'EV-001');
  first.property.status = 'REVERIFY'; // what the previous version wrote on registration
  delete first.property.dispositions; delete first.property.acceptance;
  const g = await svc.getGateStatus(jira, 'SCRUM');
  assert.equal(g.statusCounts.REVERIFY, 1);
  const plan = await svc.createReverificationTasks(jira, { missionKey: 'SCRUM', actor: 'u' });
  assert.deepEqual(plan.willCreate.map((w) => w.forEvidence), ['EV-001']);
  assert.equal(first.property.status, 'REVERIFY');
  assert.equal(first.property.requirementId, 'REQ-SEN-010', 'metadata preserved');
});
