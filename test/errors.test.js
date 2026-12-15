import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAuthError, safe } from '../src/errors.js';
import { JiraError } from '../src/jira.js';

const authErr = () => Object.assign(new Error('Authentication Required'), { code: 'NEEDS_AUTHENTICATION_ERR' });

test('isAuthError recognises the Forge consent error by code or message, and nothing else', () => {
  assert.equal(isAuthError(authErr()), true);
  assert.equal(isAuthError(new Error('Authentication required')), true);
  assert.equal(isAuthError(Object.assign(new Error('x'), { code: 'NEEDS_AUTHENTICATION_ERR' })), true);
  assert.equal(isAuthError(new Error('Jira GET failed (500)')), false);
  assert.equal(isAuthError(null), false);
});

test('page calls: consent error is rethrown so Forge shows its "Allow access" prompt', async () => {
  await assert.rejects(() => safe(async () => { throw authErr(); }, { rethrowAuth: true }), /Authentication Required/);
});

test('Rovo/MCP calls: consent error becomes a clear CONSENT_REQUIRED result', async () => {
  const r = await safe(async () => { throw authErr(); }, { now: () => 't' });
  assert.equal(r.status, 'CONSENT_REQUIRED');
  assert.match(r.message, /Allow access/);
});

test('other errors are reported, not rethrown, even on page calls', async () => {
  const r = await safe(async () => { throw new JiraError('boom', 500); }, { rethrowAuth: true, now: () => 't' });
  assert.deepEqual(r, { status: 'ERROR', message: 'boom', httpStatus: 500, timestamp: 't' });
});

test('success passes through untouched', async () => {
  assert.deepEqual(await safe(async () => ({ ok: 1 })), { ok: 1 });
});
