import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeJira } from './fake-jira.js';
import * as svc from '../src/service.js';
import { registerAndAssess, createTasks, submitAndAccept } from './helpers.js';
import {
  blastRadius, whoMustAct, explainGate, nextActions, daysUntil, lifecycleItems, parseProposedChanges,
  propertyFrom, evaluateGate, normalizeEvidenceIssue
} from '../src/core/gate.js';
import { radiationAdvisory } from '../src/core/space-weather.js';
import { buildBrief, briefMarker } from '../src/core/brief.js';
import { buildPackHtml, summaryText } from '../src/core/pack.js';

const R3 = { id: 'R3', changes: [{ parameter: 'baseline' }] };
const ev = (id, status, extra = {}) => ({
  issueKey: `P-${id}`, summary: id, jiraDone: false, assignee: null, components: [], evidenceId: id, status,
  revision: 'R3', parameters: ['x'], reason: null, reverifyTask: null, requirementId: null, method: null,
  subsystem: null, radiationSensitive: false, testWindow: null, ...extra
});

test('blast radius counts affected evidence per subsystem, biggest first', () => {
  const r = blastRadius([{ subsystem: 'Power' }, { subsystem: 'GNC' }, { subsystem: 'Power' }, { subsystem: null }]);
  assert.deepEqual(r, [{ subsystem: 'Power', count: 2 }, { subsystem: '(no subsystem)', count: 1 }, { subsystem: 'GNC', count: 1 }].sort((a, b) => b.count - a.count || a.subsystem.localeCompare(b.subsystem)));
  assert.deepEqual(blastRadius([]), []);
});

test('who must act groups by assignee with teams', () => {
  const w = whoMustAct([
    { evidenceId: 'A', assignee: { displayName: 'Ana' }, components: ['GNC'] },
    { evidenceId: 'B', assignee: { displayName: 'Ana' }, components: ['Power'] },
    { evidenceId: 'C', assignee: null, components: [] }
  ]);
  assert.deepEqual(w, [{ who: 'Ana', teams: ['GNC', 'Power'], evidence: ['A', 'B'] }, { who: 'Unassigned', teams: [], evidence: ['C'] }]);
});

test('explainGate: one true sentence per state', () => {
  assert.match(explainGate(evaluateGate([ev('A', 'ACCEPTED')], [R3], 'R3')), /All 1 evidence items are accepted/);
  const g = evaluateGate([ev('A', 'REVERIFY'), ev('B', 'MISSING'), ev('C', 'SUBMITTED'), ev('D', 'ACCEPTED')], [R3], 'R3');
  assert.equal(explainGate(g), 'Blocked because 3 of 4 evidence items are not valid for R3: 1 need re-verification, 1 are missing, 1 await human review.');
  assert.equal(explainGate(evaluateGate([], [R3], 'R3')), 'No evidence items are tracked yet.');
});

test('nextActions: priority order, limit 3, reviewer owns SUBMITTED', () => {
  const g = evaluateGate([
    ev('S', 'SUBMITTED'), ev('M', 'MISSING', { assignee: { displayName: 'Bo' } }), ev('V', 'REVERIFY', { assignee: { displayName: 'Ana' } }),
    ev('R', 'REJECTED'), ev('OK', 'ACCEPTED')
  ], [R3], 'R3');
  const a = nextActions(g.openItems);
  assert.deepEqual(a.map((x) => x.evidenceId), ['V', 'R', 'M']);
  assert.equal(a[0].owner, 'Ana');
  assert.equal(nextActions(g.openItems, 4)[3].owner, 'Review board');
});

test('daysUntil and lifecycle strip', () => {
  const now = Date.parse('2026-12-14T00:00:00Z');
  assert.equal(daysUntil('2026-12-24', now), 10);
  assert.equal(daysUntil('2026-12-10', now), -4);
  assert.equal(daysUntil(null, now), null);
  assert.equal(daysUntil('garbage', now), null);
  const items = lifecycleItems({ phases: ['PDR', 'CDR', 'TRR'], current: 'CDR' });
  assert.deepEqual(items.map((i) => i.status), ['visited', 'current', 'unvisited']);
  assert.ok(lifecycleItems(undefined).length === 5, 'defaults to PDR..Launch');
});

