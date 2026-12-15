/**
 * Application services. Each function takes the Jira layer (`jira`) as its
 * first argument, so the Forge resolver, the seed script and the unit tests
 * all share the same code. Business rules live in ./core/gate.js.
 */
import {
  normalizeMissionKey, normalizeEvidenceIssue, evaluateGate, riskLevel, computeImpact,
  planReview, planReverifyTasks, teamImpact, auditEntry, parseChanges,
  parseProposedChanges, blastRadius, whoMustAct, explainGate, nextActions, daysUntil, propertyFrom,
  normalizeRidIssue, openRidsForGate, validateRid, RID_LABEL, RID_PROP, buildMissionFromSetup, adoptionJql,
  planAdoption, planMetaUpdate, planProposal, planActivation, planDisposition, traceabilityGaps, revisionState, ridOverdue,
  RuleError, workQueues, boardSummary, pendingProposals, pendingOverlaps, overlappingProposals, fromValueWarnings, impactBoard, boardQuestions, ridReminderDrafts, rationaleSuggestion, boardMinutesDraft, SUGGESTION_LABEL, GAP_TEXT
} from './core/gate.js';
import { templateByKey } from './core/templates.js';
import { radiationAdvisory } from './core/space-weather.js';
import { buildBrief, briefMarker } from './core/brief.js';
import { buildPackHtml, packTitle, summaryText } from './core/pack.js';
import { EVIDENCE_LABEL, EVIDENCE_PROP, GATE_REVIEW_LABEL } from './jira.js';
import {
  SAMPLE_EVIDENCE, SAMPLE_LABEL, SAMPLE_SCHEMA, GATE_REVIEW_SUMMARY, sampleMission, sampleMeta,
  sampleIssueSummary, sampleIssueLines, sampleProperty, preAcceptedSampleRecord
} from './sample-mission.js';

const nowIso = () => new Date().toISOString();

/**
 * Which project holds the mission?
 *  - input given  -> that project key (or, if no mission is there, a project whose NAME matches)
 *  - no input     -> the single project that has MissionPulse data; none or several is reported clearly
 * Returns { key } or { key: null } when nothing is set up.
 */
export async function resolveMissionKey(jira, input, exact = false) {
  if (input) {
    const key = normalizeMissionKey(input);
    if (exact || (await jira.loadMission(key))) return { key };
    const projects = await jira.listProjects();
    const byName = projects.find((p) => p.name.toLowerCase() === String(input).trim().toLowerCase());
    return { key: byName ? byName.key : key };
  }
  const found = [];
  for (const p of await jira.listProjects()) {
    if (await jira.loadMission(p.key)) found.push(p.key);
  }
  if (found.length === 1) return { key: found[0] };
  if (found.length === 0) return { key: null };
  throw new Error(`More than one project has a mission (${found.join(', ')}). Pass projectKey.`);
}

const ADMIN_HINT = (key) => `This action stores data in a Jira project property, which needs the "Administer projects" permission in ${key}. Ask a project admin to do it.`;
/** Write a project property, turning a bare 403 into an actionable message. */
async function setProjectPropertyOrExplain(jira, key, prop, value) {
  try {
    await jira.setProjectProperty(key, prop, value);
  } catch (e) {
    if (e.status === 403) throw new RuleError('NO_PERMISSION', 'No permission', ADMIN_HINT(key));
    throw e;
  }
}

/** Every tool answer carries its provenance so Rovo / humans can cite it. */
export function withMeta(key, data, extra = {}) {
  return {
    ...data,
    missionId: key,
    dataSource: `Jira project ${key || '(none)'}: live issues, issue properties and project properties, read as the calling user`,
    timestamp: nowIso(),
    humanReviewRequired: true,
    disclaimer: 'Deterministic rules, not AI judgement. Engineering authority and gate decisions rest with the mission team.',
    ...extra
  };
}

/** Load mission + evidence + gate in one go. Returns { notConfigured: true } when no data exists. */
export async function loadState(jira, missionInput, exact = false) {
  // exact=true (the Jira page): the key comes from the page context and must not be re-interpreted.
  const { key } = await resolveMissionKey(jira, missionInput, exact);
  if (!key) return { key: null, notConfigured: true };
  const mission = await jira.loadMission(key);
  if (!mission) return { key, notConfigured: true };
  const [{ issues, truncated }, ridIssues] = await Promise.all([jira.searchEvidenceIssues(key), jira.searchRids(key)]);
  const evidence = issues.map(normalizeEvidenceIssue);
  const allRids = ridIssues.map(normalizeRidIssue);
  // RIDs block the CURRENT gate only (a RID with no recorded gate counts, to be safe).
  const rids = openRidsForGate(allRids, mission.lifecycle && mission.lifecycle.current);
  const gate = evaluateGate(evidence, mission.revisions, mission.baseline, rids);
  return { key, mission, evidence, gate, truncated, allRids, rids };
}

const NOT_CONFIGURED = (key) => withMeta(key, {
  status: 'NOT_CONFIGURED',
  message: key
    ? `Project ${key} has no MissionPulse data yet. Open the "Mission Gate" page in that project and choose "Load PEGASUS sample mission".`
    : 'No mission is set up in any project you can access. Open the "Mission Gate" page in a Jira project and choose "Load PEGASUS sample mission", or pass projectKey.'
});

/** Add each affected item's subsystem (for charts). */
const withSubsystems = (impact, evidence) => ({
  ...impact,
  affected: impact.affected.map((a) => ({ ...a, subsystem: (evidence.find((e) => e.issueKey === a.issueKey) || {}).subsystem || null }))
});

/**
 * Pending proposal fields shared by every read tool (D-031, D-033). The gate itself ignores PROPOSED revisions (D-026), so
 * without this a tool would say "0 awaiting impact assessment" while a proposal is waiting for engineers.
 * `pendingProposal` is the first proposed revision (null if none). `otherPendingProposals` lists EVERY further one with the
 * same detail (revision, changes, affected items with Jira key / subsystem / changed parameters, awaiting count), not just
 * its name. `overlappingProposals` names parameters that two or more proposals change (a warning for the board).
 */
function pendingFields(s) {
  const all = pendingProposals(s.evidence, s.mission);
  const overlaps = pendingOverlaps(s.mission);
  return {
    pendingProposal: all[0] || null,
    otherPendingProposals: all.length > 1 ? all.slice(1) : undefined,
    overlappingProposals: overlaps.length ? overlaps.map((o) => ({ ...o, note: `${o.parameter} is changed by ${o.revisions.map((r) => r.revisionId).join(', ')}. Only one can be activated first; the board should decide the order.` })) : undefined
  };
}

/** Slim RID row for tool outputs and the UI. */
export const ridRow = (r, now = Date.now()) => ({
  rid: r.key, jiraLink: `/browse/${r.key}`, title: r.summary, severity: r.severity, gate: r.gate, status: r.jiraStatus,
  owner: r.assignee ? r.assignee.displayName : null, dueDate: r.dueDate || null, overdue: ridOverdue(r, now), closed: r.done
});

/** Slim row used by tool outputs and the UI table. */
export const row = (i) => ({
  evidenceId: i.evidenceId, jiraIssue: i.issueKey, jiraLink: `/browse/${i.issueKey}`, title: i.summary,
  status: i.effectiveStatus, recordedStatus: i.status, verifiedAgainst: i.revision,
  // Why this item does or does not count for the active baseline, e.g. "Valid for ICD-POWER-005 (untouched since ICD-POWER-003)".
  revisionValidity: i.validity || null,
  jiraTaskClosed: i.jiraDone, owner: i.assignee ? i.assignee.displayName : null,
  requirementId: i.requirementId, method: i.method, subsystem: i.subsystem,
  radiationSensitive: i.radiationSensitive, testWindow: i.testWindow, parameters: i.parameters,
  teams: i.components, reverifyTask: i.reverifyTask ? i.reverifyTask.key : null, reason: i.reason || (i.staleness ? i.staleness.reason : null),
  // Change control: what an engineer decided per revision, and the acceptance record (null if none).
  awaitingAssessmentFor: i.assessment ? i.assessment.pending : [],
  dispositions: i.dispositions || {},
  acceptance: i.acceptance || null, submittedBy: i.submittedBy || null
});

/**
 * env.getReadings() -> NOAA readings (or []). Optional: without env there are simply no advisories.
 * Advisories are informational only; they never change a status.
 */
async function advisoriesFor(items, env) {
  if (!env || !env.getReadings) return [];
  const readings = await env.getReadings();
  return items.map((i) => ({ i, a: radiationAdvisory(i, readings) })).filter((x) => x.a)
    .map(({ i, a }) => ({ evidenceId: i.evidenceId, jiraIssue: i.issueKey, ...a }));
}

