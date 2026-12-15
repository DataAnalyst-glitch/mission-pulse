/**
 * Forge backend entry point.
 *
 * One Resolver serves two kinds of callers:
 *   1. Rovo / MCP actions (names match the `action` keys in manifest.yml)
 *   2. The "Mission Gate" Jira project page (names start with "ui-")
 *
 * All Jira calls use api.asUser(): Jira itself enforces the caller's permissions.
 * The only external call is NOAA space weather (see manifest egress).
 */
import * as ResolverModule from '@forge/resolver';
import api, { fetch, assumeTrustedRoute } from '@forge/api';
import { createJira } from './jira.js';
import { safe, isAuthError } from './errors.js';
import { getSpaceWeather, getSpaceWeatherWithReadings, radiationAdvisory } from './core/space-weather.js';
import { createConfluence } from './confluence.js';
import { normalizeMissionKey, explainGate, nextActions, daysUntil, lifecycleItems, recordedImpact, impactBoard, traceabilityGaps, revisionState, planReverifyTasks, METHODS, RID_SEVERITIES } from './core/gate.js';
import { TEMPLATES } from './core/templates.js';
import { SAMPLE_NEXT_REVISION, SAMPLE_SCHEMA } from './sample-mission.js';
import * as svc from './service.js';
import { makeRovoHandler } from './rovo.js';

// @forge/resolver is a CommonJS package. Depending on the bundler, its default export arrives either as
// the class itself or wrapped one level deeper ({ default: Resolver }). Accept both so the backend can
// never crash at load time (that crash showed up as an endless spinner on the page).
const Resolver = ResolverModule.default?.default ?? ResolverModule.default;
const resolver = new Resolver();

/** Jira client that runs as the user who triggered the call. */
const jiraAsUser = () => createJira(
  (path, opts) => api.asUser().requestJira(assumeTrustedRoute(path), opts),
  // The audit log is written AS THE APP so it never depends on the user's admin rights. The user's own permission was
  // already checked by the action itself (an issue property, comment or project property write made as the user).
  { auditRequest: (path, opts) => api.asApp().requestJira(assumeTrustedRoute(path), opts) }
);

/**
 * Like safe(), but hands the function a user-scoped Jira client and, if the audit entry could not be written,
 * adds `auditWarning` to the answer so the page can say so (never a silent audit failure).
 */
const run = (fn, opts) => safe(async () => {
  const jira = jiraAsUser();
  const out = await fn(jira);
  return jira.auditWarning && out && typeof out === 'object' ? { ...out, auditWarning: jira.auditWarning } : out;
}, opts);

/** Confluence client that runs as the calling user (only used by Publish Gate Review Pack). */
const confluenceAsUser = () => createConfluence((path, opts) => api.asUser().requestConfluence(assumeTrustedRoute(path), opts));

/** Fetch NOAA once per invocation and share the readings between weather card and advisories. */
const weatherEnv = () => {
  let cached;
  const load = () => (cached = cached || getSpaceWeatherWithReadings(fetch));
  return { load, getReadings: async () => (await load()).readings };
};

/** Rovo passes inputs as strings. No project given -> the service finds the one project that has a mission. */
const mission = (p) => (p && (p.projectKey || p.missionId)) || undefined;
const actorOf = (context) => (context && context.accountId) || 'unknown';

