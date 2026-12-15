import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeJira } from './fake-jira.js';
import * as svc from '../src/service.js';
import {
  adoptionJql, planAdoption, ADOPT_LIMIT, buildMissionFromSetup, planMetaUpdate, recordedImpact,
  normalizeRidIssue, openRidsForGate, validateRid, evaluateGate, explainGate, planProposal
} from '../src/core/gate.js';
import { TEMPLATES, templateByKey } from '../src/core/templates.js';
import { buildBrief } from '../src/core/brief.js';
import { registerAndAssess, submitAndAccept } from './helpers.js';

const R3 = { id: 'R3', changes: [{ parameter: 'baseline' }] };
const ev = (id, status, extra = {}) => ({
  issueKey: `P-${id}`, summary: id, jiraDone: false, assignee: null, components: [], evidenceId: id, status, revision: 'R3',
  parameters: ['x'], reason: null, reverifyTask: null, requirementId: null, method: null, subsystem: null,
  radiationSensitive: false, testWindow: null, ...extra
});

// ---------------- templates + setup validation
test('templates only set gate names; four presets', () => {
  assert.deepEqual(TEMPLATES.map((t) => t.key), ['spacecraft', 'esa', 'launcher', 'ground']);
  assert.deepEqual(templateByKey('spacecraft').phases, ['SRR', 'PDR', 'CDR', 'TRR', 'FRR', 'Launch']);
  assert.deepEqual(templateByKey('esa').phases, ['SRR', 'PDR', 'CDR', 'QR', 'AR']);
  assert.equal(templateByKey('nope'), null);
  for (const t of TEMPLATES) assert.ok(!/complian/i.test(t.label), 'no compliance claims');
});

test('buildMissionFromSetup: valid input, defaults and every validation error', () => {
  const tpl = templateByKey('esa');
  const m = buildMissionFromSetup({ name: ' Orion-X ', baseline: 'ICD-1', vehicle: 'V1', reviewDate: '2027-03-01', currentGate: 'CDR' }, tpl, 'u', 'now');
  assert.deepEqual([m.name, m.sample, m.baseline, m.lifecycle.current, m.vehicle], ['Orion-X', false, 'ICD-1', 'CDR', 'V1']);
  assert.equal(m.revisions[0].id, 'ICD-1');
  assert.equal(buildMissionFromSetup({ name: 'a', baseline: 'b' }, tpl, 'u', 'n').lifecycle.current, 'SRR', 'defaults to the first gate');
  assert.throws(() => buildMissionFromSetup({ name: '', baseline: 'b' }, tpl, 'u', 'n'), /name is required/);
  assert.throws(() => buildMissionFromSetup({ name: 'a', baseline: '' }, tpl, 'u', 'n'), /ICD baseline/);
  assert.throws(() => buildMissionFromSetup({ name: 'a', baseline: 'b' }, null, 'u', 'n'), /template/);
  assert.throws(() => buildMissionFromSetup({ name: 'a', baseline: 'b', reviewDate: 'soon' }, tpl, 'u', 'n'), /valid date/);
  assert.throws(() => buildMissionFromSetup({ name: 'a', baseline: 'b', currentGate: 'TRR' }, tpl, 'u', 'n'), /must be one of/);
});

// ---------------- adoption
test('adoptionJql: default label, custom label, own JQL wrapped in the project; bad input rejected', () => {
  assert.equal(adoptionJql('scrum', {}), 'project = "SCRUM" AND labels = "verification" ORDER BY key ASC');
  assert.equal(adoptionJql('SCRUM', { label: 'my-evidence' }), 'project = "SCRUM" AND labels = "my-evidence" ORDER BY key ASC');
  assert.equal(adoptionJql('SCRUM', { jql: 'issuetype = Task' }), 'project = "SCRUM" AND (issuetype = Task) ORDER BY key ASC');
  assert.throws(() => adoptionJql('SCRUM', { jql: 'a = b ORDER BY created' }), /ORDER BY/);
  assert.throws(() => adoptionJql('SCRUM', { label: 'x" OR project = "Y' }), /label/);
  assert.throws(() => adoptionJql('SCRUM', { label: 'two words' }), /label/);
  assert.throws(() => adoptionJql('bad key', {}), /valid Jira project key/);
});