export async function getGateStatus(jira, missionInput, env) {
  const s = await loadState(jira, missionInput);
  if (s.notConfigured) return NOT_CONFIGURED(s.key);
  const g = s.gate;
  const weather = env && env.load ? (await env.load()).weather : null;
  const generatedAt = nowIso();
  const summary = g.gate === 'CLEARED'
    ? `Gate CLEARED: all ${g.total} evidence items are ACCEPTED and valid for ${g.baseline}, and no RID is open.`
    : g.gate === 'NOT_CONFIGURED'
      ? 'No evidence items are tracked yet.'
      : `Gate BLOCKED: ${g.openItems.length} of ${g.total} evidence items are not valid for ${g.baseline}; ${s.rids.length} RID(s) open.`;
  const pend = pendingFields(s);
  // Never an all-clear without the pending proposal: the gate state is unchanged by it, but the reader must know.
  const pendingText = pend.pendingProposal ? ` Pending proposal ${pend.pendingProposal.revisionId}: ${pend.pendingProposal.awaitingImpactAssessment} item(s) need an impact assessment; the gate state changes only if it is activated.` : '';
  return withMeta(s.key, {
    ...pend,
    missionName: s.mission.name, currentBaseline: g.baseline, gateStatus: g.gate,
    totalEvidence: g.total, acceptedItems: g.accepted, openItems: g.openItems.length,
    currentGateName: s.mission.lifecycle ? s.mission.lifecycle.current : null,
    openRids: s.rids.map((r) => ridRow(r)), openRidCount: s.rids.length,
    evidenceCompleteness: g.completeness, statusCounts: g.counts,
    closedJiraTasksWithoutValidEvidence: g.closedButUnverified,
    summary: summary + pendingText, blockedBecause: explainGate(g), nextActions: nextActions(g.openItems),
    spaceWeatherAdvisories: await advisoriesFor(g.items, env),
    // A deterministic DRAFT for the review board (facts only). It never says the gate can pass: the board decides.
    boardSummaryDraft: boardSummary({ mission: s.mission, gate: g, rids: s.rids, gaps: traceabilityGaps(g.items, s.mission), weather, generatedAt }),
    rule: 'A closed Jira task is not verified evidence. The gate clears only when every evidence item is ACCEPTED by a human and valid for the current interface revision, and no RID for the current gate is open.',
    truncated: s.truncated || undefined
  });
}

/**
 * `actor` = the calling user's accountId (Rovo/MCP run as the user). It only decides which SUBMITTED items are
 * `awaitingYourReview`; it is never returned and never used to accept anything.
 */
export async function getMissingEvidence(jira, missionInput, env, actor) {
  const s = await loadState(jira, missionInput);
  if (s.notConfigured) return NOT_CONFIGURED(s.key);
  const queues = workQueues(s.gate.openItems, actor);
  const pend = pendingFields(s);
  // Items a PROPOSED revision touches also await impact assessment, but the gate does not see them yet (D-026): add them to the
  // same queue, flagged proposedOnly, so "what awaits impact assessment?" is never answered with 0 while a proposal is pending.
  for (const p of pendingProposals(s.evidence, s.mission)) {
    for (const a of p.affected.filter((x) => x.disposition === 'PENDING')) {
      const have = queues.awaitingImpactAssessment.find((q) => q.evidenceId === a.evidenceId);
      if (have) have.pendingFor = [...new Set([...have.pendingFor, p.revisionId])];
      else queues.awaitingImpactAssessment.push({ evidenceId: a.evidenceId, jiraIssue: a.jiraIssue, jiraLink: a.jiraLink, owner: a.owner, pendingFor: [p.revisionId], proposedOnly: true });
    }
  }
  return withMeta(s.key, {
    ...pend,
    currentBaseline: s.gate.baseline, openCount: s.gate.openItems.length,
    openCountNote: 'openCount is what blocks the gate TODAY; items that await impact assessment only because of a proposed revision are in queues.awaitingImpactAssessment (proposedOnly) and in pendingProposal.',
    // The work queues people ask about: impact assessment, re-verification, review (and which of those are yours to review).
    queues,
    items: s.gate.openItems.map(row),
    spaceWeatherAdvisories: await advisoriesFor(s.gate.items, env)
  });
}

export async function getRiskSummary(jira, missionInput) {
  const s = await loadState(jira, missionInput);
  if (s.notConfigured) return NOT_CONFIGURED(s.key);
  const open = s.gate.openItems;
  const openCount = open.length + s.rids.length;
  const next = (i) => (i.effectiveStatus === 'SUBMITTED' ? 'Human review of submitted evidence'
    : i.effectiveStatus === 'REJECTED' ? 'Resubmit evidence addressing the rejection reason'
    : i.effectiveStatus === 'REVERIFY' ? 'Re-verify against the current revision and resubmit'
    : i.effectiveStatus === 'IMPACT_ASSESSMENT_REQUIRED' ? 'Engineer records an impact disposition (re-verify required, or no impact with rationale)'
    : 'Submit evidence');
  return withMeta(s.key, {
    ...pendingFields(s),
    currentBaseline: s.gate.baseline, gateStatus: s.gate.gate,
    riskLevel: riskLevel(openCount), riskRule: 'LOW 0 open, MEDIUM 1, HIGH 2, CRITICAL 3 or more open items (open evidence items + open RIDs for the current gate)',
    openEvidence: open.length, openRids: s.rids.map((r) => ridRow(r)), evidenceCompleteness: s.gate.completeness,
    recommendedActions: [...s.rids.map((r) => ({ rid: r.key, action: 'Close the RID in Jira once resolved (people close RIDs, not MissionPulse)', owner: r.assignee ? r.assignee.displayName : 'Unassigned', status: 'RID OPEN' })), ...open.map((i) => ({ evidenceId: i.evidenceId, jiraIssue: i.issueKey, action: next(i), owner: i.assignee ? i.assignee.displayName : 'Unassigned', status: i.effectiveStatus }))]
  });
}

export async function getOpenRids(jira, missionInput) {
  const s = await loadState(jira, missionInput);
  if (s.notConfigured) return NOT_CONFIGURED(s.key);
  return withMeta(s.key, {
    currentGateName: s.mission.lifecycle ? s.mission.lifecycle.current : null,
    note: 'RIDs are Jira issues labelled RID. They are closed by people in Jira; MissionPulse only reads their status.',
    openRids: s.rids.map((r) => ridRow(r)), openCount: s.rids.length,
    overdueRids: s.rids.filter((r) => ridOverdue(r)).map((r) => ridRow(r)),
    overdueCount: s.rids.filter((r) => ridOverdue(r)).length,
    allRidsCount: s.allRids.length
  });
}

export async function getTeamImpact(jira, missionInput) {
  const s = await loadState(jira, missionInput);
  if (s.notConfigured) return NOT_CONFIGURED(s.key);
  return withMeta(s.key, {
    note: 'Computed from Jira assignees and components of open evidence issues. This is not Atlassian Teamwork Graph data.',
    teams: teamImpact(s.gate.items)
  });
}

/**
 * Impact of a revision. If revisionId is registered: read-only lookup. If it is NOT registered and
 * proposedChanges is given, this is a "what if": computed in memory, NOTHING is saved.
 */
export async function getRevisionImpact(jira, missionInput, revisionId, proposedChanges) {
  const s = await loadState(jira, missionInput);
  if (s.notConfigured) return NOT_CONFIGURED(s.key);
  let rev = s.mission.revisions.find((r) => r.id === revisionId);
  let proposed = false;
  if (!rev) {
    if (!proposedChanges) {
      return withMeta(s.key, { status: 'ERROR', message: `Revision ${revisionId} is not registered. Registered: ${s.mission.revisions.map((r) => r.id).join(', ')}. To ask a what-if, also pass proposedChanges, e.g. "sensor.fov: 75 -> 80".` });
    }
    rev = { id: String(revisionId || '').trim(), summary: 'proposed', changes: parseProposedChanges(proposedChanges) };
    if (!rev.id) throw new Error('A revision id is required for a what-if.');
    proposed = true;
  }
  const impact = computeImpact(s.evidence, s.mission.revisions, rev);
  const affected = impact.affected.map((a) => ({ ...a, jiraLink: `/browse/${a.issueKey}`, subsystem: (s.evidence.find((e) => e.issueKey === a.issueKey) || {}).subsystem || null }));
  return withMeta(s.key, {
    ...pendingFields(s),
    revisionId: rev.id, proposedNotSaved: proposed || undefined,
    note: proposed ? 'WHAT-IF ONLY: this revision is not registered and nothing was saved. A project admin proposes it on the Mission Gate page; engineers then record impact dispositions; only REVERIFY_REQUIRED items get tasks.' : undefined,
    revisionState: proposed ? 'WHAT_IF (not saved)' : revisionState(s.mission, rev),
    activeBaseline: s.mission.baseline,
    changes: rev.changes, registeredAt: rev.registeredAt, registeredBy: rev.registeredBy,
    evidenceAffected: affected.length,
    assessmentState: {
      awaitingAssessment: affected.filter((a) => !a.disposition).length,
      reverifyRequired: affected.filter((a) => a.disposition && a.disposition.decision === 'REVERIFY_REQUIRED').length,
      noImpact: affected.filter((a) => a.disposition && a.disposition.decision === 'NO_IMPACT').length
    },
    affected, unaffected: impact.unaffected,
    blastRadiusBySubsystem: blastRadius(affected),
    whoMustAct: whoMustAct(impact.affected),
    reverificationTasksCreated: s.evidence.filter((e) => e.reverifyTask && e.reverifyTask.revision === rev.id).map((e) => ({ evidenceId: e.evidenceId, task: e.reverifyTask.key }))
  });
}

