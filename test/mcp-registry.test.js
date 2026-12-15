/**
 * The rovo:mcp module: every tool is a well-formed action within the documented limits, and the write tools return the
 * dry-run plan + token through the same handler path an MCP call uses (inputs at the top level, user in the runtime principal).
 * Limits come from the Forge manifest reference for rovo:mcp: name <= 30 chars, at most 50 tools, each action key < 64 chars.
 * This proves the registration and the handler path. It does NOT prove what an external MCP client sends (not tested yet).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFakeJira } from './fake-jira.js';
import * as svc from '../src/service.js';
import { makeRovoHandler } from '../src/rovo.js';

const manifest = readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const index = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const section = (from, to) => manifest.slice(manifest.indexOf(from), to ? manifest.indexOf(to) : undefined);
const listAfter = (block, header) => { const s = block.slice(block.indexOf(header) + header.length); return [...s.matchAll(/^\s+- ([a-z-]+)$/gm)].map((m) => m[1]); };

const mcp = section('  rovo:mcp:', '  # ---- Rovo agent');
const mcpTools = listAfter(mcp, 'tools:\n');
const actionBlock = section('  action:\n', '  rovo:skill:');
const actions = actionBlock.split(/\n    - key: /).slice(1).map((b) => {
  const key = b.split('\n')[0].trim();
  const inputs = [...b.matchAll(/^        (\w+):\n          title: (.+)\n          type: (\w+)\n          required: (true|false)\n          description: (.+)$/gm)].map((m) => ({ name: m[1], title: m[2], type: m[3], required: m[4] === 'true', description: m[5] }));
  return { key, name: (/\n      name: (.+)/.exec(b) || [])[1], verb: (/actionVerb: (\w+)/.exec(b) || [])[1], description: (/\n      description: (.+)/.exec(b) || [])[1], fn: (/function: (\S+)/.exec(b) || [])[1], inputs };
});
const WRITE = ['propose-revision-from-text', 'create-reverification-tasks', 'create-rid-for-gap', 'comment-on-evidence-issue'];

test('rovo:mcp: name and counts are inside the documented limits; every tool is a unique action key', () => {
  const name = /name: "(.+)"/.exec(mcp)[1];
  assert.ok(name.length <= 30, `MCP name is ${name.length} chars (max 30)`);
  assert.ok(mcpTools.length >= 1 && mcpTools.length <= 50);
  assert.equal(new Set(mcpTools).size, mcpTools.length, 'no duplicate tools');
  for (const t of mcpTools) { assert.ok(t.length < 64 && /^[a-zA-Z0-9_-]+$/.test(t), t); assert.ok(actions.some((a) => a.key === t), `${t} has an action`); }
  assert.deepEqual([...mcpTools].sort(), actions.map((a) => a.key).sort(), 'every action is exposed as a tool and vice versa');
});

test('rovo:mcp: the agent and the skill expose exactly the same tools as the MCP module', () => {
  const agent = listAfter(section('      actions:\n', '  # ---- Actions'), 'actions:\n');
  const skill = listAfter(section('      dependencies:\n', '\n  function:\n'), 'tools:\n');
  assert.deepEqual([...agent].sort(), [...mcpTools].sort());
  assert.deepEqual([...skill].sort(), [...mcpTools].sort());
});

test('every tool has a name, a description, a function and well-formed inputs; only the 4 write tools use CREATE, all others GET', () => {
  for (const a of actions) {
    assert.ok(a.name && a.description && a.fn, `${a.key}: name, description, function`);
    assert.ok(a.description.length >= 30, `${a.key}: description says what the tool does`);
    assert.equal(a.verb, WRITE.includes(a.key) ? 'CREATE' : 'GET', `${a.key} verb`);
    const declared = (/inputs:\n([\s\S]*)$/.exec(actionBlock.slice(actionBlock.indexOf(`- key: ${a.key}\n`)).split('\n    - key: ')[0]) || [, ''])[1].match(/^        \w+:$/gm) || [];
    assert.equal(a.inputs.length, declared.length, `${a.key}: every input has title, type, required and description`);
    for (const i of a.inputs) assert.ok(i.type === 'string' && i.title && i.description, `${a.key}.${i.name}`);
  }
});

test('write tools declare the confirmationToken input (optional) and their required inputs', () => {
  const by = (k) => actions.find((a) => a.key === k);
  for (const k of ['propose-revision-from-text', 'create-reverification-tasks', 'create-rid-for-gap', 'comment-on-evidence-issue']) {
    const token = by(k).inputs.find((i) => i.name === 'confirmationToken');
    assert.ok(token && !token.required, `${k}: optional confirmationToken`);
  }
  assert.deepEqual(by('propose-revision-from-text').inputs.filter((i) => i.required).map((i) => i.name), ['revisionId', 'changesText']);
  assert.deepEqual(by('create-rid-for-gap').inputs.filter((i) => i.required).map((i) => i.name), ['evidenceId']);
  assert.deepEqual(by('comment-on-evidence-issue').inputs.filter((i) => i.required).map((i) => i.name), ['evidenceId', 'comment']);
});

test('index.js: every tool has a resolver callback and an exported handler; write callbacks pass the token and the real actor', () => {
  for (const a of actions) {
    assert.match(index, new RegExp(`resolver\\.define\\('${a.key}'`), `${a.key} callback`);
    assert.match(index, new RegExp(`makeRovoHandler\\('${a.key}'`), `${a.key} handler`);
  }
  for (const k of ['propose-revision-from-text', 'create-rid-for-gap', 'comment-on-evidence-issue']) {
    const def = index.slice(index.indexOf(`resolver.define('${k}'`)).split('\n').slice(0, 4).join('\n');
    assert.match(def, /confirmationToken: token\(payload\)/, `${k} passes the token`);
    assert.match(def, /actor: actorOf\(context\)/, `${k} passes the actor`);
  }
});

// ---- the MCP path: same handler as Rovo, inputs at the top level, user in runtime.principal
const K = 'SCRUM';
const quiet = { log: () => {} };
/** A callback shaped like the resolver ones in index.js (same service calls, same payload mapping). */
const callback = (jira) => (name) => ({ payload, context }) => {
  const actor = context.accountId || 'unknown';
  const confirmationToken = payload.confirmationToken ? String(payload.confirmationToken) : undefined;
  if (name === 'propose-revision-from-text') return svc.proposeRevisionFromText(jira, { missionKey: payload.projectKey, revisionId: payload.revisionId, summary: payload.summary, changesText: payload.changesText, confirmationToken, actor });
  if (name === 'comment-on-evidence-issue') return svc.commentOnEvidenceIssue(jira, { missionKey: payload.projectKey, evidenceId: payload.evidenceId, comment: payload.comment, confirmationToken, actor });
  throw new Error(`no test callback for ${name}`);
};

