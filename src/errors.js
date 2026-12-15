/**
 * Error handling shared by all resolver functions (pure, so it can be unit-tested).
 *
 * Forge rule (docs: requestJira, "asUser"): when a user has not yet granted the app
 * permission, asUser() requests fail with an authentication error, and "if this error
 * isn't caught, the user is prompted to grant access to the app". So on the Jira page
 * we must NOT swallow that error: we rethrow it and Forge shows its "Allow access" prompt.
 * The docs name no error class or code, so we recognise it by code or message.
 */
import { JiraError } from './jira.js';
import { RuleError } from './core/gate.js';

export function isAuthError(e) {
  const text = `${(e && e.code) || ''} ${(e && e.name) || ''} ${(e && e.message) || ''}`;
  return /NEEDS_AUTHENTICATION|authentication required/i.test(text);
}

/**
 * Run fn and turn failures into a readable result object.
 * @param rethrowAuth true for Jira-page calls: let Forge show its consent prompt.
 *                    false for Rovo/MCP calls: there is no prompt, so say what to do.
 */
export async function safe(fn, { rethrowAuth = false, now = () => new Date().toISOString() } = {}) {
  try {
    return await fn();
  } catch (e) {
    if (isAuthError(e)) {
      if (rethrowAuth) throw e;
      return {
        status: 'CONSENT_REQUIRED',
        message: 'MissionPulse has not been given access to Jira on your behalf yet. Open the Mission Gate page in Jira once and choose "Allow access", then retry.',
        timestamp: now()
      };
    }
    // An expected business-rule refusal (role separation, missing rationale, ...). Not an error: the page shows a warning.
    if (e instanceof RuleError) {
      return { status: 'REFUSED', code: e.code, title: e.title, message: e.message, timestamp: now() };
    }
    return {
      status: 'ERROR', message: e.message,
      httpStatus: e instanceof JiraError ? e.status : undefined,
      timestamp: now()
    };
  }
}