test('parseProposedChanges accepts one-line semicolon form', () => {
  assert.deepEqual(parseProposedChanges('sensor.fov: 75 -> 80; power.x: 1 -> 2'), [
    { parameter: 'sensor.fov', from: '75', to: '80' }, { parameter: 'power.x', from: '1', to: '2' }]);
});

test('propertyFrom keeps all metadata when status changes', () => {
  const e = ev('A', 'ACCEPTED', { requirementId: 'REQ-1', method: 'Test', subsystem: 'GNC', radiationSensitive: true, testWindow: { start: 'a', end: 'b' } });
  const p = propertyFrom(e, { status: 'REVERIFY' });
  assert.equal(p.status, 'REVERIFY');
  assert.deepEqual([p.requirementId, p.method, p.subsystem, p.radiationSensitive, p.testWindow], ['REQ-1', 'Test', 'GNC', true, { start: 'a', end: 'b' }]);
});

test('normalizeEvidenceIssue reads the metadata fields', () => {
  const n = normalizeEvidenceIssue({ key: 'P-1', fields: {}, properties: { 'missionpulse.evidence': { evidenceId: 'E', status: 'ACCEPTED', requirementId: 'R', method: 'Test', subsystem: 'S', radiationSensitive: true, testWindow: { start: 'a', end: 'b' } } } });
  assert.deepEqual([n.requirementId, n.method, n.subsystem, n.radiationSensitive], ['R', 'Test', 'S', true]);
});

// ---- radiation advisory
const H = 3600000;
const now = Date.parse('2026-12-14T12:00:00Z');
const win = { start: '2026-12-14T06:00:00Z', end: '2026-12-14T10:00:00Z' };
const sens = ev('A', 'ACCEPTED', { radiationSensitive: true, testWindow: win });
const reading = (iso, flux) => ({ t: Date.parse(iso), iso, flux });

test('advisory: M flare inside the window triggers an advisory (status untouched)', () => {
  const a = radiationAdvisory(sens, [reading('2026-12-14T07:00:00Z', 1.5e-5), reading('2026-12-14T08:00:00Z', 2e-7)], now);
  assert.equal(a.flareClass, 'M1.5');
  assert.match(a.message, /Advisory only/);
  assert.equal(sens.status, 'ACCEPTED');
});

test('advisory: also within 24 h after the window, but not before it or later', () => {
  assert.ok(radiationAdvisory(sens, [reading('2026-12-14T11:30:00Z', 2e-4)], now), 'after window, within 24 h');
  assert.equal(radiationAdvisory(sens, [reading('2026-12-14T05:00:00Z', 2e-4)], now), null, 'before window');
  assert.equal(radiationAdvisory(sens, [reading('2026-12-15T11:00:00Z', 2e-4)], Date.parse('2026-12-16T00:00:00Z')), null, 'more than 24h after');
});

test('advisory: needs radiationSensitive, a window and readings; C-class is not an advisory', () => {
  const r = [reading('2026-12-14T07:00:00Z', 1.5e-5)];
  assert.equal(radiationAdvisory({ ...sens, radiationSensitive: false }, r, now), null);
  assert.equal(radiationAdvisory({ ...sens, testWindow: null }, r, now), null);
  assert.equal(radiationAdvisory({ ...sens, testWindow: { start: 'x', end: 'y' } }, r, now), null);
  assert.equal(radiationAdvisory(sens, [], now), null);
  assert.equal(radiationAdvisory(sens, [reading('2026-12-14T07:00:00Z', 5e-6)], now), null);
});