test('over the MCP/Rovo handler path: a write tool returns the dry-run plan + token first, executes only with it, and never leaks the account id', async () => {
  const jira = createFakeJira();
  await svc.seedSample(jira, { missionKey: K, actor: 'u1' });
  const run = makeRovoHandler('propose-revision-from-text', callback(jira), quiet);
  const runtime = { principal: { accountId: 'acct-mcp-user' } };
  const inputs = { projectKey: K, revisionId: 'ICD-POWER-005', changesText: 'sensor.fov: 75 -> 80', summary: 'FOV' };
  const plan = await run({ ...inputs, context: { cloudId: 'x' } }, runtime);
  assert.equal(plan.status, 'CONFIRMATION_REQUIRED');
  assert.ok(plan.confirmationToken && plan.nothingWritten);
  assert.equal(jira.state.projectProps[`${K}/missionpulse.mission`].revisions.some((r) => r.id === 'ICD-POWER-005'), false);
  assert.ok(!JSON.stringify(plan).includes('acct-mcp-user'));
  const done = await run({ ...inputs, confirmationToken: plan.confirmationToken, context: {} }, runtime);
  assert.equal(done.status, 'DONE');
  const m = jira.state.projectProps[`${K}/missionpulse.mission`];
  assert.equal(m.revisions.find((r) => r.id === 'ICD-POWER-005').state, 'PROPOSED');
  assert.equal(jira.state.projectProps[`${K}/missionpulse.audit`].entries.find((e) => e.action === 'REVISION_PROPOSED').actor, 'acct-mcp-user');
});

test('over the MCP path with NO user in the runtime: writes are refused (REFUSED NO_ACTOR), nothing is written', async () => {
  const jira = createFakeJira();
  await svc.seedSample(jira, { missionKey: K, actor: 'u1' });
  const { safe } = await import('../src/errors.js');
  const cb = (name) => async (args) => safe(() => callback(jira)(name)(args));
  const res = await makeRovoHandler('comment-on-evidence-issue', cb, quiet)({ projectKey: K, evidenceId: 'EV-001', comment: 'hello' }, {});
  assert.deepEqual([res.status, res.code], ['REFUSED', 'NO_ACTOR']);
  assert.equal(jira.state.comments.length, 0);
});