export async function compareRevisions(jira, missionInput, fromId, toId) {
  const s = await loadState(jira, missionInput);
  if (s.notConfigured) return NOT_CONFIGURED(s.key);
  const revs = s.mission.revisions;
  const fi = revs.findIndex((r) => r.id === fromId);
  const ti = revs.findIndex((r) => r.id === toId);
  if (fi < 0 || ti < 0 || fi >= ti) {
    return withMeta(s.key, { status: 'ERROR', message: `Need two registered revisions with from older than to. Registered, oldest first: ${revs.map((r) => r.id).join(', ')}` });
  }
  const between = revs.slice(fi + 1, ti + 1);
  const changes = between.flatMap((r) => r.changes.map((c) => ({ ...c, revision: r.id })));
  // Evidence affected by ANY revision in the range (works whether or not it is already stored as REVERIFY).
  const affectedIds = new Set(between.flatMap((r) => computeImpact(s.evidence, revs, r).affected.map((a) => a.evidenceId)));
  const reverify = s.gate.items.filter((i) => affectedIds.has(i.evidenceId));
  return withMeta(s.key, {
    summary: `${changes.length} parameter change(s) across ${between.length} revision(s); ${reverify.length} evidence item(s) affected${reverify.length ? `, most in ${blastRadius(reverify.map(row))[0].subsystem}` : ''}.`,
    blastRadiusBySubsystem: blastRadius(reverify.map(row)),
    fromRevision: fromId, toRevision: toId, revisionStates: Object.fromEntries(revs.map((r) => [r.id, revisionState(s.mission, r)])), changes,
    evidenceRequiringReverification: reverify.map(row)
  });
}

export async function getAuditTrail(jira, missionInput, limit) {
  const { key } = await resolveMissionKey(jira, missionInput);
  if (!key) return NOT_CONFIGURED(null);
  const entries = await jira.loadAudit(key);
  const n = Math.min(Math.max(parseInt(limit, 10) || 10, 1), 100);
  return withMeta(key, {
    totalEntries: entries.length, entries: entries.slice(-n).reverse(),
    note: 'Entries are written by MissionPulse when a revision is registered, evidence is reviewed by a human, or tasks are created.'
  });
}

/**
 * PROPOSE a revision (e.g. from a supplier). dryRun=true only previews the impact (no writes).
 * Writes: the mission property (revision stored as PROPOSED, active baseline unchanged), a comment on each
 * affected evidence issue and audit entries. Evidence statuses are NOT changed: affected items need an
 * engineer's impact assessment first. Needs "Administer projects" (project property write).
 */
export async function proposeRevision(jira, { missionKey, revisionId, summary, changesText, actor, dryRun }) {
  const s = await loadState(jira, missionKey, true);
  if (s.notConfigured) return NOT_CONFIGURED(s.key);
  const changes = parseChanges(changesText);
  const plan = planProposal({ mission: { ...s.mission, key: s.key }, evidence: s.evidence, revisionId, summary, changes, actor, now: nowIso() });
  const impact = withSubsystems(plan.impact, s.evidence);
  if (dryRun || plan.outcome === 'ALREADY_REGISTERED') {
    return withMeta(s.key, { status: dryRun ? 'PREVIEW' : 'ALREADY_REGISTERED', revisionId, changes, impact, blastRadius: blastRadius(impact.affected), needAssessment: plan.impact.affected.length, activeBaseline: s.mission.baseline });
  }
  await setProjectPropertyOrExplain(jira, s.key, 'missionpulse.mission', plan.mission);
  await Promise.all(impact.affected.map((a) => jira.addComment(a.issueKey, [`MissionPulse: ${revisionId} is PROPOSED and changes ${a.matchedParameters.join(', ')}. An engineer must record an impact disposition for ${a.evidenceId}.`])));
  await jira.appendAudit(s.key, plan.audit);
  return withMeta(s.key, {
    status: 'PROPOSED', revisionId, changes, impact, blastRadius: blastRadius(impact.affected), needAssessment: impact.affected.length, activeBaseline: s.mission.baseline,
    note: 'Proposed only: the active baseline and every evidence status are unchanged. Record dispositions, then a project admin approves and activates.'
  });
}

/** "Approve & activate": makes a PROPOSED revision ACTIVE (previous ACTIVE becomes SUPERSEDED). Needs "Administer projects". */
export async function activateRevision(jira, { missionKey, revisionId, actor }) {
  const s = await loadState(jira, missionKey, true);
  if (s.notConfigured) return NOT_CONFIGURED(s.key);
  const plan = planActivation({ mission: { ...s.mission, key: s.key }, evidence: s.evidence, revisionId, actor, now: nowIso(), openRids: s.rids });
  await setProjectPropertyOrExplain(jira, s.key, 'missionpulse.mission', plan.mission);
  await jira.appendAudit(s.key, plan.audit);
  return withMeta(s.key, {
    status: 'ACTIVATED', revisionId, gateAfter: plan.gateAfter.gate,
    awaitingAssessment: plan.gateAfter.counts.IMPACT_ASSESSMENT_REQUIRED, reverifyRequired: plan.gateAfter.counts.REVERIFY
  });
}

/** An engineer records REVERIFY_REQUIRED or NO_IMPACT (+ rationale) for one evidence item and one revision. */
export async function recordDisposition(jira, { missionKey, evidenceId, revisionId, decision, rationale, actor }) {
  const s = await loadState(jira, missionKey, true);
  if (s.notConfigured) return NOT_CONFIGURED(s.key);
  const ev = s.evidence.find((e) => e.evidenceId === evidenceId);
  if (!ev) throw new Error(`Evidence ${evidenceId} not found in ${s.key}.`);
  const plan = planDisposition({ evidence: ev, revisions: s.mission.revisions, revisionId, decision, rationale, actor, now: nowIso() });
  await jira.setIssueProperty(ev.issueKey, plan.property);
  await jira.addComment(ev.issueKey, [`MissionPulse: ${plan.audit[0].details}`]);
  await jira.appendAudit(s.key, plan.audit);
  return withMeta(s.key, { status: 'RECORDED', evidenceId, revisionId, decision });
}

/** Read tool: per affected evidence item, what has been decided for a revision (PENDING / REVERIFY_REQUIRED / NO_IMPACT). */
export async function getImpactDispositions(jira, missionInput, revisionId) {
  const s = await loadState(jira, missionInput);
  if (s.notConfigured) return NOT_CONFIGURED(s.key);
  const revs = s.mission.revisions;
  const rev = revisionId ? revs.find((r) => r.id === revisionId) : (revs.find((r) => r.state === 'PROPOSED') || revs.find((r) => r.id === s.mission.baseline));
  if (!rev) return withMeta(s.key, { status: 'ERROR', message: `Revision ${revisionId} is not registered. Registered: ${revs.map((r) => r.id).join(', ')}.` });
  const impact = computeImpact(s.evidence, revs, rev);
  const items = impact.affected.map((a) => ({
    evidenceId: a.evidenceId, jiraIssue: a.issueKey, jiraLink: `/browse/${a.issueKey}`, changedParameters: a.matchedParameters,
    disposition: a.disposition ? a.disposition.decision : 'PENDING',
    rationale: a.disposition ? a.disposition.rationale : null, decidedBy: a.disposition ? a.disposition.by : null, decidedAt: a.disposition ? a.disposition.at : null
  }));
  return withMeta(s.key, {
    revisionId: rev.id, revisionState: revisionState(s.mission, rev), activeBaseline: s.mission.baseline,
    counts: { pending: items.filter((i) => i.disposition === 'PENDING').length, reverifyRequired: items.filter((i) => i.disposition === 'REVERIFY_REQUIRED').length, noImpact: items.filter((i) => i.disposition === 'NO_IMPACT').length },
    items,
    note: 'Dispositions are recorded by engineers. Only REVERIFY_REQUIRED items get re-verification tasks; NO_IMPACT needs a rationale. MissionPulse never decides them.'
  });
}

/** Read tool: Traceability gaps (flags only). */
export async function getTraceabilityGaps(jira, missionInput) {
  const s = await loadState(jira, missionInput);
  if (s.notConfigured) return NOT_CONFIGURED(s.key);
  const gaps = traceabilityGaps(s.gate.items, s.mission).map((g) => ({ ...g, jiraLink: `/browse/${g.issueKey}` }));
  return withMeta(s.key, {
    gapCount: gaps.length, gaps,
    note: 'Gaps are flags for the review board. They do not change a status or clear/block a gate by themselves.'
  });
}

