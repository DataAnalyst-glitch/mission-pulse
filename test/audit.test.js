/**
 * v7.4: the audit log is written AS THE APP, so a reviewer without "Administer projects" still leaves an entry,
 * and a failed audit write is never silent.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createJira } from '../src/jira.js';
import { createFakeJira } from './fake-jira.js';
import * as svc from '../src/service.js';
import { submitAndAccept } from './helpers.js';

const res = (status, body) => ({ status, ok: status < 300, text: async () => (body === undefined ? '' : JSON.stringify(body)) });
const quiet = { log: () => {} };

/** A fake Jira "site": project-property writes are refused for the USER request, allowed for the APP request. */
function twoIdentities({ appAllowed = true } = {}) {
  const store = {};
  const calls = { user: [], app: [] };
  const make = (who, allowed) => async (path, opts) => {
    calls[who].push(`${opts.method} ${path}`);
    if (!/\/properties\//.test(path)) return res(200, {});
    if (opts.method === 'PUT') { if (!allowed) return res(403); store[path] = JSON.parse(opts.body); return res(204); }
    return store[path] === undefined ? res(404) : res(200, { value: store[path] });
  };
  return { store, calls, user: make('user', false), app: make('app', appAllowed) };
}
const entry = { at: 't', action: 'EVIDENCE_ACCEPTED', actor: 'reviewer-acct', object: 'EV-004', details: 'x' };

test('audit: a non-admin user (403 on project properties) still gets the entry, written by the app, actor kept', async () => {
  const s = twoIdentities();
  const jira = createJira(s.user, { ...quiet, auditRequest: s.app });
  await jira.appendAudit('SCRUM', [entry]);
  assert.equal(jira.auditWarning, undefined);
  assert.deepEqual(s.calls.user, [], 'the audit never goes through the user');
  const stored = Object.values(s.store)[0].entries;
  assert.equal(stored.length, 1);
  assert.equal(stored[0].actor, 'reviewer-acct');
  assert.deepEqual((await jira.loadAudit('SCRUM')).map((e) => e.action), ['EVIDENCE_ACCEPTED'], 'and they can read it back');
});

test('audit: a failed write is never silent: it logs and sets auditWarning, and does not throw', async () => {
  const s = twoIdentities({ appAllowed: false });
  const lines = [];
  const jira = createJira(s.user, { log: (l) => lines.push(l), auditRequest: s.app });
  await jira.appendAudit('SCRUM', [entry]);
  assert.match(jira.auditWarning, /audit entry could not be written \(Jira 403\)/);
  assert.ok(lines.some((l) => /\[audit\] WRITE FAILED.*EVIDENCE_ACCEPTED/.test(l)));
  assert.ok(!lines.join('\n').includes('reviewer-acct'), 'no account ids in the log');
});

test('audit: without auditRequest (tests, seed script) the same request is used', async () => {
  const s = twoIdentities();
  const jira = createJira(s.app, quiet);
  await jira.appendAudit('SCRUM', [entry]);
  assert.equal(Object.values(s.store)[0].entries.length, 1);
});

test('non-admin accept: the evidence is accepted AND an EVIDENCE_ACCEPTED entry names the reviewer', async () => {
  const jira = createFakeJira();
  await svc.seedSample(jira, { missionKey: 'SCRUM', actor: 'admin1' });
  await svc.proposeRevision(jira, { missionKey: 'SCRUM', revisionId: 'ICD-POWER-004', summary: 's', changesText: 'power.budget_w: 85 -> 92', actor: 'admin1' });
  await svc.recordDisposition(jira, { missionKey: 'SCRUM', evidenceId: 'EV-004', revisionId: 'ICD-POWER-004', decision: 'REVERIFY_REQUIRED', actor: 'eng1' });
  await svc.activateRevision(jira, { missionKey: 'SCRUM', revisionId: 'ICD-POWER-004', actor: 'admin1' });
  jira.denyProjectWrites = true; // from here on the user has no "Administer projects"
  await submitAndAccept(jira, 'SCRUM', 'EV-004', { submitter: 'eng2', acceptor: 'reviewer1' });
  const audit = await jira.loadAudit('SCRUM');
  const accepted = audit.find((a) => a.action === 'EVIDENCE_ACCEPTED');
  assert.ok(accepted, 'EVIDENCE_ACCEPTED is in the audit trail');
  assert.equal(accepted.actor, 'reviewer1');
  assert.equal(accepted.object, 'EV-004');
  assert.equal(audit.find((a) => a.action === 'EVIDENCE_SUBMITTED').actor, 'eng2');
});

test('every human action writes its audit entry for a non-admin user too (disposition, RID, details)', async () => {
  const jira = createFakeJira();
  await svc.seedSample(jira, { missionKey: 'SCRUM', actor: 'admin1' });
  await svc.proposeRevision(jira, { missionKey: 'SCRUM', revisionId: 'ICD-POWER-004', summary: 's', changesText: 'power.budget_w: 85 -> 92', actor: 'admin1' });
  jira.denyProjectWrites = true;
  await svc.recordDisposition(jira, { missionKey: 'SCRUM', evidenceId: 'EV-004', revisionId: 'ICD-POWER-004', decision: 'REVERIFY_REQUIRED', actor: 'eng1' });
  await svc.raiseRid(jira, { missionKey: 'SCRUM', input: { title: 'Thermal', severity: 'Major' }, actor: 'rev1' });
  const ev = (await svc.loadState(jira, 'SCRUM')).evidence.find((e) => e.evidenceId === 'EV-004');
  await svc.updateEvidenceDetails(jira, { missionKey: 'SCRUM', issueKey: ev.issueKey, input: { requirementId: 'REQ-PWR-099', method: 'Test', subsystem: 'Power', parameters: 'power.budget_w' }, actor: 'eng3' });
  const byAction = Object.fromEntries((await jira.loadAudit('SCRUM')).map((a) => [a.action, a.actor]));
  assert.equal(byAction.IMPACT_DISPOSITION, 'eng1');
  assert.equal(byAction.RID_RAISED, 'rev1');
  assert.equal(byAction.EVIDENCE_DETAILS_UPDATED, 'eng3');
});

test('seed message counts what was really written (task 2)', async () => {
  const jira = createFakeJira();
  await svc.seedSample(jira, { missionKey: 'SCRUM', actor: 'u1' });
  for (const i of jira.state.issues.values()) if (i.property) delete i.property.acceptance;
  const m = await jira.loadMission('SCRUM');
  await jira.setProjectProperty('SCRUM', 'missionpulse.mission', { ...m, schema: 2 });
  const r = await svc.seedSample(jira, { missionKey: 'SCRUM', actor: 'u1' });
  assert.equal(r.recordsWritten, 6);
  assert.equal(r.metadataUpdated, 0);
  assert.equal(r.backfilled.length, 6);
  assert.equal((await svc.seedSample(jira, { missionKey: 'SCRUM', actor: 'u1' })).recordsWritten, 0, 'second run writes nothing');
});
