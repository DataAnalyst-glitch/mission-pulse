import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createJira } from '../src/jira.js';

const res = (status, body) => ({ status, ok: status < 300, text: async () => (body === undefined ? '' : JSON.stringify(body)) });
const quiet = { log: () => {} };

test('a hanging Jira call becomes a readable timeout error instead of hanging the function', async () => {
  const jira = createJira(() => new Promise(() => {}), { ...quiet, timeoutMs: 20 });
  await assert.rejects(() => jira.loadMission('SCRUM'), /did not answer GET .* within/);
});

test('bulk create sends one request and returns keys in order', async () => {
  const seen = [];
  const jira = createJira(async (path, opts) => { seen.push([path, JSON.parse(opts.body)]); return res(201, { issues: [{ key: 'S-1' }, { key: 'S-2' }], errors: [] }); }, quiet);
  const keys = await jira.createIssues({ key: 'S', issueTypeId: '1', items: [{ summary: 'a', lines: ['x'], labels: ['l'] }, { summary: 'b', lines: ['y'], labels: [] }] });
  assert.deepEqual(keys, ['S-1', 'S-2']);
  assert.equal(seen.length, 1);
  assert.equal(seen[0][0], '/rest/api/3/issue/bulk');
  assert.equal(seen[0][1].issueUpdates.length, 2);
});

test('bulk create surfaces Jira per-issue errors verbatim', async () => {
  const jira = createJira(async () => res(201, { issues: [], errors: [{ elementErrors: { errors: { summary: 'Summary is required' } } }] }), quiet);
  await assert.rejects(() => jira.createIssues({ key: 'S', issueTypeId: '1', items: [{ summary: '', lines: [], labels: [] }] }), /Summary is required/);
});

test('HTTP errors include status and a body excerpt; 403 explains permissions', async () => {
  const j500 = createJira(async () => ({ status: 500, ok: false, text: async () => 'kaboom' }), quiet);
  await assert.rejects(() => j500.pickIssueType('S'), /500\) kaboom/);
  const j403 = createJira(async () => ({ status: 403, ok: false, text: async () => '' }), quiet);
  await assert.rejects(() => j403.pickIssueType('S'), /denied access \(403\)/);
});

test('pickIssueType prefers Task, falls back to first non-subtask type', async () => {
  const mk = (types) => createJira(async () => res(200, { issueTypes: types }), quiet);
  assert.equal(await mk([{ id: '1', name: 'Story' }, { id: '2', name: 'Task' }]).pickIssueType('S'), '2');
  assert.equal(await mk([{ id: '9', name: 'Sub', subtask: true }, { id: '3', name: 'Story' }]).pickIssueType('S'), '3');
  await assert.rejects(() => mk([]).pickIssueType('S'), /no usable issue type/);
});

test('hasPermission: true / false from Jira, and null (unknown) when Jira cannot say, never a false refusal', async () => {
  const answer = (v) => createJira(async () => res(200, { permissions: { ADMINISTER_PROJECTS: { havePermission: v } } }), quiet);
  assert.equal(await answer(true).hasPermission('S', 'ADMINISTER_PROJECTS'), true);
  assert.equal(await answer(false).hasPermission('S', 'ADMINISTER_PROJECTS'), false);
  assert.equal(await createJira(async () => res(401, {}), quiet).hasPermission('S', 'ADMINISTER_PROJECTS'), null);
  assert.equal(await createJira(async () => res(200, { permissions: {} }), quiet).hasPermission('S', 'ADMINISTER_PROJECTS'), null);
});