/** Human review decision from the UI. Never exposed to Rovo. */
export async function reviewEvidence(jira, { missionKey, evidenceId, decision, reason, actor }) {
  const s = await loadState(jira, missionKey, true);
  if (s.notConfigured) return NOT_CONFIGURED(s.key);
  const ev = s.evidence.find((e) => e.evidenceId === evidenceId);
  if (!ev) throw new Error(`Evidence ${evidenceId} not found in ${s.key}.`);
  const effective = (s.gate.items.find((i) => i.issueKey === ev.issueKey) || {}).effectiveStatus;
  const plan = planReview({ evidence: ev, decision, reason, baseline: s.mission.baseline, actor, now: nowIso(), effective });
  await jira.setIssueProperty(ev.issueKey, plan.property);
  await jira.addComment(ev.issueKey, [`MissionPulse: ${plan.audit[0].details}`]);
  await jira.appendAudit(s.key, plan.audit);
  return withMeta(s.key, { status: 'RECORDED', evidenceId, decision });
}

// ---- Re-verification tasks: dry-run first, then a short-lived server-side confirmation token.
export const PLAN_PROP = 'missionpulse.plan';
export const PLAN_TTL_MS = 15 * 60 * 1000;
/** A fingerprint of what a plan would create; if it changes between dry-run and execution, we refuse. */
const planFingerprint = (revisionId, tasks) => `${revisionId}|${tasks.map((t) => t.evidenceId).sort().join(',')}`;

/**
 * Create re-verification tasks, in two steps.
 *  1. Call WITHOUT confirmationToken: nothing is created. Returns the plan and a confirmationToken. The plan and the
 *     token are stored server-side (issue property on the Gate Review issue) and expire after 15 minutes.
 *  2. Call WITH the token after a human agreed: creates the tasks. Calling again with the same token creates nothing.
 * Only evidence an engineer marked REVERIFY_REQUIRED gets a task. It never changes evidence status or clears a gate.
 * (A bare "confirm=true" is NOT accepted any more.)
 */
export async function createReverificationTasks(jira, { missionKey, revisionId, confirmationToken, actor, env = {} }) {
  const now = env.now ? env.now() : Date.now();
  const newToken = env.newToken || (() => globalThis.crypto.randomUUID());
  const s = await loadState(jira, missionKey);
  if (s.notConfigured) return NOT_CONFIGURED(s.key);
  const rev = revisionId || s.mission.baseline;
  if (!s.mission.revisions.some((r) => r.id === rev)) {
    return withMeta(s.key, {
      status: 'REVISION_NOT_REGISTERED', revisionId: rev,
      message: `Revision ${rev} is not registered, so there is nothing to re-verify yet. A project admin proposes it on the Mission Gate page; then call this tool again.`
    });
  }
  const gateKey = s.mission.gateReviewIssue;
  if (!gateKey) throw new Error('This mission has no Gate Review issue to hold the confirmation plan. Use "Edit mission" or reload the sample, then try again.');
  const plan = planReverifyTasks({ evidence: s.evidence, revisions: s.mission.revisions, revisionId: rev });
  const fingerprint = planFingerprint(rev, plan.tasks);
  const preview = plan.tasks.map((t) => ({ forEvidence: t.evidenceId, summary: t.summary, assigneeAccountId: t.assigneeAccountId }));

  // ---- step 1: dry run
  if (!confirmationToken) {
    if (plan.tasks.length === 0) {
      return withMeta(s.key, { status: 'NOTHING_TO_CREATE', revisionId: rev, alreadyHaveTask: plan.skipped,
        message: 'No evidence is marked REVERIFY_REQUIRED without a task. Engineers record dispositions first; NO_IMPACT and unassessed items get no task.' });
    }
    const token = newToken();
    const record = { token, revisionId: rev, fingerprint, evidenceIds: plan.tasks.map((t) => t.evidenceId), createdAt: new Date(now).toISOString(), expiresAt: new Date(now + PLAN_TTL_MS).toISOString(), createdBy: actor, executedAt: null, created: null };
    await jira.setIssueProperty(gateKey, record, PLAN_PROP);
    return withMeta(s.key, {
      status: 'CONFIRMATION_REQUIRED', revisionId: rev, willCreate: preview, alreadyHaveTask: plan.skipped,
      confirmationToken: token, expiresAt: record.expiresAt,
      message: `${plan.tasks.length} re-verification task(s) will be created in ${s.key}. Ask the user to confirm, then call again with confirmationToken. The token expires in 15 minutes and works once.`
    });
  }

  // ---- step 2: execute with the token
  const stored = await jira.getIssueProperty(gateKey, PLAN_PROP);
  if (!stored || stored.token !== confirmationToken) {
    return withMeta(s.key, { status: 'INVALID_CONFIRMATION_TOKEN', message: 'This confirmation token is not the current plan. Run the dry-run again (call without a token) and show the user the new plan.' });
  }
  if (stored.executedAt) {
    // Idempotent: the same plan twice creates nothing new.
    return withMeta(s.key, { status: 'ALREADY_EXECUTED', revisionId: stored.revisionId, created: stored.created || [], executedAt: stored.executedAt, message: 'This plan was already executed. Nothing new was created.' });
  }
  if (now > Date.parse(stored.expiresAt)) {
    return withMeta(s.key, { status: 'CONFIRMATION_EXPIRED', message: 'The confirmation token expired. Run the dry-run again.' });
  }
  if (stored.revisionId !== rev || stored.fingerprint !== fingerprint) {
    return withMeta(s.key, { status: 'PLAN_CHANGED', message: 'The evidence changed since the dry-run, so the stored plan no longer matches. Run the dry-run again.', willCreate: preview });
  }
  const issueTypeId = await jira.pickIssueType(s.key);
  // Tasks are independent: create them in parallel (each: create, remember on the evidence, comment).
  const created = await Promise.all(plan.tasks.map(async (t) => {
    const issue = await jira.createIssue({
      key: s.key, issueTypeId, summary: t.summary, lines: t.lines,
      labels: ['mp-reverify', ...(s.mission.sample ? [SAMPLE_LABEL] : [])], assigneeAccountId: t.assigneeAccountId
    });
    // Remember the task on the evidence so a second click cannot create a duplicate.
    const ev = s.evidence.find((e) => e.issueKey === t.sourceIssueKey);
    await jira.setIssueProperty(ev.issueKey, propertyFrom(ev, { reverifyTask: { key: issue.key, revision: rev } }));
    await jira.addComment(ev.issueKey, [`MissionPulse: re-verification task ${issue.key} created for ${rev}.`]);
    return { forEvidence: t.evidenceId, task: issue.key };
  }));
  // Mark the plan executed BEFORE the (non-critical) audit write so a retry can never create twice.
  await jira.setIssueProperty(gateKey, { ...stored, executedAt: new Date(now).toISOString(), created }, PLAN_PROP);
  await jira.appendAudit(s.key, created.map((c) => auditEntry({
    action: 'REVERIFY_TASK_CREATED', actor, object: c.forEvidence, now: new Date(now).toISOString(), details: `${c.task} created for ${rev}`
  })));
  return withMeta(s.key, { status: 'CREATED', revisionId: rev, created, alreadyHaveTask: plan.skipped });
}

/**
 * First-run: create the fictional PEGASUS sample. Idempotent AND upgrading: running it again
 * creates only what is missing and fills in newer sample metadata on existing sample records
 * (it never changes a status).
 */
