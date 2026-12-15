import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeMissionKey, normalizeEvidenceIssue, evaluateGate, riskLevel, parseChanges,
  computeImpact, planProposal, planActivation, planDisposition, planReview, planReverifyTasks, appendAudit, AUDIT_LIMIT, teamImpact
} from '../src/core/gate.js';

const R3 = { id: 'ICD-3', changes: [{ parameter: 'baseline', from: null, to: 'x' }] };
const R4 = { id: 'ICD-4', changes: [{ parameter: 'sensor.fov', from: '60', to: '75' }] };
const ev = (id, status, extra = {}) => ({
  issueKey: `P-${id}`, summary: id, jiraDone: false, assignee: null, components: [], evidenceId: id,
  status, revision: 'ICD-3', parameters: ['sensor.fov'], reason: null, reverifyTask: null, ...extra
});

test('mission key validation rejects JQL injection', () => {
  assert.equal(normalizeMissionKey('pegasus'), 'PEGASUS');
  assert.throws(() => normalizeMissionKey('X" OR project = "Y'));
});

test('gate: CLEARED only when every item is ACCEPTED for the current revision', () => {
  const g = evaluateGate([ev('A', 'ACCEPTED'), ev('B', 'ACCEPTED')], [R3], 'ICD-3');
  assert.equal(g.gate, 'CLEARED');
  assert.equal(g.completeness, 100);
});

test('gate: any non-accepted item blocks (MISSING, SUBMITTED, REJECTED, REVERIFY)', () => {
  for (const s of ['MISSING', 'SUBMITTED', 'REJECTED', 'REVERIFY']) {
    assert.equal(evaluateGate([ev('A', 'ACCEPTED'), ev('B', s)], [R3], 'ICD-3').gate, 'BLOCKED', s);
  }
});

test('gate: no evidence at all is NOT_CONFIGURED, never CLEARED', () => {
  assert.equal(evaluateGate([], [R3], 'ICD-3').gate, 'NOT_CONFIGURED');
});

test('closed Jira task without valid evidence is reported and still blocks', () => {
  const g = evaluateGate([ev('A', 'MISSING', { jiraDone: true })], [R3], 'ICD-3');
  assert.equal(g.gate, 'BLOCKED');
  assert.deepEqual(g.closedButUnverified, ['P-A']);
});

test('revision mismatch: ACCEPTED evidence turns REVERIFY when a later revision changes its parameter', () => {
  const g = evaluateGate([ev('A', 'ACCEPTED')], [R3, R4], 'ICD-4');
  assert.equal(g.gate, 'BLOCKED');
  assert.equal(g.items[0].effectiveStatus, 'IMPACT_ASSESSMENT_REQUIRED');
  assert.match(g.items[0].staleness.reason, /sensor\.fov changed in ICD-4/);
});

test('ACCEPTED evidence stays valid when the later revision changes other parameters', () => {
  const g = evaluateGate([ev('A', 'ACCEPTED', { parameters: ['dock.clearance'] })], [R3, R4], 'ICD-4');
  assert.equal(g.gate, 'CLEARED');
});

test('evidence verified against an unregistered revision is stale', () => {
  const g = evaluateGate([ev('A', 'ACCEPTED', { revision: 'ICD-0' })], [R3], 'ICD-3');
  assert.equal(g.items[0].effectiveStatus, 'REVERIFY');
});

test('evidence without declared parameters is conservatively stale after any later revision', () => {
  const g = evaluateGate([ev('A', 'ACCEPTED', { parameters: [] })], [R3, R4], 'ICD-4');
  assert.equal(g.items[0].effectiveStatus, 'IMPACT_ASSESSMENT_REQUIRED');
});