// ---------------------------------------------------------------- Rovo / MCP tools
resolver.define('get-gate-status', ({ payload }) => run((jira) => svc.getGateStatus(jira, mission(payload), weatherEnv())));
resolver.define('get-missing-evidence', ({ payload, context }) => run((jira) => svc.getMissingEvidence(jira, mission(payload), weatherEnv(), actorOf(context))));
resolver.define('get-open-rids', ({ payload }) => run((jira) => svc.getOpenRids(jira, mission(payload))));
resolver.define('get-impact-dispositions', ({ payload }) => run((jira) => svc.getImpactDispositions(jira, mission(payload), payload.revisionId)));
resolver.define('get-traceability-gaps', ({ payload }) => run((jira) => svc.getTraceabilityGaps(jira, mission(payload))));
resolver.define('get-mission-risk-summary', ({ payload }) => run((jira) => svc.getRiskSummary(jira, mission(payload))));
resolver.define('get-team-impact', ({ payload }) => run((jira) => svc.getTeamImpact(jira, mission(payload))));
resolver.define('get-revision-impact', ({ payload }) => run((jira) => svc.getRevisionImpact(jira, mission(payload), payload.revisionId, payload.proposedChanges)));
resolver.define('compare-interface-revisions', ({ payload }) => run((jira) => svc.compareRevisions(jira, mission(payload), payload.fromRevision, payload.toRevision)));
resolver.define('get-mission-audit-trail', ({ payload }) => run((jira) => svc.getAuditTrail(jira, mission(payload), payload.limit)));
resolver.define('get-space-weather', () => getSpaceWeather(fetch));
// ---- analyse and draft tools (read only; nothing is recorded or sent)
resolver.define('what-if-activation', ({ payload }) => run((jira) => svc.whatIfActivation(jira, mission(payload), payload.revisionId)));
resolver.define('get-board-questions', ({ payload }) => run((jira) => svc.getBoardQuestions(jira, mission(payload))));
resolver.define('draft-rid-reminders', ({ payload }) => run((jira) => svc.getRidReminderDrafts(jira, mission(payload))));
resolver.define('suggest-impact-rationale', ({ payload }) => run((jira) => svc.getRationaleSuggestions(jira, mission(payload), payload.revisionId)));
resolver.define('draft-board-minutes', ({ payload }) => run((jira) => svc.getBoardMinutesDraft(jira, mission(payload), weatherEnv())));
// ---- confirm-first write tools: no confirmationToken = dry run (nothing written); the token comes from that dry run
const token = (p) => (p.confirmationToken ? String(p.confirmationToken) : undefined);
resolver.define('propose-revision-from-text', ({ payload, context }) => run((jira) => svc.proposeRevisionFromText(jira, {
  missionKey: mission(payload), revisionId: payload.revisionId, summary: payload.summary, changesText: payload.changesText, confirmationToken: token(payload), actor: actorOf(context)
})));
resolver.define('create-rid-for-gap', ({ payload, context }) => run((jira) => svc.createRidForGap(jira, {
  missionKey: mission(payload), evidenceId: payload.evidenceId, gap: payload.gap, severity: payload.severity, dueDate: payload.dueDate, confirmationToken: token(payload), actor: actorOf(context)
})));
resolver.define('comment-on-evidence-issue', ({ payload, context }) => run((jira) => svc.commentOnEvidenceIssue(jira, {
  missionKey: mission(payload), evidenceId: payload.evidenceId, comment: payload.comment, confirmationToken: token(payload), actor: actorOf(context)
})));

resolver.define('create-reverification-tasks', ({ payload, context }) => run((jira) => svc.createReverificationTasks(jira, {
  missionKey: mission(payload), revisionId: payload.revisionId,
  // Step 1 (no token) = dry run; step 2 = the token returned by step 1. A bare confirm=true is ignored.
  confirmationToken: payload.confirmationToken ? String(payload.confirmationToken) : undefined, actor: actorOf(context)
})));

// ---------------------------------------------------------------- Mission Gate page
/** safe() option for page calls: let Forge show its "Allow access" prompt. */
const UI = { rethrowAuth: true };

/** The project the page is open in (never trust a client-supplied project key). */
const projectOf = (context) => normalizeMissionKey(context.extension.project.key);