// ---- brief + pack (pure)
test('brief: new blockers, tasks, NOAA with source/time; unavailable NOAA is not an all-clear', () => {
  const gate = evaluateGate([ev('A', 'REVERIFY'), ev('B', 'MISSING'), ev('C', 'ACCEPTED')], [R3], 'R3');
  const b = buildBrief({ date: '2026-12-14', gate, previousOpenIds: ['A'], openTasks: 2, weather: { status: 'OK', flareClass: 'B4.7', observedAt: 't', source: 'NOAA SWPC' } });
  assert.equal(b.lines[0], briefMarker('2026-12-14'));
  assert.match(b.lines[1], /BLOCKED for R3\. Readiness 33%/);
  assert.match(b.lines[2], /New blockers since the last brief: B\./);
  assert.match(b.lines.join('\n'), /Open re-verification tasks: 2/);
  assert.match(b.lines.join('\n'), /B4\.7, observed t \(source: NOAA SWPC\)/);
  const off = buildBrief({ date: 'd', gate, weather: { status: 'UNAVAILABLE' } });
  assert.match(off.lines.join('\n'), /not an all-clear/);
});

test('pack html escapes content and carries the review-board disclaimer and sign-off table', () => {
  const gate = evaluateGate([ev('A', 'ACCEPTED')], [R3], 'R3');
  const html = buildPackHtml({
    mission: { name: 'M <b>', sample: true, reviewDate: '2027-01-01' }, gate, revisions: [{ id: 'R3', changes: [{ parameter: 'p', from: null, to: '<x>' }] }],
    rows: [{ evidenceId: 'A', title: 'a & b', status: 'ACCEPTED', jiraIssue: 'P-A' }], openItems: [], weather: null,
    generatedAt: 't', explanation: 'ok', daysToReview: 5
  });
  assert.ok(!html.includes('<b>'), 'mission name is escaped');
  assert.ok(html.includes('&lt;x&gt;') && html.includes('a &amp; b'));
  assert.match(html, /not by MissionPulse/);
  assert.match(html, /Sign-off/);
  assert.match(summaryText({ mission: { name: 'M', sample: true }, gate, explanation: 'ok', weather: null, generatedAt: 't' }), /SAMPLE DATA - FICTIONAL/);
});

// ---- services
async function seeded() {
  const jira = createFakeJira();
  await svc.seedSample(jira, { missionKey: 'SCRUM', actor: 'u1' });
  return jira;
}
const ICD4 = { missionKey: 'SCRUM', revisionId: 'ICD-POWER-004', summary: 's', actor: 'u1', changesText: 'sensor.fov: 60 -> 75\npower.budget_w: 85 -> 92\npower.redundancy: single -> hot standby' };

test('seed creates the Gate Review issue and records it; sample evidence carries metadata', async () => {
  const jira = await seeded();
  const m = await jira.loadMission('SCRUM');
  assert.ok(m.gateReviewIssue);
  assert.equal(m.schema, 3);
  assert.ok(m.reviewDate && m.vehicle && m.lifecycle.current === 'CDR');
  const props = [...jira.state.issues.values()].filter((i) => i.property).map((i) => i.property);
  assert.ok(props.every((p) => p.requirementId && p.method && p.subsystem));
  assert.equal(props.filter((p) => p.radiationSensitive).length, 1);
});

test('seed upgrades an older sample (no metadata, schema 1) without touching statuses', async () => {
  const jira = await seeded();
  // simulate a v1 sample: strip metadata, mark one REVERIFY, schema 1, no gate issue pointer
  for (const i of jira.state.issues.values()) if (i.property) { delete i.property.method; delete i.property.subsystem; }
  const first = [...jira.state.issues.values()].find((i) => i.property);
  first.property.status = 'REVERIFY';
  const m = await jira.loadMission('SCRUM');
  await jira.setProjectProperty('SCRUM', 'missionpulse.mission', { ...m, schema: 1, vehicle: undefined, reviewDate: undefined, lifecycle: undefined });
  const issuesBefore = jira.state.issues.size;
  const r = await svc.seedSample(jira, { missionKey: 'SCRUM', actor: 'u1' });
  assert.equal(jira.state.issues.size, issuesBefore, 'nothing new created');
  assert.equal(r.upgraded.length, 6);
  assert.equal(first.property.status, 'REVERIFY', 'status untouched');
  assert.ok(first.property.method);
  assert.equal((await jira.loadMission('SCRUM')).schema, 3);
});