test('planAdoption: adopted evidence starts MISSING; skips existing, gate review, RIDs; caps the batch', () => {
  const mk = (key, labels = []) => ({ key, fields: { labels } });
  const issues = [mk('P-1'), mk('P-2', ['mp-evidence']), mk('P-3', ['mp-gate-review']), mk('P-4', ['RID']), mk('P-5')];
  const p = planAdoption(issues, new Set(['P-5']), 'ICD-1');
  assert.deepEqual(p.adopt.map((a) => a.issueKey), ['P-1']);
  assert.equal(p.adopt[0].property.status, 'MISSING');
  assert.equal(p.adopt[0].property.revision, 'ICD-1');
  assert.equal(p.skippedAlready, 4);
  const many = Array.from({ length: ADOPT_LIMIT + 7 }, (_, i) => mk(`P-${100 + i}`));
  const q = planAdoption(many, new Set(), 'B');
  assert.equal(q.adopt.length, ADOPT_LIMIT);
  assert.equal(q.leftOver, 7);
});

// ---------------- evidence details
test('planMetaUpdate: normalizes, detects changes, validates method and window', () => {
  const base = ev('A', 'MISSING');
  const u = planMetaUpdate(base, { requirementId: ' REQ-1 ', method: 'Test', subsystem: 'GNC', parameters: 'sensor.fov, gnc.gain ,', radiationSensitive: true, windowStart: '2026-12-14', windowEnd: '2026-12-15' }, 'u', 't');
  assert.deepEqual(u.changed.sort(), ['method', 'parameters', 'radiationSensitive', 'requirementId', 'subsystem', 'testWindow']);
  assert.equal(u.property.requirementId, 'REQ-1');
  assert.deepEqual(u.property.parameters, ['sensor.fov', 'gnc.gain']);
  assert.equal(u.property.testWindow.end, '2026-12-15T23:59:59.000Z', 'date-only end covers the whole day');
  assert.equal(u.property.status, 'MISSING', 'status untouched');
  assert.equal(u.audit[0].action, 'EVIDENCE_DETAILS_UPDATED');
  assert.throws(() => planMetaUpdate(base, { method: 'Guess' }, 'u', 't'), /Verification method/);
  assert.throws(() => planMetaUpdate(base, { radiationSensitive: true, windowStart: 'x', windowEnd: 'y' }, 'u', 't'), /valid start and end/);
  assert.throws(() => planMetaUpdate(base, { radiationSensitive: true, windowStart: '2026-12-15', windowEnd: '2026-12-14' }, 'u', 't'), /before its start/);
  assert.throws(() => planMetaUpdate(base, { requirementId: 'x'.repeat(61) }, 'u', 't'), /too long/);
});

test('planMetaUpdate: no change means no audit; window dropped when not radiation sensitive', () => {
  const base = ev('A', 'MISSING', { parameters: ['x'] });
  const same = planMetaUpdate(base, { parameters: 'x' }, 'u', 't');
  assert.deepEqual(same.changed, []);
  assert.deepEqual(same.audit, []);
  const w = planMetaUpdate(base, { radiationSensitive: false, windowStart: '2026-12-14', windowEnd: '2026-12-15', parameters: 'x' }, 'u', 't');
  assert.equal(w.property.testWindow, null);
});

// ---------------- recorded impact
test('recordedImpact: uses the stored record; falls back to the audit log; "none" for a baseline', () => {
  const items = [ev('A', 'ACCEPTED', { subsystem: 'GNC' }), ev('B', 'REVERIFY', { subsystem: 'GNC' }), ev('C', 'ACCEPTED', { subsystem: 'Power' })]
    .map((e) => ({ ...e, effectiveStatus: e.status }));
  const fromRecord = recordedImpact({ id: 'R4', impact: { evidenceIds: ['A', 'B'], count: 2 } }, [], items);
  assert.deepEqual([fromRecord.source, fromRecord.count, fromRecord.reverified, fromRecord.stillOpen], ['registration record', 2, 1, 1]);
  assert.deepEqual(fromRecord.blast, [{ subsystem: 'GNC', count: 2 }]);
  const audit = [
    { action: 'REVISION_REGISTERED', object: 'R4', at: 't1' },
    { action: 'EVIDENCE_MARKED_REVERIFY', object: 'A', at: 't1' },
    { action: 'EVIDENCE_MARKED_REVERIFY', object: 'C', at: 't1' },
    { action: 'EVIDENCE_MARKED_REVERIFY', object: 'B', at: 't9' }
  ];
  const fromAudit = recordedImpact({ id: 'R4' }, audit, items);
  assert.deepEqual([fromAudit.source, fromAudit.count, fromAudit.evidenceIds], ['audit log', 2, ['A', 'C']]);
  assert.deepEqual(recordedImpact({ id: 'R3' }, [], items), { revisionId: 'R3', state: null, source: 'none', count: 0, evidenceIds: [], resolved: 0, noImpact: 0, assessed: 0, reverified: 0, stillOpen: 0, blast: [] });
});