resolver.define('ui-load', ({ context }) => safe(async () => {
  const jira = jiraAsUser();
  const key = projectOf(context);
  const env = weatherEnv();
  // Weather is independent of Jira; fetch both at once.
  const [state, { weather, readings }] = await Promise.all([svc.loadState(jira, key, true), env.load()]);
  if (state.notConfigured) {
    // Before consent, reading a project property can look like "not found". Probe with a call that
    // fails loudly (401) when the user has not allowed access, so Forge can show its consent prompt
    // instead of a misleading first-run screen. Any other probe failure is ignored here.
    try { await jira.searchEvidenceIssues(key); } catch (e) { if (isAuthError(e)) throw e; }
    return { status: 'NOT_CONFIGURED', missionId: key, weather, templates: TEMPLATES, methods: METHODS };
  }
  const m = state.mission;
  const auditAll = await jira.loadAudit(key);
  const audit = auditAll.slice(-40).reverse();
  // How many re-verification tasks the button would create: ONLY items an engineer marked REVERIFY_REQUIRED.
  const tasks = planReverifyTasks({ evidence: state.evidence, revisions: m.revisions, revisionId: m.baseline });
  // Impact assessment board: every PROPOSED revision, plus any in-force revision with items nobody assessed.
  // Same function the Rovo/MCP tools use (D-031), so the page and the agent can never disagree about what awaits assessment.
  const assessments = impactBoard(state.evidence, m)
    .filter((a) => a.rows.length > 0 && (a.state === 'PROPOSED' || a.rows.some((x) => !x.disposition)))
    .map(({ revisionId, state: st, summary, proposedBy, rows }) => ({ revisionId, state: st, summary, proposedBy, rows }));
  // What the newest revision affected WHEN IT WAS REGISTERED (not a recompute from today's statuses).
  const latest = m.revisions[m.revisions.length - 1];
  const g = state.gate;
  const latestImpact = recordedImpact(latest, auditAll, g.items);
  const advisoryOf = (i) => radiationAdvisory(i, readings);
  const pack = svc.buildPack(state, weather);
  return {
    status: 'OK', missionId: key, missionName: m.name, sample: !!m.sample, vehicle: m.vehicle || null,
    reviewDate: m.reviewDate || null, daysToReview: daysUntil(m.reviewDate), gateReviewIssue: m.gateReviewIssue || null,
    lifecycle: lifecycleItems(m.lifecycle), sampleNeedsUpdate: !!m.sample && (m.schema || 1) < SAMPLE_SCHEMA,
    baseline: m.baseline, revisions: m.revisions.map((r) => ({ ...r, state: revisionState(m, r) })),
    proposedRevisions: m.revisions.filter((r) => revisionState(m, r) === 'PROPOSED').map((r) => r.id),
    assessments, gaps: traceabilityGaps(g.items, m),
    gate: { status: g.gate, completeness: g.completeness, total: g.total, accepted: g.accepted, counts: g.counts, closedButUnverified: g.closedButUnverified },
    blockedBecause: explainGate(g), nextActions: nextActions(g.openItems),
    evidence: g.items.map((i) => ({ ...svc.row(i), advisory: advisoryOf(i) })),
    subsystems: [...new Set(g.items.map((i) => i.subsystem).filter(Boolean))].sort(),
    methods: METHODS,
    latestImpact,
    currentGate: m.lifecycle ? m.lifecycle.current : null, phases: m.lifecycle ? m.lifecycle.phases : [],
    rids: state.rids.map((r) => svc.ridRow(r)), ridSeverities: RID_SEVERITIES, rawMission: { name: m.name, vehicle: m.vehicle || '', reviewDate: m.reviewDate || '' },
    pendingTasks: tasks.tasks.length, existingTasks: tasks.skipped.length,
    packTitle: pack.title, packSummary: pack.summary,
    weather, audit, sampleRevision: m.sample ? SAMPLE_NEXT_REVISION : null,
    loadedAt: new Date().toISOString()
  };
}, UI));