test('metadata survives register -> review -> task creation writes', async () => {
  const jira = await seeded();
  await registerAndAssess(jira, ICD4);
  await createTasks(jira, { missionKey: 'SCRUM', revisionId: 'ICD-POWER-004' });
  await svc.reviewEvidence(jira, { missionKey: 'SCRUM', evidenceId: 'EV-001', decision: 'SUBMITTED', actor: 'u' });
  const ev1 = [...jira.state.issues.values()].find((i) => i.property && i.property.evidenceId === 'EV-001').property;
  assert.deepEqual([ev1.requirementId, ev1.method, ev1.subsystem, ev1.radiationSensitive], ['REQ-SEN-010', 'Test', 'Sensors', true]);
  assert.ok(ev1.reverifyTask, 'task link kept');
});

test('MCP what-if: unregistered ICD-POWER-005 shows impact, who must act and blast radius, saves NOTHING', async () => {
  const jira = await seeded();
  await registerAndAssess(jira, ICD4);
  for (const id of ['EV-001', 'EV-002', 'EV-004', 'EV-006']) {
    await submitAndAccept(jira, 'SCRUM', id);
  }
  const before = JSON.stringify(await jira.loadMission('SCRUM'));
  const auditBefore = (await jira.loadAudit('SCRUM')).length;
  const out = await svc.getRevisionImpact(jira, 'SCRUM', 'ICD-POWER-005', 'sensor.fov: 75 -> 80');
  assert.equal(out.proposedNotSaved, true);
  assert.deepEqual(out.affected.map((a) => a.evidenceId).sort(), ['EV-001', 'EV-002']);
  assert.deepEqual(out.blastRadiusBySubsystem.map((b) => b.subsystem).sort(), ['GNC', 'Sensors']);
  assert.ok(out.whoMustAct.length >= 1);
  assert.match(out.note, /WHAT-IF ONLY/);
  assert.equal(JSON.stringify(await jira.loadMission('SCRUM')), before, 'mission untouched');
  assert.equal((await jira.loadAudit('SCRUM')).length, auditBefore, 'no audit written');
  // not registered and no changes given -> helpful error
  assert.equal((await svc.getRevisionImpact(jira, 'SCRUM', 'ICD-POWER-005')).status, 'ERROR');
  // then task creation for an unregistered revision is refused politely
  const t = await svc.createReverificationTasks(jira, { missionKey: 'SCRUM', revisionId: 'ICD-POWER-005', actor: 'u' });
  assert.equal(t.status, 'REVISION_NOT_REGISTERED');
});

test('gate status exposes blockedBecause, next actions and radiation advisories (advisory only)', async () => {
  const jira = await seeded();
  await registerAndAssess(jira, ICD4);
  const now = Date.now();
  // readings with an M flare inside EV-001's sample window (now-6h .. now+6h)
  const env = { getReadings: async () => [{ t: now - H, iso: new Date(now - H).toISOString(), flux: 3e-5 }] };
  const g = await svc.getGateStatus(jira, 'SCRUM', env);
  assert.match(g.blockedBecause, /^Blocked because 4 of 6/);
  assert.equal(g.nextActions.length, 3);
  assert.equal(g.spaceWeatherAdvisories.length, 1);
  assert.equal(g.spaceWeatherAdvisories[0].evidenceId, 'EV-001');
  assert.equal(g.gateStatus, 'BLOCKED');
  const m = await svc.getMissingEvidence(jira, 'SCRUM', env);
  assert.equal(m.spaceWeatherAdvisories.length, 1);
  const plain = await svc.getGateStatus(jira, 'SCRUM');
  assert.deepEqual(plain.spaceWeatherAdvisories, []);
});