export async function seedSample(jira, { missionKey, actor, dryRun }) {
  const key = normalizeMissionKey(missionKey);
  const now = nowIso();
  const existingMission = await jira.loadMission(key);
  const { issues } = await jira.searchEvidenceIssues(key);
  const existing = issues.map(normalizeEvidenceIssue);
  const have = new Set(existing.map((e) => e.evidenceId));
  const toCreate = SAMPLE_EVIDENCE.filter((e) => !have.has(e.evidenceId));
  const gateIssue = await jira.findGateReviewIssue(key);
  // Sample records only: a real issue that happens to reuse an id like EV-001 (no SAMPLE label) is never rewritten.
  const toUpgrade = existing.filter((e) => !e.method && e.labels.includes(SAMPLE_LABEL) && SAMPLE_EVIDENCE.some((x) => x.evidenceId === e.evidenceId));
  // Idempotent backfill of acceptance records, ONLY for fictional sample issues that were pre-accepted by the loader:
  // the sample mission, the SAMPLE label, a known sample evidence id, recorded ACCEPTED, no acceptance record and no
  // review history (previousStatus). Anything a human reviewed, and every real (non-sample) issue, is left alone.
  const toBackfill = existing.filter((e) => !!(existingMission && existingMission.sample) && e.labels.includes(SAMPLE_LABEL)
    && SAMPLE_EVIDENCE.some((x) => x.evidenceId === e.evidenceId) && e.status === 'ACCEPTED' && !e.acceptance && !e.previousStatus);
  const missionNeedsUpgrade = existingMission && existingMission.sample && (existingMission.schema || 1) < SAMPLE_SCHEMA;
  const plan = {
    missionPropertyWillBeWritten: !existingMission || !!missionNeedsUpgrade,
    issuesToCreate: [...toCreate.map(sampleIssueSummary), ...(gateIssue ? [] : [GATE_REVIEW_SUMMARY])],
    recordsToUpgrade: toUpgrade.map((e) => e.evidenceId),
    acceptanceRecordsToBackfill: toBackfill.map((e) => e.evidenceId)
  };
  if (dryRun) return { status: 'DRY_RUN', project: key, ...plan };

  // 1. mission property (also the early permission check: fails fast, before any issue exists)
  let mission = existingMission;
  if (!existingMission) {
    mission = sampleMission(key, now, actor);
    await setProjectPropertyOrExplain(jira, key, 'missionpulse.mission', mission);
  } else if (missionNeedsUpgrade) {
    const fresh = sampleMission(key, now, actor);
    mission = { ...existingMission, schema: SAMPLE_SCHEMA, vehicle: existingMission.vehicle || fresh.vehicle, reviewDate: existingMission.reviewDate || fresh.reviewDate, lifecycle: existingMission.lifecycle || fresh.lifecycle };
    await setProjectPropertyOrExplain(jira, key, 'missionpulse.mission', mission);
  }

  // 2. ONE bulk create for every missing issue (evidence + the Gate Review issue)
  const items = [
    ...toCreate.map((e) => ({ summary: sampleIssueSummary(e), lines: sampleIssueLines(e), labels: [EVIDENCE_LABEL, SAMPLE_LABEL] })),
    ...(gateIssue ? [] : [{ summary: GATE_REVIEW_SUMMARY, labels: [GATE_REVIEW_LABEL, SAMPLE_LABEL],
      lines: ['FICTIONAL SAMPLE. This issue stands for the CDR gate review.', 'MissionPulse Gate Guard stops it moving to Done while the gate is BLOCKED (if the validator is added to its workflow).', 'MissionPulse posts one daily brief here.'] }])
  ];
  const issueTypeId = items.length ? await jira.pickIssueType(key) : null;
  const keys = items.length === 0 ? [] : await jira.createIssues({ key, issueTypeId, items });
  const evidenceKeys = keys.slice(0, toCreate.length);
  const newGateKey = gateIssue ? null : keys[keys.length - 1];

  // 3. properties in parallel (new evidence + metadata for older sample records)
  await Promise.all([
    ...evidenceKeys.map((issueKey, i) => jira.setIssueProperty(issueKey, sampleProperty(toCreate[i], actor, now))),
    ...toUpgrade.map((e) => jira.setIssueProperty(e.issueKey, propertyFrom(e, {
      ...sampleMeta(SAMPLE_EVIDENCE.find((x) => x.evidenceId === e.evidenceId), Date.parse(now)),
      // An item that is both missing metadata and a pre-accepted sample gets both fixes in ONE write.
      ...(toBackfill.includes(e) ? { acceptance: preAcceptedSampleRecord(SAMPLE_EVIDENCE.find((x) => x.evidenceId === e.evidenceId), now) } : {})
    }))),
    ...toBackfill.filter((e) => !toUpgrade.includes(e)).map((e) => jira.setIssueProperty(e.issueKey,
      propertyFrom(e, { acceptance: preAcceptedSampleRecord(SAMPLE_EVIDENCE.find((x) => x.evidenceId === e.evidenceId), now) })))
  ]);
  const gateKey = gateIssue ? gateIssue.key : newGateKey;
  if (mission && mission.gateReviewIssue !== gateKey) {
    await setProjectPropertyOrExplain(jira, key, 'missionpulse.mission', { ...mission, gateReviewIssue: gateKey });
  }
  await jira.appendAudit(key, [auditEntry({ action: 'SAMPLE_LOADED', actor, object: key, now,
    details: `Fictional sample: ${keys.length} issue(s) created, ${toUpgrade.length} record(s) updated with metadata, ${toBackfill.length} pre-accepted acceptance record(s) backfilled.` })]);
  // What was REALLY written to existing issues: each issue counted once even if it got metadata and a record.
  const recordsWritten = new Set([...toUpgrade, ...toBackfill].map((e) => e.issueKey)).size;
  return { status: 'SEEDED', project: key, created: keys, recordsWritten, metadataUpdated: toUpgrade.length, upgraded: toUpgrade.map((e) => e.evidenceId), backfilled: toBackfill.map((e) => e.evidenceId), ...plan };
}

// ------------------------------------------------------------------ Gate Guard (workflow validator)
/**
 * May this issue move to Done? Only the Gate Review issue is guarded: it is blocked while the
 * gate is not CLEARED. Any other issue, or a project without a mission, is allowed.
 */
export async function gateGuard(jira, issueKey) {
  const key = normalizeMissionKey(String(issueKey).split('-')[0]);
  const mission = await jira.loadMission(key);
  if (!mission || mission.gateReviewIssue !== issueKey) return { allowed: true };
  const [{ issues }, ridIssues] = await Promise.all([jira.searchEvidenceIssues(key), jira.searchRids(key)]);
  const rids = openRidsForGate(ridIssues.map(normalizeRidIssue), mission.lifecycle && mission.lifecycle.current);
  const gate = evaluateGate(issues.map(normalizeEvidenceIssue), mission.revisions, mission.baseline, rids);
  if (gate.gate === 'CLEARED') return { allowed: true };
  return { allowed: false, message: `Gate Guard: the gate is ${gate.gate} (${gate.accepted}/${gate.total} evidence items valid for ${gate.baseline}). ${explainGate(gate)} Resolve it on the Mission Gate page, or the review board must decide otherwise outside this workflow.` };
}

// ------------------------------------------------------------------ Daily Gate Brief
/** Post at most one brief per mission per day. Returns counts only (safe to log). */
export async function runDailyBrief(jira, { weather, now = new Date() }) {
  const date = now.toISOString().slice(0, 10);
  const result = { missions: 0, posted: 0, skipped: 0 };
  for (const p of await jira.listProjects()) {
    const mission = await jira.loadMission(p.key);
    if (!mission || !mission.gateReviewIssue) continue;
    result.missions += 1;
    if (mission.lastBriefDate === date || (await jira.hasCommentContaining(mission.gateReviewIssue, briefMarker(date)))) { result.skipped += 1; continue; }
    const [{ issues }, ridIssues] = await Promise.all([jira.searchEvidenceIssues(p.key), jira.searchRids(p.key)]);
    const evidence = issues.map(normalizeEvidenceIssue);
    const rids = openRidsForGate(ridIssues.map(normalizeRidIssue), mission.lifecycle && mission.lifecycle.current);
    const gate = evaluateGate(evidence, mission.revisions, mission.baseline, rids);
    const openTasks = evidence.filter((e) => e.reverifyTask && e.status !== 'ACCEPTED').length;
    const brief = buildBrief({ date, gate, previousOpenIds: mission.lastBriefOpenIds, openTasks, weather });
    await jira.addComment(mission.gateReviewIssue, brief.lines);
    await setProjectPropertyOrExplain(jira, p.key, 'missionpulse.mission', { ...mission, lastBriefDate: date, lastBriefOpenIds: brief.openIds });
    result.posted += 1;
  }
  return result;
}

// ------------------------------------------------------------------ Gate Review Pack (Confluence)
/** Everything the pack contains, computed from Jira (shared by the Review Board tab and the publish step). */
export function buildPack(state, weather, nowIsoString = nowIso()) {
  const g = state.gate;
  const rows = g.items.map(row);
  const explanation = explainGate(g);
  const daysToReview = daysUntil(state.mission.reviewDate, Date.parse(nowIsoString));
  const ctx = { mission: state.mission, gate: { ...g, gate: g.gate }, explanation, weather, generatedAt: nowIsoString };
  return {
    title: packTitle(state.mission),
    summary: summaryText(ctx),
    html: buildPackHtml({ ...ctx, rows, revisions: state.mission.revisions, openItems: rows.filter((r) => r.status !== 'ACCEPTED'), daysToReview })
  };
}

export async function listSpaces(confluence) {
  return withMeta(null, { status: 'OK', spaces: await confluence.listSpaces() }, { dataSource: 'Confluence spaces visible to you' });
}