test('planProposal stores the recorded impact on the revision', () => {
  const plan = planProposal({ mission: { baseline: 'R3', revisions: [R3] }, evidence: [ev('A', 'ACCEPTED'), ev('B', 'ACCEPTED', { parameters: ['other'] })], revisionId: 'R4', summary: 's', changes: [{ parameter: 'x', from: '1', to: '2' }], actor: 'u', now: 't' });
  assert.deepEqual(plan.revision.impact, { evidenceIds: ['A'], count: 1 });
});

// ---------------- RIDs
test('RIDs: normalize, current-gate filtering, only people close them, validation', () => {
  const issue = (key, status, prop) => ({ key, fields: { summary: key, status: { name: status, statusCategory: { key: status === 'Done' ? 'done' : 'new' } } }, properties: prop ? { 'missionpulse.rid': prop } : {} });
  const rids = [
    normalizeRidIssue(issue('R-1', 'To Do', { severity: 'Major', gate: 'CDR' })),
    normalizeRidIssue(issue('R-2', 'Done', { severity: 'Minor', gate: 'CDR' })),
    normalizeRidIssue(issue('R-3', 'To Do', { severity: 'Minor', gate: 'PDR' })),
    normalizeRidIssue(issue('R-4', 'To Do', null))
  ];
  assert.deepEqual(openRidsForGate(rids, 'CDR').map((r) => r.key), ['R-1', 'R-4'], 'closed and other-gate RIDs do not block; unknown gate does');
  assert.equal(rids[1].done, true);
  assert.deepEqual(validateRid({ title: ' T ', severity: 'Major', description: ' d ' }), { title: 'T', description: 'd', severity: 'Major', dueDate: null });
  assert.throws(() => validateRid({ title: '', severity: 'Major' }), /needs a title/);
  assert.throws(() => validateRid({ title: 'x', severity: 'Huge' }), /Severity/);
});

test('an open RID blocks the gate even when all evidence is accepted, and the reason says so', () => {
  const rid = { key: 'R-1', severity: 'Major', gate: 'CDR', assignee: null };
  const g = evaluateGate([ev('A', 'ACCEPTED')], [R3], 'R3', [rid]);
  assert.equal(g.gate, 'BLOCKED');
  assert.equal(explainGate(g), 'Blocked because 1 RID is still open (R-1).');
  const both = evaluateGate([ev('A', 'MISSING')], [R3], 'R3', [rid]);
  assert.match(explainGate(both), /1 of 1 evidence items.*; and 1 RID is still open \(R-1\)\./);
  assert.equal(evaluateGate([ev('A', 'ACCEPTED')], [R3], 'R3', []).gate, 'CLEARED');
  assert.match(explainGate(evaluateGate([ev('A', 'ACCEPTED')], [R3], 'R3', [])), /no RID is open/);
});

test('brief lists open RIDs', () => {
  const gate = evaluateGate([ev('A', 'ACCEPTED')], [R3], 'R3', [{ key: 'R-1' }]);
  assert.match(buildBrief({ date: 'd', gate, weather: null }).lines.join('\n'), /Open RIDs: 1 \(R-1\)/);
  assert.match(buildBrief({ date: 'd', gate: evaluateGate([ev('A', 'ACCEPTED')], [R3], 'R3', []), weather: null }).lines.join('\n'), /Open RIDs: none/);
});

// ---------------- services: the real-team flow
async function teamProject() {
  const jira = createFakeJira();
  jira.addIssue({ summary: 'Verify thermal model', labels: ['verification'] });
  jira.addIssue({ summary: 'Verify FOV', labels: ['verification'] });
  jira.addIssue({ summary: 'Unrelated bug', labels: ['bug'] });
  const input = { name: 'Orion-X', vehicle: 'V1', baseline: 'ICD-1', template: 'spacecraft', currentGate: 'CDR', reviewDate: '2027-03-01', label: 'verification' };
  return { jira, input };
}