// ---- Issue panel: "MissionPulse evidence" on an evidence issue
resolver.define('panel-load', ({ context }) => safe(async () => {
  const jira = jiraAsUser();
  const key = projectOf(context);
  const issueKey = context.extension.issue.key;
  const env = weatherEnv();
  const [state, { weather, readings }] = await Promise.all([svc.loadState(jira, key, true), env.load()]);
  if (state.notConfigured) return { status: 'NOT_CONFIGURED', missionId: key };
  const item = state.gate.items.find((i) => i.issueKey === issueKey);
  if (!item) return { status: 'NOT_EVIDENCE', missionId: key };
  return {
    status: 'OK', missionId: key, baseline: state.mission.baseline, gate: state.gate.gate,
    item: { ...svc.row(item), advisory: radiationAdvisory(item, readings), recordedStatus: item.status },
    methods: METHODS,
    gaps: traceabilityGaps([item], state.mission),
    weather: { flareClass: weather.flareClass, observedAt: weather.observedAt, status: weather.status }
  };
}, UI));

// ---- Onboarding, mission editing, details editing, RIDs (all run as the user)
resolver.define('ui-setup-preview', ({ payload, context }) => run((jira) => svc.previewAdoption(jira, { missionKey: projectOf(context), label: payload.label, jql: payload.jql }), UI));
resolver.define('ui-setup-create', ({ payload, context }) => run((jira) => svc.setupMission(jira, { missionKey: projectOf(context), input: payload, actor: actorOf(context) }), UI));
resolver.define('ui-edit-mission', ({ payload, context }) => run((jira) => svc.updateMission(jira, { missionKey: projectOf(context), input: payload, actor: actorOf(context) }), UI));
resolver.define('ui-update-details', ({ payload, context }) => run((jira) => svc.updateEvidenceDetails(jira, { missionKey: projectOf(context), issueKey: context.extension.issue.key, input: payload, actor: actorOf(context) }), UI));
resolver.define('ui-raise-rid', ({ payload, context }) => run((jira) => svc.raiseRid(jira, { missionKey: projectOf(context), input: payload, actor: actorOf(context) }), UI));

resolver.define('ui-pack-spaces', () => safe(() => svc.listSpaces(confluenceAsUser()), UI));
resolver.define('ui-pack-publish', ({ payload, context }) => run(async (jira) => {
  const { weather } = await weatherEnv().load();
  return svc.publishPack(jira, confluenceAsUser(), { missionKey: projectOf(context), spaceId: payload.spaceId, weather, actor: actorOf(context) });
}, UI));

resolver.define('ui-seed', ({ context }) => run((jira) => svc.seedSample(jira, { missionKey: projectOf(context), actor: actorOf(context) }), UI));

resolver.define('ui-propose-revision', ({ payload, context }) => run((jira) => svc.proposeRevision(jira, {
  missionKey: projectOf(context), revisionId: payload.revisionId, summary: payload.summary,
  changesText: payload.changesText, actor: actorOf(context), dryRun: !!payload.dryRun
}), UI));

resolver.define('ui-activate-revision', ({ payload, context }) => run((jira) => svc.activateRevision(jira, {
  missionKey: projectOf(context), revisionId: payload.revisionId, actor: actorOf(context)
}), UI));

resolver.define('ui-record-disposition', ({ payload, context }) => run((jira) => svc.recordDisposition(jira, {
  missionKey: projectOf(context), evidenceId: payload.evidenceId, revisionId: payload.revisionId,
  decision: payload.decision, rationale: payload.rationale, actor: actorOf(context)
}), UI));

// The button click IS the human confirmation: run the dry run (which stores the plan + token), then execute with that token.
resolver.define('ui-create-tasks', ({ payload, context }) => run(async (jira) => {
  const base = { missionKey: projectOf(context), revisionId: payload.revisionId, actor: actorOf(context) };
  const plan = await svc.createReverificationTasks(jira, base);
  if (plan.status !== 'CONFIRMATION_REQUIRED') return plan;
  return svc.createReverificationTasks(jira, { ...base, confirmationToken: plan.confirmationToken });
}, UI));

