/**
 * Entry points for Rovo agent actions and rovo:mcp tools.
 *
 * WHY THIS FILE EXISTS (real crash seen in `forge logs`): `new Resolver().getDefinitions()` only understands calls made
 * by the UI bridge, whose event looks like { call: { functionKey, payload }, context }. Rovo and MCP do NOT go through
 * the bridge: Forge calls the action's function directly with the action inputs, so `event.call` is undefined and the
 * resolver threw "Cannot read properties of undefined (reading 'functionKey')" before any of our code ran.
 *
 * So every action has its own function (see manifest.yml) bound to its action name here, and this file reads the
 * invocation defensively. Pure: no Forge imports, unit-tested with the payload shapes below.
 */

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** Rovo may send "" or null for an input the user did not give: treat as absent. */
const clean = (v) => (v === undefined || v === null || v === false || (typeof v === 'string' && v.trim() === '') ? undefined : v);

/**
 * Turn whatever Forge passes to a Rovo action into the { payload, context } the resolver callbacks expect.
 * Inputs are accepted top-level (the documented shape), or under `inputs`, `input` or `payload` (defensive).
 * projectKey comes from the inputs, else from the Jira context the agent was opened in. Never throws.
 * `event` = first argument, `runtime` = second argument (has `principal.accountId`).
 */
export function normalizeRovoInvocation(event, runtime) {
  const ev = isObj(event) ? event : {};
  const ctx = isObj(ev.context) ? ev.context : {};
  const rt = isObj(runtime) ? runtime : {};
  const { context: _c, call: _call, inputs, input, payload: nestedPayload, ...top } = ev;
  const merged = { ...(isObj(nestedPayload) ? nestedPayload : {}), ...(isObj(input) ? input : {}), ...(isObj(inputs) ? inputs : {}), ...top };
  const payload = {};
  for (const [k, v] of Object.entries(merged)) { const c = clean(v); if (c !== undefined) payload[k] = c; }
  const fromContext = clean(ctx.projectKey) || clean(isObj(ctx.jira) && ctx.jira.projectKey) || clean(isObj(ctx.jira) && isObj(ctx.jira.project) && ctx.jira.project.key)
    || clean(isObj(ctx.extension) && isObj(ctx.extension.project) && ctx.extension.project.key) || clean(isObj(ctx.project) && ctx.project.key);
  if (payload.projectKey === undefined && payload.missionId === undefined && fromContext) payload.projectKey = String(fromContext);
  const principal = isObj(rt.principal) ? rt.principal : {};
  const accountId = clean(principal.accountId) || clean(ctx.accountId) || clean(isObj(ctx.principal) && ctx.principal.accountId);
  return { payload, context: { ...ctx, accountId } };
}

/** Key NAMES only (never values) of an invocation, for the log line: no project data, accounts or emails. */
export function shapeOf(event, runtime) {
  const keys = (o) => (isObj(o) ? Object.keys(o).sort().join(',') : typeof o);
  const ev = isObj(event) ? event : {};
  return `event[${keys(ev)}] context[${keys(ev.context)}] runtime[${keys(runtime)}]`;
}

/**
 * Build the Forge handler for one action. `getCallback(name)` returns the resolver callback ({ payload, context }) => result.
 * Any failure becomes a structured { status: 'ERROR' } answer: Rovo then shows our message, not "status 500".
 */
export function makeRovoHandler(name, getCallback, { log = console.log, now = () => new Date().toISOString() } = {}) {
  return async (event, runtime) => {
    try {
      log(`[rovo] ${name} ${shapeOf(event, runtime)}`);
      const { payload, context } = normalizeRovoInvocation(event, runtime);
      const result = await getCallback(name)({ payload, context });
      return result === undefined ? { status: 'ERROR', message: `${name} returned nothing.`, timestamp: now() } : JSON.parse(JSON.stringify(result));
    } catch (e) {
      log(`[rovo] ${name} failed: ${e && e.message}`);
      return { status: 'ERROR', message: `MissionPulse could not run ${name}: ${(e && e.message) || 'unknown error'}`, timestamp: now() };
    }
  };
}