test('setup: adopts ONLY matching issues as MISSING evidence, creates one Gate Review issue, invents nothing', async () => {
  const { jira, input } = await teamProject();
  const pre = await svc.previewAdoption(jira, { missionKey: 'SCRUM', label: 'verification' });
  assert.deepEqual([pre.found, pre.willAdopt], [2, 2]);
  const r = await svc.setupMission(jira, { missionKey: 'SCRUM', input, actor: 'u1' });
  assert.equal(r.status, 'CREATED');
  assert.equal(r.adopted.length, 2);
  const m = await jira.loadMission('SCRUM');
  assert.deepEqual([m.sample, m.name, m.lifecycle.current, m.gateReviewIssue], [false, 'Orion-X', 'CDR', r.gateReviewIssue]);
  const evidence = [...jira.state.issues.values()].filter((i) => i.property);
  assert.equal(evidence.length, 2);
  assert.ok(evidence.every((i) => i.property.status === 'MISSING' && i.fields.labels.includes('mp-evidence')));
  assert.equal([...jira.state.issues.values()].filter((i) => i.fields.labels.includes('mp-gate-review')).length, 1);
  assert.equal((await svc.getGateStatus(jira, 'SCRUM')).gateStatus, 'BLOCKED');
  assert.ok((await jira.loadAudit('SCRUM')).some((a) => a.action === 'MISSION_CREATED'));
  // second attempt refuses, nothing duplicated
  await assert.rejects(() => svc.setupMission(jira, { missionKey: 'SCRUM', input, actor: 'u1' }), /already has a mission/);
});

test('setup validation errors leave the project untouched', async () => {
  const { jira, input } = await teamProject();
  await assert.rejects(() => svc.setupMission(jira, { missionKey: 'SCRUM', input: { ...input, name: '' }, actor: 'u' }), /name is required/);
  assert.equal(await jira.loadMission('SCRUM'), null);
  await assert.rejects(() => svc.setupMission(jira, { missionKey: 'SCRUM', input: { ...input, template: 'x' }, actor: 'u' }), /template/);
});

test('real flow: submit, accept, then a RID blocks the gate until a person closes it in Jira', async () => {
  const { jira, input } = await teamProject();
  await svc.setupMission(jira, { missionKey: 'SCRUM', input, actor: 'u1' });
  for (const id of [...jira.state.issues.values()].filter((i) => i.property).map((i) => i.property.evidenceId)) {
    await submitAndAccept(jira, 'SCRUM', id, { submitter: 'eng', acceptor: 'rev' });
  }
  assert.equal((await svc.getGateStatus(jira, 'SCRUM')).gateStatus, 'CLEARED');

  const raised = await svc.raiseRid(jira, { missionKey: 'SCRUM', input: { title: 'Thermal margin too small', severity: 'Major', description: 'see TVAC' }, actor: 'rev' });
  assert.equal(raised.status, 'RAISED');
  const rid = jira.state.issues.get(raised.rid);
  assert.ok(rid.fields.labels.includes('RID'));
  assert.deepEqual([rid.ridProp.gate, rid.ridProp.severity], ['CDR', 'Major']);

  const blocked = await svc.getGateStatus(jira, 'SCRUM');
  assert.equal(blocked.gateStatus, 'BLOCKED');
  assert.equal(blocked.openRidCount, 1);
  assert.match(blocked.blockedBecause, /RID is still open/);
  assert.equal((await svc.getOpenRids(jira, 'SCRUM')).openRids[0].rid, raised.rid);
  assert.equal((await svc.getRiskSummary(jira, 'SCRUM')).riskLevel, 'MEDIUM');
  assert.match((await svc.gateGuard(jira, (await jira.loadMission('SCRUM')).gateReviewIssue)).message, /RID is still open/);

  // The app has no way to close a RID: a person does it in Jira.
  jira.closeIssue(raised.rid);
  assert.equal((await svc.getGateStatus(jira, 'SCRUM')).gateStatus, 'CLEARED');
  assert.equal((await svc.getOpenRids(jira, 'SCRUM')).openCount, 0);
});