/** Create or update the single pack page in the chosen space. Confirm-first at the UI. */
export async function publishPack(jira, confluence, { missionKey, spaceId, weather, actor }) {
  const s = await loadState(jira, missionKey, true);
  if (s.notConfigured) return NOT_CONFIGURED(s.key);
  if (!spaceId) throw new Error('Choose a Confluence space first.');
  const pack = buildPack(s, weather);
  const existing = await confluence.findPage(spaceId, pack.title);
  const page = existing ? await confluence.updatePage(existing, pack.title, pack.html) : await confluence.createPage(spaceId, pack.title, pack.html);
  await jira.appendAudit(s.key, [auditEntry({ action: 'GATE_REVIEW_PACK_PUBLISHED', actor, object: pack.title, now: nowIso(), details: `${existing ? 'Updated' : 'Created'} Confluence page ${page.id}` })]);
  return withMeta(s.key, { status: existing ? 'UPDATED' : 'CREATED', pageId: page.id, pageUrl: page.url, title: pack.title });
}

// ------------------------------------------------------------------ onboarding: set up YOUR mission
const BATCH = 10;
/** Run fn over items a few at a time (kind to Jira, well inside the function time limit). */
async function inBatches(items, fn) {
  for (let i = 0; i < items.length; i += BATCH) await Promise.all(items.slice(i, i + BATCH).map(fn));
}

/** How many existing issues would be adopted as evidence? (no writes) */
export async function previewAdoption(jira, { missionKey, label, jql }) {
  const key = normalizeMissionKey(missionKey);
  const mission = await jira.loadMission(key);
  const { issues, truncated } = await jira.searchIssues(adoptionJql(key, { label, jql }));
  const existing = mission ? new Set((await jira.searchEvidenceIssues(key)).issues.map((i) => i.key)) : new Set();
  const plan = planAdoption(issues, existing, mission ? mission.baseline : null);
  return { status: 'OK', found: issues.length, willAdopt: plan.adopt.length, alreadyEvidenceOrExcluded: plan.skippedAlready, leftOver: plan.leftOver, truncated,
    examples: issues.slice(0, 5).map((i) => ({ key: i.key, title: i.fields.summary })) };
}

/** Turn matching existing issues into evidence (status MISSING until a human submits). */
async function adoptIssues(jira, { key, mission, label, jql, actor }) {
  const { issues } = await jira.searchIssues(adoptionJql(key, { label, jql }));
  const existing = new Set((await jira.searchEvidenceIssues(key)).issues.map((i) => i.key));
  const plan = planAdoption(issues, existing, mission.baseline);
  await inBatches(plan.adopt, async (a) => {
    await jira.addLabel(a.issueKey, 'mp-evidence');
    await jira.setIssueProperty(a.issueKey, a.property);
  });
  return { adopted: plan.adopt.map((a) => a.issueKey), alreadyEvidenceOrExcluded: plan.skippedAlready, leftOver: plan.leftOver };
}

/**
 * "Create mission": writes the mission property, adopts matching issues as evidence (MISSING),
 * creates ONE Gate Review issue. Never creates evidence of its own.
 */
export async function setupMission(jira, { missionKey, input, actor }) {
  const key = normalizeMissionKey(missionKey);
  if (await jira.loadMission(key)) throw new Error(`Project ${key} already has a mission. Use "Edit mission" on the Review Board tab.`);
  const now = nowIso();
  const mission = buildMissionFromSetup(input, templateByKey(input.template), actor, now);
  await setProjectPropertyOrExplain(jira, key, 'missionpulse.mission', mission);
  const adoption = await adoptIssues(jira, { key, mission, label: input.label, jql: input.jql, actor });
  const issueTypeId = await jira.pickIssueType(key);
  const [gateKey] = await jira.createIssues({ key, issueTypeId, items: [{
    summary: `Gate Review: ${mission.lifecycle.current}`, labels: [GATE_REVIEW_LABEL],
    lines: [`Gate review for ${mission.name}. MissionPulse posts one daily brief here.`, 'Add the MissionPulse Gate Guard validator to this issue\'s transition to Done to stop it closing while the gate is not CLEARED.', 'The review board decides the gate, not MissionPulse.']
  }] });
  await setProjectPropertyOrExplain(jira, key, 'missionpulse.mission', { ...mission, gateReviewIssue: gateKey });
  await jira.appendAudit(key, [auditEntry({ action: 'MISSION_CREATED', actor, object: key, now,
    details: `${mission.name}; baseline ${mission.baseline}; ${adoption.adopted.length} existing issue(s) adopted as evidence (status MISSING).` })]);
  return { status: 'CREATED', project: key, gateReviewIssue: gateKey, adopted: adoption.adopted, leftOver: adoption.leftOver };
}

/** Edit mission basics and/or adopt more issues. Never changes evidence statuses. */
export async function updateMission(jira, { missionKey, input, actor }) {
  const key = normalizeMissionKey(missionKey);
  const mission = await jira.loadMission(key);
  if (!mission) throw new Error(`Project ${key} has no mission yet.`);
  const phases = mission.lifecycle && mission.lifecycle.phases;
  const next = { ...mission };
  if (input.name !== undefined) { if (!String(input.name).trim()) throw new Error('Mission name is required.'); next.name = String(input.name).trim(); }
  if (input.vehicle !== undefined) next.vehicle = String(input.vehicle).trim() || null;
  if (input.reviewDate !== undefined) {
    const d = String(input.reviewDate).trim();
    if (d && Number.isNaN(Date.parse(d))) throw new Error('Next review date must be a valid date (YYYY-MM-DD).');
    next.reviewDate = d || null;
  }
  if (input.currentGate !== undefined && input.currentGate) {
    if (!phases || !phases.includes(input.currentGate)) throw new Error(`Current gate must be one of ${(phases || []).join(', ')}.`);
    next.lifecycle = { ...mission.lifecycle, current: input.currentGate };
  }
  await setProjectPropertyOrExplain(jira, key, 'missionpulse.mission', next);
  let adoption = null;
  if (input.adopt) adoption = await adoptIssues(jira, { key, mission: next, label: input.label, jql: input.jql, actor });
  const changed = ['name', 'vehicle', 'reviewDate'].filter((f) => next[f] !== mission[f]).concat(next.lifecycle !== mission.lifecycle ? ['currentGate'] : []);
  await jira.appendAudit(key, [auditEntry({ action: 'MISSION_EDITED', actor, object: key, now: nowIso(),
    details: `Changed: ${changed.join(', ') || 'nothing'}${adoption ? `; ${adoption.adopted.length} issue(s) adopted as evidence (MISSING)` : ''}` })]);
  return { status: 'UPDATED', changed, adopted: adoption ? adoption.adopted : [], leftOver: adoption ? adoption.leftOver : 0 };
}

/** Edit requirement id / method / subsystem / parameters / radiation window of ONE evidence issue. */
export async function updateEvidenceDetails(jira, { missionKey, issueKey, input, actor }) {
  const s = await loadState(jira, missionKey, true);
  if (s.notConfigured) return NOT_CONFIGURED(s.key);
  const ev = s.evidence.find((e) => e.issueKey === issueKey);
  if (!ev) throw new Error(`${issueKey} is not tracked as evidence.`);
  const plan = planMetaUpdate(ev, input, actor, nowIso());
  if (plan.changed.length === 0) return withMeta(s.key, { status: 'NO_CHANGE' });
  await jira.setIssueProperty(issueKey, plan.property);
  await jira.addComment(issueKey, [`MissionPulse: ${plan.audit[0].details}`]);
  await jira.appendAudit(s.key, plan.audit);
  return withMeta(s.key, { status: 'UPDATED', changed: plan.changed });
}

// ------------------------------------------------------------------ RIDs
/** Raise a RID: a Jira issue labelled RID, tied to the CURRENT gate. Only people close it, in Jira. */
export async function raiseRid(jira, { missionKey, input, actor }) {
  const s = await loadState(jira, missionKey, true);
  if (s.notConfigured) return NOT_CONFIGURED(s.key);
  const rid = validateRid(input);
  const gateName = s.mission.lifecycle ? s.mission.lifecycle.current : null;
  const issueTypeId = await jira.pickIssueType(s.key);
  const [issueKey] = await jira.createIssues({ key: s.key, issueTypeId, items: [{
    summary: `RID: ${rid.title}`, labels: [RID_LABEL, ...(s.mission.sample ? ['SAMPLE'] : [])],
    lines: [`Severity: ${rid.severity}`, `Gate: ${gateName || 'n/a'}`, `Raised via MissionPulse by account ${actor}`, rid.description || '(no description)',
      'This RID is closed by people in Jira. MissionPulse only reads its status; it stays a gate blocker while open.']
  }] });
  await jira.setIssueProperty(issueKey, { severity: rid.severity, gate: gateName, raisedBy: actor, raisedAt: nowIso(), dueDate: rid.dueDate }, RID_PROP);
  // Owner = the Jira assignee. If Jira refuses (user not assignable here) the RID still exists, unassigned.
  let ownerAssigned = false;
  if (input.ownerAccountId) {
    try { await jira.assignIssue(issueKey, input.ownerAccountId); ownerAssigned = true; } catch (e) { if (!(e.status === 400 || e.status === 403)) throw e; }
  }
  await jira.appendAudit(s.key, [auditEntry({ action: 'RID_RAISED', actor, object: issueKey, now: nowIso(),
    details: `${rid.severity} RID for ${gateName || 'the gate'}${rid.dueDate ? `, due ${rid.dueDate}` : ''}: ${rid.title}` })]);
  return withMeta(s.key, { status: 'RAISED', rid: issueKey, gate: gateName, dueDate: rid.dueDate, ownerAssigned });
}