test('risk level thresholds', () => {
  assert.deepEqual([0, 1, 2, 3, 9].map(riskLevel), ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL', 'CRITICAL']);
});

test('parseChanges: arrows, unicode arrow, new parameter, errors', () => {
  assert.deepEqual(parseChanges('sensor.fov: 60 -> 75\npower.x: 1 → 2\nnew.p: hot standby'), [
    { parameter: 'sensor.fov', from: '60', to: '75' },
    { parameter: 'power.x', from: '1', to: '2' },
    { parameter: 'new.p', from: null, to: 'hot standby' }
  ]);
  assert.throws(() => parseChanges('no colon here'));
  assert.throws(() => parseChanges('p: a -> '));
});

test('normalizeEvidenceIssue: label without property is MISSING', () => {
  const e = normalizeEvidenceIssue({ key: 'P-1', fields: { summary: 's', status: { name: 'Done', statusCategory: { key: 'done' } } } });
  assert.equal(e.status, 'MISSING');
  assert.equal(e.jiraDone, true);
  assert.equal(e.evidenceId, 'P-1');
});

test('normalizeEvidenceIssue: reads property value and ignores unknown status', () => {
  const ok = normalizeEvidenceIssue({ key: 'P-2', fields: {}, properties: { 'missionpulse.evidence': { evidenceId: 'EV-9', status: 'ACCEPTED', revision: 'ICD-3', parameters: ['a'] } } });
  assert.equal(ok.status, 'ACCEPTED');
  assert.deepEqual(ok.parameters, ['a']);
  const bad = normalizeEvidenceIssue({ key: 'P-3', fields: {}, properties: { 'missionpulse.evidence': { status: 'APPROVED' } } });
  assert.equal(bad.status, 'MISSING');
});

test('impact: only evidence verified against older revisions AND covering a changed parameter', () => {
  const evidence = [ev('A', 'ACCEPTED'), ev('B', 'SUBMITTED'), ev('C', 'ACCEPTED', { parameters: ['dock'] }), ev('D', 'MISSING')];
  const impact = computeImpact(evidence, [R3], R4);
  assert.deepEqual(impact.affected.map((a) => a.evidenceId), ['A', 'B']);
  assert.deepEqual(impact.unaffected.map((a) => a.evidenceId), ['C', 'D']);
});

test('proposal: stores PROPOSED, changes no baseline, writes no evidence, audits, and is idempotent', () => {
  const mission = { key: 'P', baseline: 'ICD-3', revisions: [R3] };
  const evidence = [ev('A', 'ACCEPTED'), ev('C', 'ACCEPTED', { parameters: ['dock'] })];
  const args = { mission, evidence, revisionId: 'ICD-4', summary: 's', changes: R4.changes, actor: 'u1', now: 't' };
  const plan = planProposal(args);
  assert.equal(plan.outcome, 'PROPOSED');
  assert.equal(plan.mission.baseline, 'ICD-3', 'active baseline unchanged');
  assert.equal(plan.revision.state, 'PROPOSED');
  assert.deepEqual(plan.revision.impact, { evidenceIds: ['A'], count: 1 });
  assert.equal(plan.evidenceUpdates, undefined, 'no evidence is touched');
  assert.deepEqual(plan.audit.map((x) => x.action), ['REVISION_PROPOSED']);
  // a PROPOSED revision does not make evidence stale: the gate is still CLEARED on the active baseline
  assert.equal(evaluateGate(evidence, plan.mission.revisions, 'ICD-3').gate, 'CLEARED');
  const again = planProposal({ ...args, mission: plan.mission });
  assert.equal(again.outcome, 'ALREADY_REGISTERED');
  assert.equal(again.audit.length, 0);
});

test('proposal requires an id and at least one change', () => {
  const base = { mission: { baseline: 'ICD-3', revisions: [R3] }, evidence: [], actor: 'u', now: 't' };
  assert.throws(() => planProposal({ ...base, revisionId: '', changes: R4.changes }));
  assert.throws(() => planProposal({ ...base, revisionId: 'X', changes: [] }));
});

test('review workflow: accept only from SUBMITTED, reject needs a reason, submit re-binds to baseline', () => {
  assert.throws(() => planReview({ evidence: ev('A', 'REVERIFY'), decision: 'ACCEPTED', reason: 'x', baseline: 'ICD-4', actor: 'u', now: 't' }), /must be SUBMITTED/);
  assert.throws(() => planReview({ evidence: ev('A', 'SUBMITTED'), decision: 'REJECTED', baseline: 'ICD-4', actor: 'u', now: 't' }), /reason/);
  const sub = planReview({ evidence: ev('A', 'REVERIFY'), decision: 'SUBMITTED', baseline: 'ICD-4', actor: 'u', now: 't' });
  assert.equal(sub.property.revision, 'ICD-4');
  const acc = planReview({ evidence: { ...ev('A', 'SUBMITTED'), revision: 'ICD-4' }, decision: 'ACCEPTED', reason: 'meets REQ-1', baseline: 'ICD-4', actor: 'u', now: 't' });
  assert.equal(acc.property.status, 'ACCEPTED');
  assert.equal(acc.property.decidedBy, 'u');
});

test('re-verification plan skips evidence that already has a task for the revision', () => {
  const evidence = [ev('A', 'REVERIFY'), ev('B', 'REVERIFY', { reverifyTask: { key: 'P-99', revision: 'ICD-4' } })];
  const plan = planReverifyTasks({ evidence, revisions: [R3, R4], revisionId: 'ICD-4' });
  assert.deepEqual(plan.tasks.map((t) => t.evidenceId), ['A']);
  assert.deepEqual(plan.skipped.map((s) => s.existingTask), ['P-99']);
  assert.throws(() => planReverifyTasks({ evidence, revisions: [R3], revisionId: 'ICD-4' }));
});

test('audit log is capped', () => {
  const big = Array.from({ length: AUDIT_LIMIT + 20 }, (_, i) => ({ i }));
  assert.equal(appendAudit(big, [{ i: 'new' }]).length, AUDIT_LIMIT);
});

test('team impact groups open evidence by component and assignee', () => {
  const g = evaluateGate([
    ev('A', 'MISSING', { components: ['GNC'], assignee: { displayName: 'Ana' } }),
    ev('B', 'MISSING', { components: ['GNC'], assignee: { displayName: 'Bo' } }),
    ev('C', 'ACCEPTED', { components: ['Power'] })
  ], [R3], 'ICD-3');
  const t = teamImpact(g.items);
  assert.equal(t.length, 1);
  assert.deepEqual(t[0], { team: 'GNC', openItems: 2, assignees: ['Ana', 'Bo'], items: [{ evidenceId: 'A', issueKey: 'P-A', status: 'MISSING' }, { evidenceId: 'B', issueKey: 'P-B', status: 'MISSING' }] });
});