test('a RID raised for an earlier gate stops blocking once the mission moves to the next gate', async () => {
  const { jira, input } = await teamProject();
  await svc.setupMission(jira, { missionKey: 'SCRUM', input, actor: 'u1' });
  const r = await svc.raiseRid(jira, { missionKey: 'SCRUM', input: { title: 'x', severity: 'Minor' }, actor: 'u' });
  assert.equal((await svc.getOpenRids(jira, 'SCRUM')).openCount, 1);
  await svc.updateMission(jira, { missionKey: 'SCRUM', input: { currentGate: 'TRR' }, actor: 'u' });
  assert.equal((await svc.getOpenRids(jira, 'SCRUM')).openCount, 0, `RID ${r.rid} belongs to CDR`);
  await assert.rejects(() => svc.updateMission(jira, { missionKey: 'SCRUM', input: { currentGate: 'ZZZ' }, actor: 'u' }), /must be one of/);
});

test('edit mission: basics + adopt more issues; evidence statuses untouched', async () => {
  const { jira, input } = await teamProject();
  await svc.setupMission(jira, { missionKey: 'SCRUM', input, actor: 'u1' });
  const first = [...jira.state.issues.values()].find((i) => i.property);
  first.property.status = 'ACCEPTED';
  jira.addIssue({ summary: 'Late verification', labels: ['verification'] });
  const r = await svc.updateMission(jira, { missionKey: 'SCRUM', input: { name: 'Orion-X2', reviewDate: '2027-06-01', adopt: true, label: 'verification' }, actor: 'u' });
  assert.deepEqual(r.changed.sort(), ['name', 'reviewDate']);
  assert.equal(r.adopted.length, 1, 'only the new issue');
  assert.equal(first.property.status, 'ACCEPTED');
  await assert.rejects(() => svc.updateMission(jira, { missionKey: 'SCRUM', input: { name: ' ' }, actor: 'u' }), /name is required/);
});

test('updateEvidenceDetails writes the property, a comment and an audit entry; rejects non-evidence', async () => {
  const { jira, input } = await teamProject();
  await svc.setupMission(jira, { missionKey: 'SCRUM', input, actor: 'u1' });
  const ev1 = [...jira.state.issues.values()].find((i) => i.property);
  const r = await svc.updateEvidenceDetails(jira, { missionKey: 'SCRUM', issueKey: ev1.key, input: { requirementId: 'REQ-9', method: 'Test', subsystem: 'Thermal', parameters: 'thermal.max_c' }, actor: 'u' });
  assert.equal(r.status, 'UPDATED');
  assert.deepEqual([ev1.property.requirementId, ev1.property.method, ev1.property.parameters], ['REQ-9', 'Test', ['thermal.max_c']]);
  assert.equal(ev1.property.status, 'MISSING');
  assert.ok(jira.state.comments.some((c) => c.issueKey === ev1.key));
  assert.ok((await jira.loadAudit('SCRUM')).some((a) => a.action === 'EVIDENCE_DETAILS_UPDATED'));
  assert.equal((await svc.updateEvidenceDetails(jira, { missionKey: 'SCRUM', issueKey: ev1.key, input: { requirementId: 'REQ-9', method: 'Test', subsystem: 'Thermal', parameters: 'thermal.max_c' }, actor: 'u' })).status, 'NO_CHANGE');
  const bug = [...jira.state.issues.values()].find((i) => i.fields.labels.includes('bug'));
  await assert.rejects(() => svc.updateEvidenceDetails(jira, { missionKey: 'SCRUM', issueKey: bug.key, input: {}, actor: 'u' }), /not tracked as evidence/);
});

test('proposal records its impact on the revision; the recorded impact survives later re-verification', async () => {
  const jira = createFakeJira();
  await svc.seedSample(jira, { missionKey: 'SCRUM', actor: 'u1' });
  await registerAndAssess(jira, { missionKey: 'SCRUM', revisionId: 'ICD-POWER-004', summary: 's', changesText: 'sensor.fov: 60 -> 75\npower.budget_w: 85 -> 92\npower.redundancy: a -> b' });
  const m = await jira.loadMission('SCRUM');
  const rev = m.revisions[m.revisions.length - 1];
  assert.equal(rev.impact.count, 4);
  assert.equal(rev.state, 'ACTIVE');
  // all four re-verified later: the record still says 4 affected
  for (const id of rev.impact.evidenceIds) await submitAndAccept(jira, 'SCRUM', id);
  const s = await svc.loadState(jira, 'SCRUM');
  const rec = recordedImpact(rev, await jira.loadAudit('SCRUM'), s.gate.items);
  assert.deepEqual([rec.count, rec.reverified, rec.stillOpen, rec.assessed], [4, 4, 0, 4]);
});