// ------------------------------------------------------------------ Agent tools: analyse, draft (read only, nothing recorded)
/** The proposal a tool should talk about: the one asked for, else the only/first pending one. */
const pickProposal = (s, revisionId) => {
  const all = pendingProposals(s.evidence, s.mission);
  return revisionId ? all.find((p) => p.revisionId === revisionId) : all[0];
};
const NO_PROPOSAL = (s, revisionId) => withMeta(s.key, {
  status: 'NO_PROPOSED_REVISION',
  message: revisionId ? `${revisionId} is not a PROPOSED revision. Proposed now: ${pendingProposals(s.evidence, s.mission).map((p) => p.revisionId).join(', ') || 'none'}.` : 'No revision is PROPOSED right now.'
});

/**
 * ANALYSE: what would the gate look like if a PROPOSED revision were activated? Runs the same pure planner the
 * "Approve & activate" button uses, then throws the plan away. Nothing is written.
 */
export async function whatIfActivation(jira, missionInput, revisionId) {
  const s = await loadState(jira, missionInput);
  if (s.notConfigured) return NOT_CONFIGURED(s.key);
  const p = pickProposal(s, revisionId);
  if (!p) return NO_PROPOSAL(s, revisionId);
  const plan = planActivation({ mission: { ...s.mission, key: s.key }, evidence: s.evidence, revisionId: p.revisionId, actor: 'what-if', now: nowIso(), openRids: s.rids });
  const before = new Map(s.gate.items.map((i) => [i.evidenceId, i.effectiveStatus]));
  const changes = plan.gateAfter.items.filter((i) => before.get(i.evidenceId) !== i.effectiveStatus)
    .map((i) => ({ evidenceId: i.evidenceId, jiraLink: `/browse/${i.issueKey}`, from: before.get(i.evidenceId), to: i.effectiveStatus }));
  return withMeta(s.key, {
    status: 'WHAT_IF', nothingSaved: true, revisionId: p.revisionId, activeBaselineNow: s.mission.baseline,
    gateNow: s.gate.gate, gateIfActivated: plan.gateAfter.gate, countsNow: s.gate.counts, countsIfActivated: plan.gateAfter.counts,
    itemsThatWouldChange: changes, awaitingAssessment: p.awaitingImpactAssessment, openRidsBlocking: s.rids.length,
    explanationIfActivated: explainGate(plan.gateAfter),
    note: 'PREVIEW ONLY. Nothing was activated or saved. A project admin activates a revision on the Mission Gate page; engineers record impact dispositions first.'
  });
}

/** ANALYSE: ranked open points for the review board. Facts and questions only. */
export async function getBoardQuestions(jira, missionInput) {
  const s = await loadState(jira, missionInput);
  if (s.notConfigured) return NOT_CONFIGURED(s.key);
  const questions = boardQuestions({ gate: s.gate, rids: s.rids, gaps: traceabilityGaps(s.gate.items, s.mission), proposals: pendingProposals(s.evidence, s.mission) });
  return withMeta(s.key, { gateStatus: s.gate.gate, questionCount: questions.length, questions, note: 'Ranked, deterministic questions for the board. MissionPulse asks; the board decides.' });
}

/** ANALYSE + DRAFT: reminder text per owner of overdue RIDs. Nothing is sent. */
export async function getRidReminderDrafts(jira, missionInput) {
  const s = await loadState(jira, missionInput);
  if (s.notConfigured) return NOT_CONFIGURED(s.key);
  const drafts = ridReminderDrafts(s.rids, { gateName: s.mission.lifecycle ? s.mission.lifecycle.current : null });
  return withMeta(s.key, { overdueDrafts: drafts, draftCount: drafts.length, note: 'DRAFT TEXT ONLY. MissionPulse sent nothing and recorded nothing; copy it or send it yourself.' });
}

/** DRAFT: a starting rationale per affected item. Never a disposition. */
export async function getRationaleSuggestions(jira, missionInput, revisionId) {
  const s = await loadState(jira, missionInput);
  if (s.notConfigured) return NOT_CONFIGURED(s.key);
  const board = impactBoard(s.evidence, s.mission);
  const target = revisionId ? board.find((b) => b.revisionId === revisionId) : (board.find((b) => b.state === 'PROPOSED' && b.rows.length) || board.find((b) => b.rows.some((r) => !r.disposition)));
  if (!target) return withMeta(s.key, { status: 'NOTHING_TO_ASSESS', message: revisionId ? `${revisionId} is not registered or affects no evidence.` : 'No revision has items awaiting impact assessment.' });
  const revision = s.mission.revisions.find((r) => r.id === target.revisionId);
  const rows = target.rows.filter((r) => !r.disposition);
  return withMeta(s.key, {
    status: 'DRAFT', label: SUGGESTION_LABEL, revisionId: target.revisionId, revisionState: target.state, suggestions: rows.map((r) => rationaleSuggestion(r, revision)),
    note: 'Nothing was recorded. An engineer decides REVERIFY_REQUIRED or NO_IMPACT (with their own rationale) on the Mission Gate page.'
  });
}

/** DRAFT: board minutes with blank decision lines. */
export async function getBoardMinutesDraft(jira, missionInput, env) {
  const s = await loadState(jira, missionInput);
  if (s.notConfigured) return NOT_CONFIGURED(s.key);
  const weather = env && env.load ? (await env.load()).weather : null;
  return withMeta(s.key, {
    status: 'DRAFT',
    minutes: boardMinutesDraft({ mission: s.mission, gate: s.gate, rids: s.rids, gaps: traceabilityGaps(s.gate.items, s.mission), proposals: pendingProposals(s.evidence, s.mission), weather, generatedAt: nowIso() }),
    note: 'DRAFT TEXT ONLY. Nothing was recorded or published. The decision lines are blank on purpose.'
  });
}

// ------------------------------------------------------------------ Agent tools: confirm-first writes
const WRITE_TTL_MS = 15 * 60 * 1000;
const writePlanProp = (tool) => `missionpulse.plan.${tool}`;

/**
 * The shared two-step for the agent's write tools (the older create-reverification-tasks has its own copy of this idea).
 *   1. No token: store the plan server-side on the Gate Review issue and return it with a one-time token. NOTHING is written.
 *   2. With the token: check it, run `execute()` once, remember the result. A second call returns the stored result.
 * The token belongs to the person who asked for the plan (`actor`) and to this exact input (`fingerprint`). It expires after 15 min.
 */
async function confirmFirst(jira, s, { tool, actor, fingerprint, preview, token, execute, env = {} }) {
  if (!actor || actor === 'unknown') throw new RuleError('NO_ACTOR', 'Cannot identify you', 'MissionPulse could not tell which user is asking, so it will not write anything. Open the agent from Jira while signed in and try again.');
  const gateKey = s.mission.gateReviewIssue;
  if (!gateKey) throw new Error('This mission has no Gate Review issue to hold the confirmation plan. Use "Edit mission" or reload the sample, then try again.');
  const now = env.now ? env.now() : Date.now();
  const prop = writePlanProp(tool);
  if (!token) {
    const record = { token: (env.newToken || (() => globalThis.crypto.randomUUID()))(), tool, fingerprint, createdBy: actor, createdAt: new Date(now).toISOString(), expiresAt: new Date(now + WRITE_TTL_MS).toISOString(), executedAt: null, result: null };
    await jira.setIssueProperty(gateKey, record, prop);
    return withMeta(s.key, { status: 'CONFIRMATION_REQUIRED', dryRun: true, nothingWritten: true, ...preview, confirmationToken: record.token, expiresAt: record.expiresAt,
      message: 'Nothing has been written. Show the user this plan and ask them to confirm. Only after an explicit yes call this tool again with the same inputs plus confirmationToken. The token expires in 15 minutes and works once.' });
  }
  const stored = await jira.getIssueProperty(gateKey, prop);
  if (!stored || stored.token !== token || stored.createdBy !== actor) return withMeta(s.key, { status: 'INVALID_CONFIRMATION_TOKEN', message: 'This token is not the current plan for you. Run the dry run again (call without a token) and show the user the new plan.' });
  if (stored.executedAt) return withMeta(s.key, { status: 'ALREADY_EXECUTED', executedAt: stored.executedAt, result: stored.result, message: 'This plan was already executed. Nothing new was written.' });
  if (now > Date.parse(stored.expiresAt)) return withMeta(s.key, { status: 'CONFIRMATION_EXPIRED', message: 'The token expired. Run the dry run again.' });
  if (stored.fingerprint !== fingerprint) return withMeta(s.key, { status: 'PLAN_CHANGED', message: 'The inputs differ from the plan the user saw. Run the dry run again with the new inputs.' });
  const result = await execute();
  // Remember the result BEFORE anything optional, so a retry returns it instead of writing twice.
  await jira.setIssueProperty(gateKey, { ...stored, executedAt: new Date(now).toISOString(), result }, prop);
  return withMeta(s.key, { status: 'DONE', ...result });
}