test('Gate Guard: blocks only the Gate Review issue while BLOCKED; allows when CLEARED and for other issues', async () => {
  const jira = await seeded();
  const gateKey = (await jira.loadMission('SCRUM')).gateReviewIssue;
  assert.equal((await svc.gateGuard(jira, gateKey)).allowed, true, 'cleared');
  await registerAndAssess(jira, ICD4);
  const blocked = await svc.gateGuard(jira, gateKey);
  assert.equal(blocked.allowed, false);
  assert.match(blocked.message, /Gate Guard: the gate is BLOCKED \(2\/6 evidence items valid for ICD-POWER-004\)/);
  assert.equal((await svc.gateGuard(jira, 'SCRUM-2')).allowed, true, 'ordinary issue');
  assert.equal((await svc.gateGuard(createFakeJira(), 'SCRUM-1')).allowed, true, 'no mission');
});

test('daily brief: posts once per day (idempotent), records state, counts only', async () => {
  const jira = await seeded();
  jira.projects = [{ key: 'SCRUM', name: 'PEGASUS' }];
  await registerAndAssess(jira, ICD4);
  const weather = { status: 'OK', flareClass: 'B4.7', observedAt: 't', source: 'NOAA SWPC' };
  const day1 = new Date('2026-12-14T08:00:00Z');
  const r1 = await svc.runDailyBrief(jira, { weather, now: day1 });
  assert.deepEqual(r1, { missions: 1, posted: 1, skipped: 0 });
  const gateKey = (await jira.loadMission('SCRUM')).gateReviewIssue;
  const briefs = () => jira.state.comments.filter((c) => c.issueKey === gateKey && c.lines[0].startsWith('MissionPulse daily brief'));
  assert.equal(briefs().length, 1);
  assert.match(briefs()[0].lines.join('\n'), /New blockers since the last brief: EV-001, EV-002, EV-004, EV-006/);
  const r2 = await svc.runDailyBrief(jira, { weather, now: new Date('2026-12-14T20:00:00Z') });
  assert.deepEqual(r2, { missions: 1, posted: 0, skipped: 1 });
  assert.equal(briefs().length, 1, 'same day: no second comment');
  const r3 = await svc.runDailyBrief(jira, { weather, now: new Date('2026-12-15T08:00:00Z') });
  assert.equal(r3.posted, 1);
  assert.match(briefs()[1].lines.join('\n'), /No new blockers since the last brief/);
});

test('publishPack: creates then updates ONE page; refuses without a space', async () => {
  const jira = await seeded();
  const pages = [];
  const confluence = {
    async findPage(spaceId, title) { const p = pages.find((x) => x.title === title && x.spaceId === spaceId); return p ? { id: p.id, version: p.version } : null; },
    async createPage(spaceId, title, html) { pages.push({ id: String(pages.length + 1), spaceId, title, html, version: 1 }); return { id: String(pages.length), url: '/x' }; },
    async updatePage(page, title, html) { const p = pages.find((x) => x.id === page.id); p.html = html; p.version += 1; return { id: p.id, url: '/x' }; }
  };
  const weather = { status: 'OK', flareClass: 'B4.7', observedAt: 't', source: 'NOAA SWPC' };
  await assert.rejects(() => svc.publishPack(jira, confluence, { missionKey: 'SCRUM', spaceId: '', weather, actor: 'u' }), /Choose a Confluence space/);
  const a = await svc.publishPack(jira, confluence, { missionKey: 'SCRUM', spaceId: '77', weather, actor: 'u' });
  assert.equal(a.status, 'CREATED');
  const b = await svc.publishPack(jira, confluence, { missionKey: 'SCRUM', spaceId: '77', weather, actor: 'u' });
  assert.equal(b.status, 'UPDATED');
  assert.equal(pages.length, 1);
  assert.equal(pages[0].version, 2);
  assert.match(pages[0].html, /EV-001/);
  assert.ok((await jira.loadAudit('SCRUM')).some((e) => e.action === 'GATE_REVIEW_PACK_PUBLISHED'));
});