resolver.define('ui-review-evidence', ({ payload, context }) => run((jira) => svc.reviewEvidence(jira, {
  missionKey: projectOf(context), evidenceId: payload.evidenceId, decision: payload.decision,
  reason: payload.reason, actor: actorOf(context)
}), UI));

export const handler = resolver.getDefinitions();

// ---------------------------------------------------------------- Rovo agent actions and rovo:mcp tools
// Each action has its OWN function in manifest.yml (see src/rovo.js for why `handler` above cannot serve them).
const rovoCallback = (name) => resolver.getFunction(name);
export const rovoGetGateStatus = makeRovoHandler('get-gate-status', rovoCallback);
export const rovoGetMissingEvidence = makeRovoHandler('get-missing-evidence', rovoCallback);
export const rovoCompareInterfaceRevisions = makeRovoHandler('compare-interface-revisions', rovoCallback);
export const rovoGetRevisionImpact = makeRovoHandler('get-revision-impact', rovoCallback);
export const rovoGetMissionRiskSummary = makeRovoHandler('get-mission-risk-summary', rovoCallback);
export const rovoGetOpenRids = makeRovoHandler('get-open-rids', rovoCallback);
export const rovoGetImpactDispositions = makeRovoHandler('get-impact-dispositions', rovoCallback);
export const rovoGetTraceabilityGaps = makeRovoHandler('get-traceability-gaps', rovoCallback);
export const rovoGetMissionAuditTrail = makeRovoHandler('get-mission-audit-trail', rovoCallback);
export const rovoGetTeamImpact = makeRovoHandler('get-team-impact', rovoCallback);
export const rovoGetSpaceWeather = makeRovoHandler('get-space-weather', rovoCallback);
export const rovoCreateReverificationTasks = makeRovoHandler('create-reverification-tasks', rovoCallback);
export const rovoWhatIfActivation = makeRovoHandler('what-if-activation', rovoCallback);
export const rovoGetBoardQuestions = makeRovoHandler('get-board-questions', rovoCallback);
export const rovoDraftRidReminders = makeRovoHandler('draft-rid-reminders', rovoCallback);
export const rovoSuggestImpactRationale = makeRovoHandler('suggest-impact-rationale', rovoCallback);
export const rovoDraftBoardMinutes = makeRovoHandler('draft-board-minutes', rovoCallback);
export const rovoProposeRevisionFromText = makeRovoHandler('propose-revision-from-text', rovoCallback);
export const rovoCreateRidForGap = makeRovoHandler('create-rid-for-gap', rovoCallback);
export const rovoCommentOnEvidenceIssue = makeRovoHandler('comment-on-evidence-issue', rovoCallback);

// ---------------------------------------------------------------- Daily Gate Brief (scheduledTrigger, runs as the app)
/** Jira client that runs as the APP (no user in a scheduled run). */
const jiraAsApp = () => createJira((path, opts) => api.asApp().requestJira(assumeTrustedRoute(path), opts));

export async function briefHandler() {
  const { weather } = await getSpaceWeatherWithReadings(fetch);
  const result = await svc.runDailyBrief(jiraAsApp(), { weather });
  // Counts only: no issue text, names or project data in the logs.
  console.log(`daily-brief missions=${result.missions} posted=${result.posted} skipped=${result.skipped}`);
}

// ---------------------------------------------------------------- Gate Guard (workflow validator)
/**
 * Blocks moving the Gate Review issue to Done while the gate is not CLEARED.
 * If the check itself fails (Jira error), we ALLOW the transition and log it: a broken guard
 * must not freeze a team's workflow. Humans still decide the gate.
 */
export async function gateGuardHandler(event) {
  try {
    const verdict = await svc.gateGuard(jiraAsApp(), event.issue.key);
    return verdict.allowed ? { result: true } : { result: false, errorMessage: verdict.message };
  } catch (e) {
    console.log(`gate-guard check failed, allowing transition: ${e.message}`);
    return { result: true };
  }
}