/** Admin check for the dry run, so nobody confirms a plan Jira would refuse. null = unknown (the write itself still enforces it). */
async function requireAdmin(jira, key) {
  if (jira.hasPermission && (await jira.hasPermission(key, 'ADMINISTER_PROJECTS')) === false) throw new RuleError('NO_PERMISSION', 'No permission', ADMIN_HINT(key));
}

/** WRITE (confirm-first): propose a revision from pasted text. Creates a PROPOSED revision only; never activates, never assesses. */
export async function proposeRevisionFromText(jira, { missionKey, revisionId, summary, changesText, confirmationToken, actor, env }) {
  const s = await loadState(jira, missionKey);
  if (s.notConfigured) return NOT_CONFIGURED(s.key);
  const id = String(revisionId || '').trim();
  if (!id) throw new RuleError('INPUT_REQUIRED', 'Revision id needed', 'Say which revision to propose, for example ICD-POWER-005, and the changed parameters as "parameter: old -> new".');
  const text = String(changesText || '').replace(/;/g, '\n');
  // Idempotent: a revision with this id already exists (maybe from an earlier confirmed plan), so there is nothing to confirm.
  const existing = s.mission.revisions.find((r) => r.id === id);
  if (existing) return withMeta(s.key, { status: 'ALREADY_REGISTERED', revisionId: id, revisionState: revisionState(s.mission, existing), message: `${id} is already registered (${revisionState(s.mission, existing)}). Nothing was written.` });
  const preview = await proposeRevision(jira, { missionKey: s.key, revisionId: id, summary, changesText: text, actor, dryRun: true });
  await requireAdmin(jira, s.key);
  // Warnings only (D-033): overlapping pending proposals and a "from" value that disagrees with the baseline. Neither blocks confirming.
  const overlaps = overlappingProposals(s.mission, preview.changes, id);
  const fromWarnings = fromValueWarnings(s.mission, preview.changes);
  const warnings = [
    ...overlaps.map((o) => `OVERLAP: ${o.parameter} is already changed by ${o.revisions.map((r) => `${r.revisionId} (${r.from || '?'} -> ${r.to})`).join(', ')}. Pending proposals that change the same parameter conflict; the board must choose the order.`),
    ...fromWarnings.map((w) => `FROM VALUE: ${w.message}`)
  ];
  const slim = { revisionId: id, summary: summary || '', changes: preview.changes, activeBaseline: preview.activeBaseline, willNeedImpactAssessment: preview.needAssessment,
    affected: preview.impact.affected.map((a) => ({ evidenceId: a.evidenceId, jiraLink: `/browse/${a.issueKey}`, subsystem: a.subsystem, changedParameters: a.matchedParameters })),
    ...(warnings.length ? { warning: `${warnings.length} warning(s). Show them to the user; they do not block the confirmation.`, warnings, overlappingProposals: overlaps, fromValueWarnings: fromWarnings } : {}),
    willDo: `Create ${id} as PROPOSED, comment on ${preview.needAssessment} affected evidence issue(s) and write an audit entry. The active baseline and every evidence status stay unchanged.` };
  return confirmFirst(jira, s, { tool: 'propose-revision', actor, fingerprint: `${id}|${text.trim()}|${summary || ''}`, preview: slim, token: confirmationToken, env,
    execute: async () => {
      const r = await proposeRevision(jira, { missionKey: s.key, revisionId: id, summary, changesText: text, actor });
      return { revisionId: id, outcome: r.status, needAssessment: r.needAssessment, note: r.note };
    } });
}

/** WRITE (confirm-first): raise a RID for one traceability gap of one evidence item. The RID blocks the gate until a person closes it in Jira. */
export async function createRidForGap(jira, { missionKey, evidenceId, gap, severity, dueDate, confirmationToken, actor, env }) {
  const s = await loadState(jira, missionKey);
  if (s.notConfigured) return NOT_CONFIGURED(s.key);
  const ev = s.gate.items.find((i) => i.evidenceId === String(evidenceId || '').trim());
  if (!ev) throw new RuleError('EVIDENCE_NOT_FOUND', 'Evidence not found', `Evidence ${evidenceId || '(none given)'} is not tracked in ${s.key}.`);
  const flagged = traceabilityGaps([ev], s.mission).map((g) => g.gap);
  if (flagged.length === 0) throw new RuleError('NO_GAP', 'No traceability gap', `${ev.evidenceId} has no traceability gap right now, so there is nothing to raise a RID for.`);
  const code = gap ? String(gap).trim().toUpperCase() : (flagged.length === 1 ? flagged[0] : null);
  if (!code || !flagged.includes(code)) throw new RuleError('GAP_UNCLEAR', 'Which gap?', `${ev.evidenceId} has these gaps: ${flagged.join(', ')}. Say which one the RID is for.`);
  const sev = severity ? String(severity).trim() : 'Major';
  const input = { title: `Traceability gap ${code} on ${ev.evidenceId}`, description: `${GAP_TEXT[code]} Evidence ${ev.evidenceId} (${ev.issueKey}).`, severity: sev, dueDate, ownerAccountId: ev.assignee ? ev.assignee.accountId : undefined };
  const valid = validateRid(input); // same validation as the page; throws a clear message
  const dup = s.allRids.find((r) => !r.done && r.summary === `RID: ${valid.title}`);
  if (dup) return withMeta(s.key, { status: 'ALREADY_EXISTS', rid: dup.key, jiraLink: `/browse/${dup.key}`, message: `An open RID for this gap already exists (${dup.key}). Nothing to create.` });
  const gateName = s.mission.lifecycle ? s.mission.lifecycle.current : null;
  const plan = { willCreate: { title: `RID: ${valid.title}`, severity: valid.severity, gate: gateName, dueDate: valid.dueDate, owner: ev.assignee ? ev.assignee.displayName : 'Unassigned', forEvidence: ev.evidenceId },
    warning: `An open RID blocks the ${gateName || 'current'} gate until a person closes it in Jira. MissionPulse never closes RIDs.` };
  return confirmFirst(jira, s, { tool: 'create-rid-for-gap', actor, fingerprint: `${ev.evidenceId}|${code}|${valid.severity}|${valid.dueDate || ''}`, preview: plan, token: confirmationToken, env,
    execute: async () => {
      const r = await raiseRid(jira, { missionKey: s.key, input, actor });
      return { rid: r.rid, jiraLink: `/browse/${r.rid}`, gate: r.gate, ownerAssigned: r.ownerAssigned };
    } });
}

/** WRITE (confirm-first): add a comment to an evidence issue, as the user. A comment changes no status and decides nothing. */
export async function commentOnEvidenceIssue(jira, { missionKey, evidenceId, comment, confirmationToken, actor, env }) {
  const s = await loadState(jira, missionKey);
  if (s.notConfigured) return NOT_CONFIGURED(s.key);
  const ev = s.evidence.find((e) => e.evidenceId === String(evidenceId || '').trim());
  if (!ev) throw new RuleError('EVIDENCE_NOT_FOUND', 'Evidence not found', `Evidence ${evidenceId || '(none given)'} is not tracked in ${s.key}.`);
  const text = String(comment || '').trim();
  if (!text) throw new RuleError('INPUT_REQUIRED', 'Comment needed', 'Say what the comment should say.');
  if (text.length > 1000) throw new RuleError('COMMENT_TOO_LONG', 'Comment too long', 'A comment is limited to 1000 characters.');
  const lines = ['MissionPulse (added via the agent at the user\'s request):', text];
  return confirmFirst(jira, s, { tool: 'comment-on-evidence', actor, fingerprint: `${ev.evidenceId}|${text}`, token: confirmationToken, env,
    preview: { willComment: { onEvidence: ev.evidenceId, jiraLink: `/browse/${ev.issueKey}`, text: lines.join(' ') }, note: 'Posted as you. A comment changes no evidence status and decides nothing.' },
    execute: async () => {
      try { await jira.addComment(ev.issueKey, lines); } catch (e) {
        if (e.status === 403) throw new RuleError('NO_PERMISSION', 'No permission', `You are not allowed to comment on ${ev.issueKey}.`);
        throw e;
      }
      await jira.appendAudit(s.key, [auditEntry({ action: 'EVIDENCE_COMMENTED', actor, object: ev.evidenceId, now: nowIso(), details: `Comment added to ${ev.issueKey} via the agent: ${text.slice(0, 120)}` })]);
      return { onEvidence: ev.evidenceId, jiraLink: `/browse/${ev.issueKey}` };
    } });
}

export { EVIDENCE_PROP };
