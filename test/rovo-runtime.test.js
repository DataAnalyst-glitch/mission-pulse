/**
 * Rovo / MCP runtime shape. Real crash (forge logs, dev, v7.4.0): "Cannot read properties of undefined (reading 'functionKey')"
 * because the Resolver dispatcher expects { call: { functionKey } } and Rovo sends the action inputs directly.
 * These tests use that real shape: top-level inputs + a `context` object, and a second `runtime` argument with the principal.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFakeJira } from './fake-jira.js';
import * as svc from '../src/service.js';
import { safe } from '../src/errors.js';
import { normalizeRovoInvocation, makeRovoHandler, shapeOf } from '../src/rovo.js';

const quiet = { log: () => {} };
const runtime = { principal: { accountId: 'acct-rovo-user' }, installContext: 'ari:x' };
// What Rovo sent for get-gate-status: input at the top level, plus a context object (names only; values are fake).
const rovoEvent = (inputs = {}, ctx = {}) => ({ ...inputs, context: { cloudId: 'cloud-1', moduleKey: 'get-gate-status', ...ctx } });

test('normalize: top-level inputs and the real context shape', () => {
  const { payload, context } = normalizeRovoInvocation(rovoEvent({ projectKey: 'PEGRV' }), runtime);
  assert.deepEqual(payload, { projectKey: 'PEGRV' });
  assert.equal(context.accountId, 'acct-rovo-user');
  assert.equal(context.cloudId, 'cloud-1');
});

test('normalize: project from the Jira context when the agent gave none; empty strings are absent', () => {
  assert.equal(normalizeRovoInvocation(rovoEvent({ projectKey: '' }, { jira: { projectKey: 'PEGRV' } }), runtime).payload.projectKey, 'PEGRV');
  assert.equal(normalizeRovoInvocation(rovoEvent({}, { extension: { project: { key: 'ABC' } } }), runtime).payload.projectKey, 'ABC');
  assert.equal(normalizeRovoInvocation(rovoEvent({ projectKey: 'GIVEN' }, { jira: { projectKey: 'CTX' } }), runtime).payload.projectKey, 'GIVEN', 'an explicit input wins');
  assert.equal(normalizeRovoInvocation(rovoEvent({}), runtime).payload.projectKey, undefined);
});

test('normalize: inputs nested under inputs / input / payload are accepted too', () => {
  for (const key of ['inputs', 'input', 'payload']) {
    assert.equal(normalizeRovoInvocation({ [key]: { projectKey: 'NEST', revisionId: 'R1' }, context: {} }, runtime).payload.revisionId, 'R1');
  }
});

test('normalize never throws on missing, null or odd arguments', () => {
  for (const [e, r] of [[undefined, undefined], [null, null], ['text', 5], [[], []], [{}, {}], [{ context: null }, { principal: null }], [{ context: 'x' }, undefined]]) {
    const out = normalizeRovoInvocation(e, r);
    assert.deepEqual(out.payload, {});
    assert.equal(out.context.accountId, undefined);
  }
});

test('shapeOf logs key NAMES only, never values', () => {
  const line = shapeOf({ projectKey: 'SECRET-PROJECT', context: { cloudId: 'abc' } }, runtime);
  assert.equal(line, 'event[context,projectKey] context[cloudId] runtime[installContext,principal]');
  assert.ok(!line.includes('SECRET') && !line.includes('acct-rovo-user') && !line.includes('abc'));
});

test('handler: a failing or empty callback becomes a structured ERROR, never a throw', async () => {
  const boom = makeRovoHandler('x', () => async () => { throw new Error('kaput'); }, quiet);
  const r = await boom(rovoEvent(), runtime);
  assert.equal(r.status, 'ERROR');
  assert.match(r.message, /could not run x: kaput/);
  const none = await makeRovoHandler('x', () => async () => undefined, quiet)(undefined, undefined);
  assert.equal(none.status, 'ERROR');
  const missing = await makeRovoHandler('nope', () => { throw new Error("Resolver has no definition for 'nope'."); }, quiet)({}, {});
  assert.equal(missing.status, 'ERROR');
});

// ---- every action, with the real shape, end to end through the service on the fake Jira
const ACTION_CALLS = {
  'get-gate-status': (jira, p, ctx) => svc.getGateStatus(jira, p.projectKey),
  'get-missing-evidence': (jira, p, ctx) => svc.getMissingEvidence(jira, p.projectKey, undefined, ctx.accountId),
  'compare-interface-revisions': (jira, p) => svc.compareRevisions(jira, p.projectKey, p.fromRevision, p.toRevision),
  'get-revision-impact': (jira, p) => svc.getRevisionImpact(jira, p.projectKey, p.revisionId, p.proposedChanges),
  'get-mission-risk-summary': (jira, p) => svc.getRiskSummary(jira, p.projectKey),
  'get-open-rids': (jira, p) => svc.getOpenRids(jira, p.projectKey),
  'get-impact-dispositions': (jira, p) => svc.getImpactDispositions(jira, p.projectKey, p.revisionId),
  'get-traceability-gaps': (jira, p) => svc.getTraceabilityGaps(jira, p.projectKey),
  'get-mission-audit-trail': (jira, p) => svc.getAuditTrail(jira, p.projectKey, p.limit),
  'get-team-impact': (jira, p) => svc.getTeamImpact(jira, p.projectKey),
  'get-space-weather': async () => ({ status: 'OK' }),
  'create-reverification-tasks': (jira, p, ctx) => svc.createReverificationTasks(jira, { missionKey: p.projectKey, revisionId: p.revisionId, confirmationToken: p.confirmationToken, actor: ctx.accountId })
};
const INPUTS = {
  'compare-interface-revisions': { fromRevision: 'ICD-POWER-003', toRevision: 'ICD-POWER-003' },
  'get-revision-impact': { revisionId: 'ICD-POWER-003' },
  'get-mission-audit-trail': { limit: '5' }
};

test('every Rovo action answers with the real payload shape (project from input) and never crashes', async () => {
  const jira = createFakeJira();
  await svc.seedSample(jira, { missionKey: 'SCRUM', actor: 'u1' });
  for (const [name, call] of Object.entries(ACTION_CALLS)) {
    const h = makeRovoHandler(name, () => ({ payload, context }) => safe(() => call(jira, payload, context)), quiet);
    const r = await h(rovoEvent({ projectKey: 'SCRUM', ...(INPUTS[name] || {}) }, { moduleKey: name }), runtime);
    assert.ok(r && typeof r === 'object', `${name} answered an object`);
    assert.notEqual(r.status, undefined === r.status ? 'x' : 'CRASH');
    if (name !== 'get-space-weather') assert.equal(r.missionId, 'SCRUM', `${name} used the project key`);
  }
});

test('every Rovo action works with NO projectKey input when the Jira context carries it, and with nothing at all', async () => {
  const jira = createFakeJira();
  await svc.seedSample(jira, { missionKey: 'SCRUM', actor: 'u1' });
  for (const [name, call] of Object.entries(ACTION_CALLS)) {
    const h = makeRovoHandler(name, () => ({ payload, context }) => safe(() => call(jira, payload, context)), quiet);
    const viaCtx = await h(rovoEvent({ ...(INPUTS[name] || {}) }, { jira: { projectKey: 'SCRUM' } }), runtime);
    assert.ok(viaCtx && viaCtx.status !== 'CRASH');
    if (name !== 'get-space-weather') assert.equal(viaCtx.missionId, 'SCRUM', `${name} used the context project`);
    // with no project anywhere: the service looks for the single project with a mission (SCRUM) or says so; it must not throw
    const bare = await h(undefined, undefined);
    assert.ok(bare && typeof bare === 'object');
  }
});

test('the manifest and index.js agree: each action has its own function and exported handler (no action uses the UI resolver)', () => {
  const manifest = readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const index = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  const actionSection = manifest.slice(manifest.indexOf('  action:\n'), manifest.indexOf('  rovo:skill:'));
  const actions = [...actionSection.matchAll(/- key: ([a-z-]+)\n\s+name:.*\n\s+function: ([a-z-]+)/g)];
  assert.equal(actions.length, 20); // 12 original + 5 analyse/draft + 3 confirm-first write tools (v7.6)
  for (const [, key, fn] of actions) {
    assert.match(fn, /^rv-/); assert.ok(fn.length <= 23, `${fn}: Forge limits function keys to 23 characters`);
    const handler = manifest.match(new RegExp(`- key: ${fn}\\n\\s+handler: index\\.(\\w+)`));
    assert.ok(handler, `${fn} is defined in the function list`);
    assert.match(index, new RegExp(`export const ${handler[1]} = makeRovoHandler\\('${key}'`), `${handler[1]} is exported for ${key}`);
    assert.match(index, new RegExp(`resolver\\.define\\('${key}'`), `${key} has a resolver callback`);
  }
});
