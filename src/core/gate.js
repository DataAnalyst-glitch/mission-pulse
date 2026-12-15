/**
 * MissionPulse core logic - PURE functions only (no Jira, no network, no clock
 * unless passed in). Everything the gate "decides" lives here so it is
 * deterministic and unit-tested. No AI is involved in any decision.
 *
 * Core idea:
 *   A closed Jira task is NOT verified evidence. A gate clears only when
 *   evidence is ACCEPTED (by a human) AND still valid for the current
 *   interface (ICD) revision.
 */

/**
 * An EXPECTED business-rule refusal (role separation, missing rationale, awaiting impact assessment, no permission ...).
 * It is not a bug: the person simply has to do something else first. `safe()` (src/errors.js) turns it into
 * { status: 'REFUSED', code, title, message } so the page shows a calm warning, not a red "Something went wrong".
 * Real failures (Jira down, bad input we did not expect) stay plain Errors and keep the error style.
 */
export class RuleError extends Error {
  constructor(code, title, message) {
    super(message);
    this.name = 'RuleError';
    this.code = code;
    this.title = title;
  }
}

/** Allowed values of the `status` field of the missionpulse.evidence issue property. */
export const EVIDENCE_STATUSES = ['MISSING', 'SUBMITTED', 'ACCEPTED', 'REJECTED', 'REVERIFY'];

/**
 * Statuses the gate reports. IMPACT_ASSESSMENT_REQUIRED is DERIVED, never stored: accepted/submitted
 * evidence that a revision touches has to be assessed by an engineer before anyone says "re-verify".
 */
export const EFFECTIVE_STATUSES = [...EVIDENCE_STATUSES, 'IMPACT_ASSESSMENT_REQUIRED'];

/** What an engineer can decide about one evidence item for one revision. */
export const DISPOSITIONS = ['REVERIFY_REQUIRED', 'NO_IMPACT'];

/** ICD revision (baseline) states. Old records without a state are read as ACTIVE (current) or SUPERSEDED. */
export const BASELINE_STATES = ['PROPOSED', 'ACTIVE', 'SUPERSEDED'];
export const revisionState = (mission, rev) => rev.state || (rev.id === mission.baseline ? 'ACTIVE' : 'SUPERSEDED');
/** A proposed revision does not change the active baseline, so it never makes evidence stale. */
const inForce = (rev) => rev.state !== 'PROPOSED';

/** Statuses that count as "was verified against an older revision" when a new revision arrives. */
const VERIFIED_STATUSES = ['ACCEPTED', 'SUBMITTED'];

/** Jira project keys are upper-case letters/digits/underscore. Validating also prevents JQL injection. */
export function normalizeMissionKey(input) {
  const key = String(input || 'PEGASUS').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]{1,9}$/.test(key)) {
    throw new Error(`"${input}" is not a valid Jira project key (e.g. PEGASUS).`);
  }
  return key;
}

/** Lower-case + trim so "Sensor.FOV " matches "sensor.fov". */
const norm = (s) => String(s || '').trim().toLowerCase();

/**
 * Turn one Jira issue (as returned by the search API, with the
 * `missionpulse.evidence` property included) into a flat evidence record.
 * An issue that carries the evidence label but NO property is treated as
 * MISSING evidence: someone required it, nobody has submitted anything.
 */
export function normalizeEvidenceIssue(issue) {
  const f = issue.fields || {};
  const rawProp = issue.properties && issue.properties['missionpulse.evidence'];
  const prop = rawProp && rawProp.value !== undefined && rawProp.key ? rawProp.value : rawProp || null;
  const status = prop && EVIDENCE_STATUSES.includes(prop.status) ? prop.status : 'MISSING';
  return {
    issueKey: issue.key,
    summary: f.summary || '',
    jiraStatus: f.status ? f.status.name : null,
    // statusCategory "done" = the Jira task is closed. This is NOT evidence acceptance.
    jiraDone: !!(f.status && f.status.statusCategory && f.status.statusCategory.key === 'done'),
    assignee: f.assignee ? { accountId: f.assignee.accountId, displayName: f.assignee.displayName } : null,
    components: (f.components || []).map((c) => c.name),
    evidenceId: (prop && prop.evidenceId) || issue.key,
    status,
    revision: (prop && prop.revision) || null,
    parameters: Array.isArray(prop && prop.parameters) ? prop.parameters : [],
    reason: (prop && prop.reason) || null,
    reverifyTask: (prop && prop.reverifyTask) || null,
    // Optional engineering metadata (shown in the Evidence Matrix; absent on older records)
    requirementId: (prop && prop.requirementId) || null,
    method: (prop && prop.method) || null,
    subsystem: (prop && prop.subsystem) || null,
    radiationSensitive: !!(prop && prop.radiationSensitive),
    testWindow: (prop && prop.testWindow) || null,
    // Change control: per-revision impact dispositions, the acceptance record, who submitted.
    dispositions: (prop && prop.dispositions && typeof prop.dispositions === 'object') ? prop.dispositions : {},
    acceptance: (prop && prop.acceptance) || null,
    submittedBy: (prop && prop.submittedBy) || null,
    // Set only when a human moved the item through a review step; a pre-accepted sample item never has it.
    previousStatus: (prop && prop.previousStatus) || null,
    // Jira labels (e.g. SAMPLE). Used to recognise fictional sample issues, never to decide a gate.
    labels: Array.isArray(f.labels) ? f.labels : [],
    hasProperty: !!prop
  };
}

/** Verification methods used in the matrix. */
export const METHODS = ['Test', 'Analysis', 'Inspection', 'Demonstration'];

/**
 * Build the issue-property value from a normalized evidence record, preserving ALL
 * fields (including the optional metadata). Every write goes through here so a status
 * change can never accidentally drop the requirement id, method, subsystem, etc.
 */
export function propertyFrom(e, overrides = {}) {
  return {
    evidenceId: e.evidenceId, status: e.status, revision: e.revision, parameters: e.parameters,
    reason: e.reason, reverifyTask: e.reverifyTask,
    requirementId: e.requirementId, method: e.method, subsystem: e.subsystem,
    radiationSensitive: e.radiationSensitive, testWindow: e.testWindow,
    dispositions: e.dispositions || {}, acceptance: e.acceptance || null, submittedBy: e.submittedBy || null,
    previousStatus: e.previousStatus || null,
    ...overrides
  };
}

/**
 * Has any revision registered AFTER the one this evidence was verified against
 * changed a parameter the evidence covers?
 * - Evidence without a declared parameter list is treated conservatively:
 *   ANY later revision makes it stale.
 * - Evidence verified against a revision we never registered is stale
 *   ("we cannot prove what it was verified against").
 */
export function staleness(evidence, allRevisions) {
  const revisions = allRevisions.filter(inForce);
  const idx = revisions.findIndex((r) => r.id === evidence.revision);
  if (idx < 0) {
    return { stale: true, reason: `verified against unregistered revision "${evidence.revision}"`, byRevisions: [], parameters: [] };
  }
  const covered = new Set(evidence.parameters.map(norm));
  const byRevisions = [];
  const parameters = new Set();
  for (const rev of revisions.slice(idx + 1)) {
    const hits = rev.changes.map((c) => c.parameter).filter((p) => covered.size === 0 || covered.has(norm(p)));
    if (hits.length > 0) {
      byRevisions.push(rev.id);
      hits.forEach((p) => parameters.add(p));
    }
  }
  return {
    stale: byRevisions.length > 0,
    reason: byRevisions.length > 0 ? `${[...parameters].join(', ')} changed in ${byRevisions.join(', ')}` : null,
    byRevisions,
    parameters: [...parameters]
  };
}

/**
 * The status the gate actually uses.
 * ACCEPTED/SUBMITTED evidence that a later revision touches is NOT automatically "re-verify":
 *   - no disposition yet for a touching revision -> IMPACT_ASSESSMENT_REQUIRED
 *   - an engineer said REVERIFY_REQUIRED          -> REVERIFY
 *   - every touching revision is NO_IMPACT        -> keeps its own status (valid, with a recorded rationale)
 * Evidence verified against an unregistered revision stays REVERIFY (nothing to assess against).
 */
export function effectiveStatus(evidence, revisions) {
  if (evidence.status !== 'ACCEPTED' && evidence.status !== 'SUBMITTED') return { status: evidence.status, staleness: null, assessment: null };
  const s = staleness(evidence, revisions);
  if (!s.stale) return { status: evidence.status, staleness: null, assessment: null };
  if (s.byRevisions.length === 0) return { status: 'REVERIFY', staleness: s, assessment: null };
  const dispo = (id) => (evidence.dispositions || {})[id];
  const pending = s.byRevisions.filter((id) => !dispo(id));
  const reverify = s.byRevisions.filter((id) => dispo(id) && dispo(id).decision === 'REVERIFY_REQUIRED');
  const noImpact = s.byRevisions.filter((id) => dispo(id) && dispo(id).decision === 'NO_IMPACT');
  const assessment = { pending, reverify, noImpact };
  if (reverify.length > 0) return { status: 'REVERIFY', staleness: s, assessment };
  if (pending.length > 0) return { status: 'IMPACT_ASSESSMENT_REQUIRED', staleness: s, assessment };
  return { status: evidence.status, staleness: null, assessment }; // all NO_IMPACT: still valid
}

/**
 * Evaluate the gate for a mission. BLOCKED unless EVERY evidence item is
 * ACCEPTED and valid for the current revision. A mission with no evidence at
 * all is NOT_CONFIGURED (we refuse to say CLEARED about nothing).
 */
export function evaluateGate(evidence, revisions, baseline, openRids = []) {
  const items = evidence.map((e) => {
    const eff = effectiveStatus(e, revisions);
    const item = { ...e, effectiveStatus: eff.status, staleness: eff.staleness, assessment: eff.assessment };
    // Why does (or doesn't) this item count for the active baseline? Shown in the Revision column and in the tools.
    item.validity = revisionValidity(item, revisions, baseline);
    return item;
  });
  const counts = Object.fromEntries(EFFECTIVE_STATUSES.map((s) => [s, 0]));
  items.forEach((i) => { counts[i.effectiveStatus] += 1; });
  const total = items.length;
  const accepted = counts.ACCEPTED;
  const open = items.filter((i) => i.effectiveStatus !== 'ACCEPTED');
  // The gate clears only if ALL evidence is valid AND no RID for the current gate is open.
  let gate = 'BLOCKED';
  if (total === 0) gate = 'NOT_CONFIGURED';
  else if (open.length === 0 && openRids.length === 0) gate = 'CLEARED';
  return {
    gate,
    openRids,
    baseline: baseline || null,
    total,
    accepted,
    counts,
    completeness: total === 0 ? 0 : Math.round((accepted / total) * 100),
    openItems: open,
    items,
    // Tasks closed in Jira whose evidence is NOT valid: "closed is not verified".
    closedButUnverified: open.filter((i) => i.jiraDone).map((i) => i.issueKey)
  };
}

/** Deterministic risk level from the number of open (non-accepted) evidence items. */
export function riskLevel(openCount) {
  if (openCount >= 3) return 'CRITICAL';
  if (openCount === 2) return 'HIGH';
  if (openCount === 1) return 'MEDIUM';
  return 'LOW';
}

/**
 * Parse the register-revision form text. One change per line:
 *   sensor.fov: 60 deg -> 75 deg
 * ("→" is accepted too; "from" may be empty for a newly ADDED parameter).
 */
export function parseChanges(text) {
  const changes = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const colon = line.indexOf(':');
    if (colon < 1) throw new Error(`Cannot read "${line}". Use "parameter: old -> new".`);
    const parameter = line.slice(0, colon).trim();
    const rest = line.slice(colon + 1);
    const parts = rest.split(/->|→/);
    if (parts.length > 2) throw new Error(`Too many arrows in "${line}".`);
    const from = parts.length === 2 ? parts[0].trim() : '';
    const to = (parts.length === 2 ? parts[1] : parts[0]).trim();
    if (!to) throw new Error(`Missing new value in "${line}".`);
    changes.push({ parameter, from: from || null, to });
  }
  return changes;
}

/**
 * Which evidence is affected by a revision? Works for a revision that is not
 * registered yet (preview) and for one already registered (read-only lookup).
 * Only evidence that was verified against an OLDER revision and covers a
 * changed parameter is affected.
 */
export function computeImpact(evidence, revisions, revision) {
  const known = revisions.some((r) => r.id === revision.id);
  const all = known ? revisions : [...revisions, revision];
  const targetIdx = all.findIndex((r) => r.id === revision.id);
  const changed = new Set(revision.changes.map((c) => norm(c.parameter)));
  const affected = [];
  const unaffected = [];
  for (const e of evidence) {
    const evIdx = all.findIndex((r) => r.id === e.revision);
    const relevant = ['ACCEPTED', 'SUBMITTED', 'REVERIFY'].includes(e.status) && evIdx >= 0 && evIdx < targetIdx;
    const covered = e.parameters.map(norm);
    const matched = revision.changes.map((c) => c.parameter).filter((p) => covered.length === 0 || covered.includes(norm(p)));
    if (relevant && changed.size > 0 && matched.length > 0) {
      affected.push({
        evidenceId: e.evidenceId, issueKey: e.issueKey, title: e.summary,
        currentStatus: e.status, verifiedAgainst: e.revision, matchedParameters: matched,
        assignee: e.assignee, components: e.components,
        alreadyReverify: e.status === 'REVERIFY',
        disposition: (e.dispositions || {})[revision.id] || null,
        reason: `Verified against ${e.revision}; ${matched.join(', ')} changed in ${revision.id}`
      });
    } else {
      unaffected.push({ evidenceId: e.evidenceId, issueKey: e.issueKey, status: e.status, verifiedAgainst: e.revision });
    }
  }
  return { revisionId: revision.id, affected, unaffected };
}

/** Append an entry and keep the audit log small enough for a Jira property (32 KB limit). */
export const AUDIT_LIMIT = 120;
export function appendAudit(log, entries) {
  return [...(log || []), ...entries].slice(-AUDIT_LIMIT);
}

export function auditEntry({ action, actor, object, details, now }) {
  return { at: now, action, actor: actor || 'unknown', object: object || null, details: details || '' };
}

/**
 * Plan PROPOSING a new ICD revision (e.g. from a supplier). PURE.
 * The active baseline does NOT change and no evidence is touched: the revision is stored as PROPOSED with
 * a record of what it affects, so engineers can record dispositions before anyone activates it.
 * Idempotent: proposing the same id twice returns ALREADY_REGISTERED and writes nothing.
 */
export function planProposal({ mission, evidence, revisionId, summary, changes, actor, now }) {
  const id = String(revisionId || '').trim();
  if (!id) throw new Error('Revision id is required (e.g. ICD-POWER-004).');
  if (!Array.isArray(changes) || changes.length === 0) throw new Error('At least one changed parameter is required.');
  const existing = mission.revisions.find((r) => r.id === id);
  if (existing) {
    return { outcome: 'ALREADY_REGISTERED', mission, revision: existing, impact: computeImpact(evidence, mission.revisions, existing), audit: [] };
  }
  const revision = { id, summary: summary || '', changes, state: 'PROPOSED', proposedAt: now, proposedBy: actor, registeredAt: now, registeredBy: actor };
  const impact = computeImpact(evidence, mission.revisions, revision);
  // Remember WHAT this revision affects, at the moment it was proposed (statuses change later; the record must not).
  revision.impact = { evidenceIds: impact.affected.map((a) => a.evidenceId), count: impact.affected.length };
  const updatedMission = { ...mission, revisions: [...mission.revisions, revision] };
  const audit = [auditEntry({ action: 'REVISION_PROPOSED', actor, object: id, now,
    details: `${changes.length} parameter change(s): ${changes.map((c) => c.parameter).join(', ')}. ${impact.affected.length} evidence item(s) need an impact assessment. Active baseline unchanged (${mission.baseline}).` })];
  return { outcome: 'PROPOSED', mission: updatedMission, revision, impact, audit };
}

/**
 * Plan "Approve & activate" for a PROPOSED revision. PURE.
 * The previous ACTIVE revision becomes SUPERSEDED. Evidence is not written: from now on items that the
 * revision touches and nobody assessed are IMPACT_ASSESSMENT_REQUIRED, which blocks the gate.
 */
export function planActivation({ mission, evidence, revisionId, actor, now, openRids = [] }) {
  const rev = mission.revisions.find((r) => r.id === revisionId);
  if (!rev) throw new Error(`Revision ${revisionId} is not registered.`);
  if (revisionState(mission, rev) !== 'PROPOSED') throw new RuleError('NOT_PROPOSED', 'Cannot activate', `Revision ${revisionId} is ${revisionState(mission, rev)}, not PROPOSED, so it cannot be activated.`);
  const previous = mission.baseline;
  // The activated revision becomes the newest in force: move it to the end so "older/newer" stays true.
  const others = mission.revisions.filter((r) => r.id !== revisionId).map((r) => (r.id === previous ? { ...r, state: 'SUPERSEDED' } : r));
  const activated = { ...rev, state: 'ACTIVE', activatedAt: now, activatedBy: actor };
  const updatedMission = { ...mission, baseline: revisionId, revisions: [...others, activated] };
  const after = evaluateGate(evidence, updatedMission.revisions, revisionId, openRids);
  const audit = [
    auditEntry({ action: 'REVISION_ACTIVATED', actor, object: revisionId, now, details: `${revisionId} is now ACTIVE; ${previous} is SUPERSEDED.` }),
    auditEntry({ action: 'GATE_EVALUATED', actor: 'MissionPulse (deterministic rules)', object: mission.key || 'gate', now,
      details: `Gate ${after.gate}: ${after.accepted}/${after.total} evidence valid for ${revisionId}; ${after.counts.IMPACT_ASSESSMENT_REQUIRED} awaiting impact assessment.` })
  ];
  return { mission: updatedMission, gateAfter: after, audit };
}

/** True when the revision could affect this evidence (it covers a changed parameter and is older than the revision). */
function isAffectedBy(evidence, revisions, revision) {
  return computeImpact([evidence], revisions, revision).affected.length > 0;
}

/**
 * Plan recording an impact DISPOSITION by an engineer for one evidence item and one revision. PURE.
 * NO_IMPACT needs a real engineering rationale. The disposition is stored on the evidence (keyed by revision)
 * and audit-logged with who and when. It never accepts evidence.
 */
export function planDisposition({ evidence, revisions, revisionId, decision, rationale, actor, now }) {
  if (!DISPOSITIONS.includes(decision)) throw new Error(`Disposition must be one of ${DISPOSITIONS.join(', ')}.`);
  const revision = revisions.find((r) => r.id === revisionId);
  if (!revision) throw new Error(`Revision ${revisionId} is not registered.`);
  if (!isAffectedBy(evidence, revisions, revision)) throw new RuleError('NOT_AFFECTED', 'No disposition needed', `${evidence.evidenceId} is not affected by ${revisionId}, so it needs no disposition.`);
  const text = String(rationale || '').trim();
  if (decision === 'NO_IMPACT' && text.length < 10) throw new RuleError('RATIONALE_REQUIRED', 'Rationale required', 'NO_IMPACT needs an engineering rationale (at least 10 characters) explaining why the changed parameters do not affect this evidence.');
  if (text.length > 500) throw new RuleError('RATIONALE_TOO_LONG', 'Rationale too long', 'Rationale is limited to 500 characters.');
  const entry = { decision, rationale: text || null, by: actor, at: now };
  return {
    property: propertyFrom(evidence, { dispositions: { ...(evidence.dispositions || {}), [revisionId]: entry } }),
    audit: [auditEntry({ action: 'IMPACT_DISPOSITION', actor, object: evidence.evidenceId, now,
      details: `${revisionId}: ${decision}${text ? `. Rationale: ${text}` : ''}` })]
  };
}

/**
 * Plan a HUMAN review decision. Workflow:
 *   MISSING / REVERIFY / REJECTED -> SUBMITTED  (engineer submits evidence for the current revision)
 *   SUBMITTED -> ACCEPTED | REJECTED            (reviewer decides)
 * Nothing in the app calls this automatically; it is only reachable from a human click.
 */
export function planReview({ evidence, decision, reason, baseline, actor, now, effective }) {
  const allowed = {
    SUBMITTED: ['MISSING', 'REVERIFY', 'REJECTED', 'SUBMITTED'],
    ACCEPTED: ['SUBMITTED'],
    REJECTED: ['SUBMITTED']
  };
  if (!allowed[decision]) throw new Error(`Decision must be one of ${Object.keys(allowed).join(', ')}.`);
  // `effective` is the status the gate uses. Stored ACCEPTED/SUBMITTED evidence that an engineer marked REVERIFY_REQUIRED
  // may be (re)submitted; evidence still awaiting an impact assessment may not move until it has been assessed.
  const eff = effective || evidence.status;
  if (eff === 'IMPACT_ASSESSMENT_REQUIRED') throw new RuleError('AWAITING_ASSESSMENT', 'Awaiting impact assessment', `${evidence.evidenceId} awaits an impact assessment: an engineer must record a disposition (re-verify required, or no impact with a rationale) before it can be submitted, accepted or rejected.`);
  if (decision === 'SUBMITTED' && eff === 'REVERIFY') {
    // fall through: resubmission is exactly what REVERIFY asks for
  } else if (eff === 'REVERIFY' && evidence.status !== 'REVERIFY' && decision !== 'SUBMITTED') {
    throw new RuleError('NEEDS_SUBMISSION', 'Submit evidence first', `${evidence.evidenceId} needs re-verification: submit new evidence first, then a different person decides.`);
  } else if (!allowed[decision].includes(evidence.status)) {
    throw new RuleError('WRONG_STATE', 'Not possible in this state', `${evidence.evidenceId} is ${evidence.status}; it cannot move to ${decision}. Evidence must be SUBMITTED before it can be accepted or rejected.`);
  }
  const note = String(reason || '').trim();
  if (decision === 'REJECTED' && !note) throw new RuleError('RATIONALE_REQUIRED', 'Reason required', 'A reason is required when rejecting evidence.');
  if (decision === 'ACCEPTED') {
    if (!note) throw new RuleError('RATIONALE_REQUIRED', 'Rationale required', 'An acceptance rationale is required: say why this evidence demonstrates the requirement.');
    // Role separation (server-side): the person who submitted evidence cannot accept it, and neither can the
    // person who recorded the latest impact disposition for it.
    if (evidence.submittedBy && evidence.submittedBy === actor) throw new RuleError('ROLE_SEPARATION', 'Role separation', `You submitted ${evidence.evidenceId}, so a different person must accept it.`);
    const lastDispo = Object.values(evidence.dispositions || {}).sort((a, b) => String(a.at).localeCompare(String(b.at))).pop();
    if (lastDispo && lastDispo.by === actor) throw new RuleError('ROLE_SEPARATION', 'Role separation', `You recorded the impact disposition for ${evidence.evidenceId}, so a different person must accept it.`);
  }
  const revision = decision === 'SUBMITTED' ? baseline : evidence.revision;
  const property = propertyFrom(evidence, {
    status: decision,
    // Submitting evidence re-verifies it against the CURRENT ACTIVE revision; accept/reject keep what was submitted.
    revision,
    reason: decision === 'ACCEPTED' ? null : (note || null),
    previousStatus: evidence.status,
    decidedBy: actor, decidedAt: now,
    submittedBy: decision === 'SUBMITTED' ? actor : evidence.submittedBy,
    // The acceptance record: who, when, against which baseline, by which method, and why.
    acceptance: decision === 'ACCEPTED' ? { by: actor, at: now, baseline: baseline || revision, method: evidence.method || null, rationale: note }
      : decision === 'SUBMITTED' ? null : evidence.acceptance
  });
  return {
    property,
    audit: [auditEntry({ action: `EVIDENCE_${decision}`, actor, object: evidence.evidenceId, now,
      details: `${evidence.status} -> ${decision} against ${property.revision}${note ? `. ${decision === 'ACCEPTED' ? 'Rationale' : 'Note'}: ${note}` : ''}` })]
  };
}

/**
 * Which re-verification tasks would be created? ONLY items whose effective status is REVERIFY, i.e. an engineer
 * recorded REVERIFY_REQUIRED (or an older record was already stored as REVERIFY). Items still awaiting an
 * impact assessment, or assessed NO_IMPACT, never get a task.
 * Idempotent: evidence that already has a task for this revision is skipped.
 */
export function planReverifyTasks({ evidence, revisions, revisionId }) {
  if (!revisions.some((r) => r.id === revisionId)) throw new Error(`Revision ${revisionId} is not registered.`);
  const items = evidence.map((e) => ({ ...e, effectiveStatus: effectiveStatus(e, revisions).status }));
  const tasks = [];
  const skipped = [];
  for (const source of items.filter((i) => i.effectiveStatus === 'REVERIFY')) {
    if (source.reverifyTask && source.reverifyTask.revision === revisionId) {
      skipped.push({ evidenceId: source.evidenceId, issueKey: source.issueKey, existingTask: source.reverifyTask.key });
      continue;
    }
    const d = (source.dispositions || {})[revisionId];
    tasks.push({
      evidenceId: source.evidenceId, sourceIssueKey: source.issueKey,
      summary: `Re-verify ${source.evidenceId} against ${revisionId}`,
      lines: [
        `Evidence ${source.evidenceId} (${source.issueKey}) was verified against ${source.revision}.`,
        `An engineer decided REVERIFY_REQUIRED for ${revisionId}${d && d.rationale ? `: ${d.rationale}` : '.'}`,
        'Submit updated evidence, then a different person decides acceptance. This task does not clear any gate.'
      ],
      assigneeAccountId: source.assignee ? source.assignee.accountId : null
    });
  }
  return { revisionId, tasks, skipped };
}

/** Group open evidence by component (team) and assignee: a real, Jira-derived team impact view. */
export function teamImpact(gateItems) {
  const open = gateItems.filter((i) => i.effectiveStatus !== 'ACCEPTED');
  const byTeam = new Map();
  for (const i of open) {
    const teams = i.components.length > 0 ? i.components : ['(no component)'];
    for (const t of teams) {
      const entry = byTeam.get(t) || { team: t, openItems: 0, assignees: new Set(), items: [] };
      entry.openItems += 1;
      entry.assignees.add(i.assignee ? i.assignee.displayName : 'Unassigned');
      entry.items.push({ evidenceId: i.evidenceId, issueKey: i.issueKey, status: i.effectiveStatus });
      byTeam.set(t, entry);
    }
  }
  return [...byTeam.values()].map((t) => ({ ...t, assignees: [...t.assignees] })).sort((a, b) => b.openItems - a.openItems);
}

// ------------------------------------------------------------------ workspace helpers

/** Accept "a: 1 -> 2; b: x -> y" (one line, MCP style) as well as one change per line. */
export function parseProposedChanges(text) {
  return parseChanges(String(text || '').replace(/;/g, '\n'));
}

/** Count affected evidence per subsystem (for the blast-radius chart). */
export function blastRadius(affected) {
  const counts = new Map();
  for (const a of affected) {
    const name = a.subsystem || '(no subsystem)';
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  return [...counts.entries()].map(([subsystem, count]) => ({ subsystem, count })).sort((a, b) => b.count - a.count || a.subsystem.localeCompare(b.subsystem));
}

/** Who must act, from the affected list (assignee, falling back to component / Unassigned). */
export function whoMustAct(affected) {
  const map = new Map();
  for (const a of affected) {
    const who = a.assignee ? a.assignee.displayName : 'Unassigned';
    const entry = map.get(who) || { who, teams: new Set(), evidence: [] };
    (a.components || []).forEach((c) => entry.teams.add(c));
    entry.evidence.push(a.evidenceId);
    map.set(who, entry);
  }
  return [...map.values()].map((e) => ({ who: e.who, teams: [...e.teams], evidence: e.evidence }));
}

/** One plain sentence saying why the gate is in its state. */
export function explainGate(gate) {
  if (gate.gate === 'NOT_CONFIGURED') return 'No evidence items are tracked yet.';
  const rids = gate.openRids || [];
  if (gate.gate === 'CLEARED') return `All ${gate.total} evidence items are accepted and valid for ${gate.baseline}, and no RID is open.`;
  const c = gate.counts;
  const parts = [
    [c.IMPACT_ASSESSMENT_REQUIRED, 'await an impact assessment'], [c.REVERIFY, 'need re-verification'], [c.MISSING, 'are missing'],
    [c.SUBMITTED, 'await human review'], [c.REJECTED, 'were rejected']
  ].filter(([n]) => n > 0).map(([n, t]) => `${n} ${t}`);
  const ridText = rids.length > 0 ? `${rids.length} RID${rids.length === 1 ? ' is' : 's are'} still open (${rids.map((r) => r.key).join(', ')})` : null;
  if (gate.openItems.length === 0) return `Blocked because ${ridText}.`;
  return `Blocked because ${gate.openItems.length} of ${gate.total} evidence items are not valid for ${gate.baseline}: ${parts.join(', ')}${ridText ? `; and ${ridText}` : ''}.`;
}

const ACTION_ORDER = ['IMPACT_ASSESSMENT_REQUIRED', 'REVERIFY', 'REJECTED', 'MISSING', 'SUBMITTED'];
const ACTION_TEXT = {
  IMPACT_ASSESSMENT_REQUIRED: 'Engineer: record a disposition (re-verify required, or no impact with a rationale)',
  REVERIFY: 'Re-verify against the current revision and submit evidence',
  REJECTED: 'Address the rejection reason and resubmit',
  MISSING: 'Submit evidence',
  SUBMITTED: 'Review board: accept or reject the submitted evidence'
};
/** Top-N next actions with owners (reviewers for SUBMITTED items). */
export function nextActions(openItems, limit = 3) {
  return [...openItems]
    .sort((a, b) => ACTION_ORDER.indexOf(a.effectiveStatus) - ACTION_ORDER.indexOf(b.effectiveStatus))
    .slice(0, limit)
    .map((i) => ({
      evidenceId: i.evidenceId, issueKey: i.issueKey, status: i.effectiveStatus, action: ACTION_TEXT[i.effectiveStatus],
      owner: i.effectiveStatus === 'SUBMITTED' ? 'Review board' : (i.assignee ? i.assignee.displayName : 'Unassigned')
    }));
}

/** Whole days from now until an ISO date (negative = overdue); null if no/invalid date. */
export function daysUntil(iso, now = Date.now()) {
  const t = Date.parse(iso || '');
  if (Number.isNaN(t)) return null;
  return Math.ceil((t - now) / 86400000);
}

/** ProgressTracker items for PDR -> CDR -> TRR -> FRR -> Launch with the current gate highlighted. */
export const DEFAULT_PHASES = ['PDR', 'CDR', 'TRR', 'FRR', 'Launch'];
export function lifecycleItems(lifecycle) {
  const phases = (lifecycle && lifecycle.phases) || DEFAULT_PHASES;
  const idx = phases.indexOf(lifecycle && lifecycle.current);
  return phases.map((label, i) => ({
    id: label, label,
    percentageComplete: idx >= 0 && i < idx ? 100 : 0,
    status: idx < 0 ? 'unvisited' : i < idx ? 'visited' : i === idx ? 'current' : 'unvisited',
    noLink: true
  }));
}

// ------------------------------------------------------------------ recorded impact
/**
 * The impact a revision had WHEN IT WAS REGISTERED. Newer revisions store it on the revision record.
 * Older ones are reconstructed from the audit log (the evidence marked in the same registration).
 * Statistics about "re-verified since" are computed from CURRENT item statuses.
 */
export function recordedImpact(revision, auditEntries, items) {
  let ids = revision.impact ? revision.impact.evidenceIds : null;
  let source = 'registration record';
  if (!ids) {
    const reg = (auditEntries || []).find((a) => a.action === 'REVISION_REGISTERED' && a.object === revision.id);
    if (reg) {
      ids = auditEntries.filter((a) => a.action === 'EVIDENCE_MARKED_REVERIFY' && a.at === reg.at).map((a) => a.object);
      source = 'audit log';
    } else {
      ids = [];
      source = 'none';
    }
  }
  const affected = items.filter((i) => ids.includes(i.evidenceId));
  const resolved = affected.filter((i) => i.effectiveStatus === 'ACCEPTED').length;
  const noImpact = affected.filter((i) => (i.dispositions || {})[revision.id] && i.dispositions[revision.id].decision === 'NO_IMPACT').length;
  const assessed = affected.filter((i) => (i.dispositions || {})[revision.id]).length;
  return {
    revisionId: revision.id, state: revision.state || null, source, count: ids.length, evidenceIds: ids,
    resolved, noImpact, assessed, reverified: Math.max(resolved - noImpact, 0), stillOpen: affected.length - resolved,
    blast: blastRadius(affected)
  };
}

// ------------------------------------------------------------------ RIDs (Review Item Discrepancies)
export const RID_LABEL = 'RID';
export const RID_PROP = 'missionpulse.rid';
export const RID_SEVERITIES = ['Critical', 'Major', 'Minor'];

/** A RID is a Jira issue labelled RID; gate + severity live in the issue property written when raised. */
export function normalizeRidIssue(issue) {
  const f = issue.fields || {};
  const raw = issue.properties && issue.properties[RID_PROP];
  const prop = raw && raw.value !== undefined && raw.key ? raw.value : raw || {};
  return {
    key: issue.key, summary: f.summary || '',
    jiraStatus: f.status ? f.status.name : null,
    // Only people close RIDs, in Jira. We just read the status category.
    done: !!(f.status && f.status.statusCategory && f.status.statusCategory.key === 'done'),
    assignee: f.assignee ? { accountId: f.assignee.accountId, displayName: f.assignee.displayName } : null,
    severity: prop.severity || null, gate: prop.gate || null, raisedBy: prop.raisedBy || null,
    dueDate: prop.dueDate || null
  };
}

/** A RID is OVERDUE when it is still open and its due date (YYYY-MM-DD) is before today (UTC). */
export function ridOverdue(rid, now = Date.now()) {
  if (rid.done || !rid.dueDate) return false;
  return rid.dueDate < new Date(now).toISOString().slice(0, 10);
}

/** Open RIDs that block the CURRENT gate. A RID without a recorded gate counts (conservative). */
export function openRidsForGate(rids, currentGate) {
  return rids.filter((r) => !r.done && (!r.gate || !currentGate || r.gate === currentGate));
}

export function validateRid({ title, description, severity, dueDate }) {
  const t = String(title || '').trim();
  if (!t) throw new Error('A RID needs a title.');
  if (t.length > 200) throw new Error('RID title is limited to 200 characters.');
  if (!RID_SEVERITIES.includes(severity)) throw new Error(`Severity must be one of ${RID_SEVERITIES.join(', ')}.`);
  const due = String(dueDate || '').trim();
  if (due && (!/^\d{4}-\d{2}-\d{2}$/.test(due) || Number.isNaN(Date.parse(due)))) throw new Error('RID due date must be a valid date (YYYY-MM-DD).');
  return { title: t, description: String(description || '').trim(), severity, dueDate: due || null };
}

// ------------------------------------------------------------------ Revision validity (why is this item still valid?)
/**
 * Explain, in one sentence, which ICD revision an evidence item counts for and WHY.
 * An item verified against ICD-POWER-003 can still be valid for the active ICD-POWER-005, but only for a stated reason:
 *   - UNTOUCHED : no revision after the one it was verified against changed a parameter it covers
 *   - NO_IMPACT : a later revision touched it, and an engineer recorded NO_IMPACT (with a rationale) for each such revision
 * `item` is a gate item (it has effectiveStatus); `baseline` is the ACTIVE revision id. Pure; display and tools share it.
 * Returns { verifiedAgainst, valid, basis, text, decidedBy: [accountId], viaRevisions: [revisionId] }.
 */
export function revisionValidity(item, revisions, baseline) {
  const against = item.revision || null;
  const out = { verifiedAgainst: against, valid: false, basis: 'NOT_VERIFIED', text: 'No verified evidence yet.', decidedBy: [], viaRevisions: [] };
  const eff = item.effectiveStatus;
  if (eff === 'ACCEPTED' || eff === 'SUBMITTED') {
    const verb = eff === 'ACCEPTED' ? 'Valid' : 'Submitted; would be valid once accepted';
    const s = staleness(item, revisions);
    if (against === baseline) return { ...out, valid: eff === 'ACCEPTED', basis: 'CURRENT', text: `${verb} for ${baseline} (verified against it).` };
    if (!s.stale) return { ...out, valid: eff === 'ACCEPTED', basis: 'UNTOUCHED', text: `${verb} for ${baseline} (untouched since ${against}).` };
    // Stale but still counted: every touching revision has a NO_IMPACT disposition (see effectiveStatus).
    const decisions = s.byRevisions.map((id) => (item.dispositions || {})[id]).filter(Boolean);
    const by = [...new Set(decisions.map((d) => d.by).filter(Boolean))];
    return { ...out, valid: eff === 'ACCEPTED', basis: 'NO_IMPACT', decidedBy: by, viaRevisions: s.byRevisions,
      text: `${verb} for ${baseline} (no impact from ${s.byRevisions.join(', ')}, disposition by ${by.join(', ') || 'an engineer'}).` };
  }
  if (eff === 'IMPACT_ASSESSMENT_REQUIRED') {
    return { ...out, basis: 'NEEDS_ASSESSMENT', viaRevisions: item.assessment ? item.assessment.pending : [], text: `Not valid for ${baseline} yet: ${item.reason || (item.staleness && item.staleness.reason) || 'a later revision touches it'}; an engineer must assess the impact.` };
  }
  if (eff === 'REVERIFY') {
    return { ...out, basis: 'REVERIFY', viaRevisions: item.assessment ? item.assessment.reverify : [], text: `Not valid for ${baseline}: re-verification required${item.staleness && item.staleness.reason ? ` (${item.staleness.reason})` : ''}.` };
  }
  if (eff === 'REJECTED') return { ...out, text: 'Rejected; not valid until resubmitted and accepted.' };
  return out;
}

// ------------------------------------------------------------------ Traceability health
export const GAP_TEXT = {
  NO_REQUIREMENT_ID: 'No requirement ID: the evidence is not traced to a requirement.',
  NO_VERIFICATION_METHOD: 'No verification method (Test / Analysis / Inspection / Demonstration).',
  ACCEPTED_AGAINST_NON_ACTIVE_BASELINE: 'Accepted against a revision that is unregistered or only PROPOSED, or a later revision touches it and no disposition keeps it valid for the active baseline.',
  ACCEPTED_WITHOUT_ACCEPTANCE_RECORD: 'Accepted without an acceptance record (by, at, baseline, method, rationale).'
};

/**
 * Traceability gaps (flags only: they never change a status or block a gate by themselves).
 * Rule for "accepted against non-active baseline": an item verified against an OLDER revision is NOT a gap when it is
 * still valid for the active baseline, i.e. nothing touched it ("untouched") or an engineer recorded NO_IMPACT.
 * It is a gap when the revision is unregistered/proposed, or a later revision touches it and it is not valid (the
 * gate already shows that as IMPACT ASSESSMENT REQUIRED or RE-VERIFY; this flag adds the traceability view).
 */
export function traceabilityGaps(items, mission) {
  const gaps = [];
  const add = (e, gap) => gaps.push({ evidenceId: e.evidenceId, issueKey: e.issueKey, gap, message: GAP_TEXT[gap] });
  for (const e of items) {
    if (!e.requirementId) add(e, 'NO_REQUIREMENT_ID');
    if (!e.method) add(e, 'NO_VERIFICATION_METHOD');
    if (e.status === 'ACCEPTED') {
      const rev = mission.revisions.find((r) => r.id === e.revision);
      const olderButNotValid = rev && e.revision !== mission.baseline && e.effectiveStatus && e.effectiveStatus !== 'ACCEPTED';
      if (!rev || rev.state === 'PROPOSED' || olderButNotValid) add(e, 'ACCEPTED_AGAINST_NON_ACTIVE_BASELINE');
      if (!e.acceptance) add(e, 'ACCEPTED_WITHOUT_ACCEPTANCE_RECORD');
    }
  }
  return gaps;
}

// ------------------------------------------------------------------ Who has to do what (Rovo, "my review")
/**
 * Sort open evidence into the work queues people ask about. `actor` is the calling user's accountId.
 * A SUBMITTED item is `awaitingYourReview` only if you did not submit it and did not record its last disposition
 * (the same role-separation rule planReview enforces), so the answer never invites someone to do what the app would refuse.
 */
export function workQueues(items, actor) {
  const slim = (i) => ({ evidenceId: i.evidenceId, jiraIssue: i.issueKey, jiraLink: `/browse/${i.issueKey}`, owner: i.assignee ? i.assignee.displayName : null });
  const lastDispo = (i) => Object.values(i.dispositions || {}).sort((a, b) => String(a.at).localeCompare(String(b.at))).pop();
  const submitted = items.filter((i) => i.effectiveStatus === 'SUBMITTED');
  const canReview = (i) => !!actor && i.submittedBy !== actor && !(lastDispo(i) && lastDispo(i).by === actor);
  return {
    awaitingImpactAssessment: items.filter((i) => i.effectiveStatus === 'IMPACT_ASSESSMENT_REQUIRED').map((i) => ({ ...slim(i), pendingFor: i.assessment ? i.assessment.pending : [] })),
    awaitingReverification: items.filter((i) => i.effectiveStatus === 'REVERIFY').map((i) => ({ ...slim(i), reverifyTask: i.reverifyTask ? i.reverifyTask.key : null })),
    awaitingReview: submitted.map((i) => ({ ...slim(i), submittedBy: i.submittedBy || null })),
    awaitingYourReview: submitted.filter(canReview).map(slim),
    youCannotReview: submitted.filter((i) => !canReview(i)).map((i) => ({ ...slim(i), why: i.submittedBy === actor ? 'you submitted it' : 'you recorded its impact disposition' })),
    missing: items.filter((i) => i.effectiveStatus === 'MISSING').map(slim),
    rejected: items.filter((i) => i.effectiveStatus === 'REJECTED').map(slim)
  };
}

/**
 * A DRAFT gate summary for the review board, from facts only (pure, deterministic). Not AI judgement.
 * It never says the gate "can pass": that is the review board's decision.
 */
export function boardSummary({ mission, gate, rids, gaps, weather, generatedAt, now = Date.now() }) {
  const c = gate.counts;
  const gateName = mission.lifecycle ? mission.lifecycle.current : 'current gate';
  const keys = (pred) => gate.items.filter(pred).map((i) => `${i.evidenceId} (${i.issueKey})`);
  const list = (label, arr) => (arr.length ? `${label}: ${arr.join(', ')}.` : null);
  const ridLine = rids.length === 0 ? 'Open RIDs: none.'
    : `Open RIDs: ${rids.map((r) => `${r.key} (${r.severity || 'no severity'}, ${r.assignee ? r.assignee.displayName : 'unassigned'}${ridOverdue(r, now) ? ', OVERDUE' : ''})`).join('; ')}.`;
  return [
    `${gateName} gate review: MissionPulse reports the gate ${gate.gate} for active baseline ${gate.baseline}; ${gate.accepted} of ${gate.total} evidence items are accepted and valid.`,
    list('Awaiting impact assessment', keys((i) => i.effectiveStatus === 'IMPACT_ASSESSMENT_REQUIRED')),
    list('Re-verification required', keys((i) => i.effectiveStatus === 'REVERIFY')),
    list('Submitted, awaiting human review', keys((i) => i.effectiveStatus === 'SUBMITTED')),
    list('Missing or rejected', keys((i) => i.effectiveStatus === 'MISSING' || i.effectiveStatus === 'REJECTED')),
    ridLine,
    `Traceability gaps flagged: ${gaps.length}.`,
    weather && weather.status === 'OK' ? `Space weather: NOAA flare class ${weather.flareClass}, observed ${weather.observedAt}.` : 'Space weather: NOAA data unavailable (not an all-clear).',
    `Counts: ${Object.entries(c).filter(([, n]) => n > 0).map(([k, n]) => `${k}=${n}`).join(', ') || 'none'}.`,
    `Prepared ${generatedAt}. Decision by the review board, not by MissionPulse.`
  ].filter(Boolean).join('\n');
}

// ------------------------------------------------------------------ onboarding
const KEY_OK = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$/;

/** Validate the "Set up your mission" form and build the mission property (pure). */
export function buildMissionFromSetup(input, template, actor, now) {
  const name = String(input.name || '').trim();
  if (!name) throw new Error('Mission name is required.');
  const baseline = String(input.baseline || '').trim();
  if (!baseline) throw new Error('The current ICD baseline (e.g. ICD-POWER-003) is required.');
  if (!template) throw new Error('Choose a program template (it only sets the gate names).');
  const reviewDate = String(input.reviewDate || '').trim();
  if (reviewDate && Number.isNaN(Date.parse(reviewDate))) throw new Error('Next review date must be a valid date (YYYY-MM-DD).');
  const current = input.currentGate || template.phases[0];
  if (!template.phases.includes(current)) throw new Error(`Current gate must be one of ${template.phases.join(', ')}.`);
  return {
    name, sample: false, schema: 2, vehicle: String(input.vehicle || '').trim() || null,
    reviewDate: reviewDate || null,
    lifecycle: { phases: [...template.phases], current },
    gateReviewIssue: null, baseline,
    revisions: [{ id: baseline, summary: 'Baseline set when the mission was created', changes: [{ parameter: 'baseline', from: null, to: 'initial release' }], registeredAt: now, registeredBy: actor }]
  };
}

/** Label / JQL used to find existing issues to adopt as evidence. Always scoped to ONE project. */
export function adoptionJql(projectKey, { label, jql }) {
  const key = normalizeMissionKey(projectKey);
  const own = String(jql || '').trim();
  if (own) {
    if (/\border\s+by\b/i.test(own)) throw new Error('Leave out ORDER BY in the JQL: results are sorted by key.');
    return `project = "${key}" AND (${own}) ORDER BY key ASC`;
  }
  const l = String(label || 'verification').trim();
  if (!KEY_OK.test(l) || /\s/.test(l)) throw new Error('A label contains letters, digits, dots, dashes or underscores (no spaces).');
  return `project = "${key}" AND labels = "${l}" ORDER BY key ASC`;
}

export const ADOPT_LIMIT = 50;
/**
 * Which found issues become evidence? Skips issues that already are evidence, the Gate Review issue and
 * RIDs. Adopted evidence starts MISSING: a human must submit it. Nothing is invented.
 */
export function planAdoption(issues, existingKeys, baseline) {
  const skip = (i) => (i.fields.labels || []).some((l) => ['mp-evidence', 'mp-gate-review', RID_LABEL].includes(l));
  const fresh = issues.filter((i) => !existingKeys.has(i.key) && !skip(i));
  const adopt = fresh.slice(0, ADOPT_LIMIT);
  return {
    adopt: adopt.map((i) => ({
      issueKey: i.key,
      property: { evidenceId: i.key, status: 'MISSING', revision: baseline, parameters: [], reason: null, reverifyTask: null,
        requirementId: null, method: null, subsystem: null, radiationSensitive: false, testWindow: null }
    })),
    skippedAlready: issues.length - fresh.length,
    leftOver: fresh.length - adopt.length
  };
}

/** Validate edits to an evidence record's engineering details (the issue panel form). */
export function planMetaUpdate(evidence, input, actor, now) {
  const text = (v, max) => { const s = String(v || '').trim(); if (s.length > max) throw new Error(`Value too long (max ${max}).`); return s || null; };
  const method = input.method ? String(input.method) : null;
  if (method && !METHODS.includes(method)) throw new Error(`Verification method must be one of ${METHODS.join(', ')}.`);
  const parameters = String(input.parameters || '').split(',').map((p) => p.trim()).filter(Boolean);
  const radiationSensitive = !!input.radiationSensitive;
  let testWindow = null;
  if (radiationSensitive && (input.windowStart || input.windowEnd)) {
    const s = Date.parse(input.windowStart);
    const e = Date.parse(input.windowEnd);
    if (Number.isNaN(s) || Number.isNaN(e)) throw new Error('Test window needs a valid start and end date.');
    if (e < s) throw new Error('Test window end is before its start.');
    // Date-only values cover the whole day (UTC).
    const endIso = /^\d{4}-\d{2}-\d{2}$/.test(String(input.windowEnd)) ? new Date(e + 86400000 - 1000).toISOString() : new Date(e).toISOString();
    testWindow = { start: new Date(s).toISOString(), end: endIso };
  }
  const next = { requirementId: text(input.requirementId, 60), method, subsystem: text(input.subsystem, 60), radiationSensitive, testWindow, parameters };
  const before = { requirementId: evidence.requirementId, method: evidence.method, subsystem: evidence.subsystem, radiationSensitive: evidence.radiationSensitive, testWindow: evidence.testWindow, parameters: evidence.parameters };
  const changed = Object.keys(next).filter((k) => JSON.stringify(next[k]) !== JSON.stringify(before[k]));
  return {
    changed,
    property: propertyFrom(evidence, next),
    audit: changed.length === 0 ? [] : [auditEntry({ action: 'EVIDENCE_DETAILS_UPDATED', actor, object: evidence.evidenceId, now, details: `Changed: ${changed.join(', ')}` })]
  };
}

// ------------------------------------------------------------------ Shared impact board (UI page AND Rovo/MCP tools)
/**
 * For EVERY registered revision (PROPOSED, ACTIVE or SUPERSEDED): which evidence it affects and what an engineer has decided.
 * This is the ONE place that answers "what needs an impact assessment?". The Mission Gate page and the Rovo/MCP tools
 * both call it (D-031).
 *
 * WHY it exists: `evaluateGate` ignores PROPOSED revisions on purpose (the gate changes only when a revision is
 * activated, D-026), so anything read from the gate says "0 awaiting impact assessment" while a proposal is pending.
 * The pending work is only visible here, because computeImpact looks at every revision, proposed or not.
 * Rows are unfiltered; callers decide what to show. Never exposes account ids (only display names).
 */
export function impactBoard(evidence, mission) {
  return mission.revisions.map((r) => {
    const impact = computeImpact(evidence, mission.revisions, r);
    const rows = impact.affected.map((a) => {
      const ev = evidence.find((e) => e.issueKey === a.issueKey) || {};
      return {
        evidenceId: a.evidenceId, issueKey: a.issueKey, title: a.title, parameters: a.matchedParameters,
        subsystem: ev.subsystem || null, disposition: a.disposition,
        owner: a.assignee ? a.assignee.displayName : null, method: ev.method || null, verifiedAgainst: a.verifiedAgainst
      };
    });
    return { revisionId: r.id, state: revisionState(mission, r), summary: r.summary || '', proposedBy: r.proposedBy || r.registeredBy || null, changes: r.changes || [], rows };
  });
}

/** Proposed revisions with the evidence they affect, shaped for tool answers (no account ids). */
export function pendingProposals(evidence, mission) {
  return impactBoard(evidence, mission).filter((b) => b.state === 'PROPOSED').map((b) => {
    const affected = b.rows.map((r) => ({
      evidenceId: r.evidenceId, jiraIssue: r.issueKey, jiraLink: `/browse/${r.issueKey}`, subsystem: r.subsystem, owner: r.owner,
      changedParameters: r.parameters, disposition: r.disposition ? r.disposition.decision : 'PENDING'
    }));
    const awaiting = affected.filter((a) => a.disposition === 'PENDING').length;
    return {
      revisionId: b.revisionId, summary: b.summary, activeBaseline: mission.baseline, affectedCount: affected.length, awaitingImpactAssessment: awaiting, affected,
      // The raw parameter changes (parameter / from / to), so a reader can compare proposals without a second call.
      changes: b.changes.map((c) => ({ parameter: c.parameter, from: c.from || null, to: c.to })),
      note: `Proposed, not active: the gate is unchanged until a project admin activates ${b.revisionId}. ${awaiting} of ${affected.length} affected item(s) still need an engineer's impact assessment.`
    };
  });
}

// ------------------------------------------------------------------ Overlap and "from" value checks (D-033, warnings only)

/**
 * Two values "match" when they are equal ignoring case/spacing, or when both start with the same number and one of them
 * has no unit ("60" vs "60 deg"). Deliberately lenient: this only feeds a WARNING, never a block.
 */
export function valuesMatch(a, b) {
  const x = norm(a).replace(/\s+/g, ' ');
  const y = norm(b).replace(/\s+/g, ' ');
  if (x === y) return true;
  const num = /^(-?\d+(?:\.\d+)?)\s*(.*)$/;
  const mx = x.match(num);
  const my = y.match(num);
  return !!(mx && my && Number(mx[1]) === Number(my[1]) && (mx[2] === '' || my[2] === '' || mx[2] === my[2]));
}

/**
 * Which proposed revisions already change the same parameter? `changes` = the parameter changes of the revision being
 * looked at (a dry run); `exceptId` hides that revision itself. Returns [{ parameter, revisions: [{ revisionId, from, to }] }]
 * for the parameters that at least one OTHER proposed revision also changes. Pure; a warning, never a block.
 */
export function overlappingProposals(mission, changes, exceptId) {
  const proposed = mission.revisions.filter((r) => revisionState(mission, r) === 'PROPOSED' && r.id !== exceptId);
  const out = [];
  for (const c of changes) {
    const same = proposed.map((r) => ({ r, ch: (r.changes || []).find((x) => norm(x.parameter) === norm(c.parameter)) })).filter((x) => x.ch);
    if (same.length) out.push({ parameter: c.parameter, revisions: same.map(({ r, ch }) => ({ revisionId: r.id, from: ch.from || null, to: ch.to })) });
  }
  return out;
}

/** Overlaps among the pending proposals themselves (for the read tools): a parameter changed by two or more of them. */
export function pendingOverlaps(mission) {
  const proposed = mission.revisions.filter((r) => revisionState(mission, r) === 'PROPOSED');
  const byParam = new Map();
  for (const r of proposed) {
    for (const c of r.changes || []) {
      const k = norm(c.parameter);
      if (!byParam.has(k)) byParam.set(k, { parameter: c.parameter, revisions: [] });
      byParam.get(k).revisions.push({ revisionId: r.id, from: c.from || null, to: c.to });
    }
  }
  return [...byParam.values()].filter((g) => g.revisions.length > 1);
}

/**
 * The value each parameter has in the ACTIVE baseline: replay the changes of every non-proposed revision up to and
 * including the baseline, in order (the newest "to" wins). Parameters no revision ever mentioned are unknown: the sample
 * baseline records only "initial release", so most parameters are unknown until a revision has changed them.
 */
export function baselineValues(mission) {
  const values = new Map();
  const upto = mission.revisions.findIndex((r) => r.id === mission.baseline);
  mission.revisions.forEach((r, i) => {
    if (revisionState(mission, r) === 'PROPOSED' || (upto >= 0 && i > upto)) return;
    for (const c of r.changes || []) values.set(norm(c.parameter), { parameter: c.parameter, value: c.to, revisionId: r.id });
  });
  return values;
}

/**
 * Compare the "from" value of each stated change with the baseline value. Returns a warning per change whose "from" differs
 * from the baseline (DIFFERS) or whose parameter the baseline does not know (UNKNOWN_PARAMETER). A change with no "from"
 * (a new parameter) is not compared. Pure; the caller shows the warnings and still lets the user confirm.
 */
export function fromValueWarnings(mission, changes) {
  const base = baselineValues(mission);
  const warnings = [];
  for (const c of changes) {
    if (!c.from) continue;
    const known = base.get(norm(c.parameter));
    if (!known) {
      warnings.push({ parameter: c.parameter, kind: 'UNKNOWN_PARAMETER', statedFrom: c.from, baselineValue: null,
        message: `${c.parameter}: the baseline ${mission.baseline} records no value for this parameter, so the stated "from" value ${c.from} could not be checked.` });
    } else if (!valuesMatch(c.from, known.value)) {
      warnings.push({ parameter: c.parameter, kind: 'DIFFERS', statedFrom: c.from, baselineValue: known.value, baselineSetBy: known.revisionId,
        message: `${c.parameter}: you said it changes from ${c.from}, but ${mission.baseline} has ${known.value} (set by ${known.revisionId}).` });
    }
  }
  return warnings;
}

// ------------------------------------------------------------------ Analysis and draft helpers (text only, nothing recorded)
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/**
 * Open points a review board should ask, ranked (1 = ask first). Deterministic: severity of RIDs, then change control,
 * then evidence states, then traceability. Facts only; it asks questions, it never answers them.
 * `proposals` = pendingProposals(...). Returns [{ rank, topic, question, refs }].
 */
export function boardQuestions({ gate, rids, gaps, proposals = [], now = Date.now() }) {
  const out = [];
  const add = (topic, question, refs) => out.push({ rank: out.length + 1, topic, question, refs });
  const ids = (status) => gate.items.filter((i) => i.effectiveStatus === status).map((i) => i.evidenceId);
  const critical = rids.filter((r) => r.severity === 'Critical');
  if (critical.length) add('RID', `${plural(critical.length, 'Critical RID is', 'Critical RIDs are')} open. What is the plan and date to close ${critical.map((r) => r.key).join(', ')}?`, critical.map((r) => r.key));
  const overdue = rids.filter((r) => ridOverdue(r, now));
  if (overdue.length) add('RID', `${plural(overdue.length, 'RID is', 'RIDs are')} overdue (${overdue.map((r) => r.key).join(', ')}). Who owns each, and what is the new date?`, overdue.map((r) => r.key));
  const rest = rids.filter((r) => !critical.includes(r) && !overdue.includes(r));
  if (rest.length) add('RID', `${plural(rest.length, 'other RID is', 'other RIDs are')} open (${rest.map((r) => r.key).join(', ')}). Is each on track to close before the gate?`, rest.map((r) => r.key));
  for (const p of proposals) {
    add('Change control', `${p.revisionId} is proposed and affects ${plural(p.affectedCount, 'evidence item', 'evidence items')}; ${p.awaitingImpactAssessment} still need an engineer's impact assessment. Who will assess them, and is activation planned before the gate?`, p.affected.filter((a) => a.disposition === 'PENDING').map((a) => a.evidenceId));
  }
  const assess = ids('IMPACT_ASSESSMENT_REQUIRED');
  if (assess.length) add('Change control', `${plural(assess.length, 'item awaits', 'items await')} an impact assessment against the active baseline (${assess.join(', ')}). Why has nobody decided yet?`, assess);
  const reverify = ids('REVERIFY');
  if (reverify.length) add('Evidence', `${plural(reverify.length, 'item needs', 'items need')} re-verification against ${gate.baseline} (${reverify.join(', ')}). Is there a task, an owner and a date for each?`, reverify);
  if (gate.closedButUnverified.length) add('Evidence', `Jira task(s) ${gate.closedButUnverified.join(', ')} are closed but the evidence is not valid. A closed task is not verified evidence: what is still missing?`, gate.closedButUnverified);
  const submitted = ids('SUBMITTED');
  if (submitted.length) add('Review', `${plural(submitted.length, 'submitted item waits', 'submitted items wait')} for a human review (${submitted.join(', ')}). Who reviews them, and who is independent of the submitter?`, submitted);
  const rejected = ids('REJECTED'); const missing = ids('MISSING');
  if (rejected.length || missing.length) add('Evidence', `${plural(rejected.length + missing.length, 'item is', 'items are')} missing or rejected (${[...missing, ...rejected].join(', ')}). What is the recovery plan?`, [...missing, ...rejected]);
  const byGap = new Map();
  for (const g of gaps) byGap.set(g.gap, [...(byGap.get(g.gap) || []), g.evidenceId]);
  for (const [gap, list] of byGap) add('Traceability', `${GAP_TEXT[gap]} Affects ${[...new Set(list)].join(', ')}. Is this acceptable for the gate, or must it be fixed first?`, [...new Set(list)]);
  if (gate.gate === 'CLEARED' && proposals.length === 0 && out.length === 0) add('Decision', 'MissionPulse found no open points. Is there anything outside the tracked evidence that the board needs to see before deciding?', []);
  return out;
}

/** Draft reminder per RID owner for OVERDUE RIDs. Text only: nothing is sent. Returns [{ owner, rids, text }]. */
export function ridReminderDrafts(rids, { gateName, now = Date.now() } = {}) {
  const byOwner = new Map();
  for (const r of rids.filter((x) => ridOverdue(x, now))) {
    const owner = r.assignee ? r.assignee.displayName : null;
    byOwner.set(owner, [...(byOwner.get(owner) || []), r]);
  }
  const daysLate = (r) => Math.max(Math.floor((now - Date.parse(r.dueDate)) / 86400000), 1);
  return [...byOwner.entries()].map(([owner, list]) => {
    const lines = list.map((r) => `- ${r.key} (${r.severity || 'no severity'}): "${r.summary}", due ${r.dueDate}, ${plural(daysLate(r), 'day', 'days')} overdue`);
    const text = owner
      ? [`Hello ${owner},`, '', `${plural(list.length, 'RID you own is', 'RIDs you own are')} past the due date${gateName ? ` and still block the ${gateName} gate` : ''}:`, ...lines, '', 'Please update the status in Jira, close it if it is resolved, or propose a new due date for the review board. Only people close RIDs.', '', '(Draft prepared by MissionPulse. Nothing has been sent.)'].join('\n')
      : [`${plural(list.length, 'overdue RID has', 'overdue RIDs have')} no owner:`, ...lines, '', 'Please assign an owner in Jira so a reminder can be addressed to someone.', '', '(Draft prepared by MissionPulse. Nothing has been sent.)'].join('\n');
    return { owner: owner || 'Unassigned', rids: list.map((r) => r.key), text };
  });
}

/** Per verification method: what an engineer should check before deciding. Starting points, not conclusions. */
const METHOD_CHECKS = {
  Test: 'Was the test run at, or with margin over, the new value? A test at the old value usually has to be repeated.',
  Demonstration: 'Does the demonstration still represent the new configuration? Repeat it if not.',
  Analysis: 'Do the analysis inputs, models and margins still use the old value? Re-run with the new value if they do.',
  Inspection: 'Do the inspected drawings, parts or settings still match the new value?'
};
export const SUGGESTION_LABEL = 'Suggestion for the engineer, not a disposition.';

/**
 * Starting text for ONE affected item. `row` comes from impactBoard, `revision` is the registered/proposed revision.
 * It never picks REVERIFY_REQUIRED or NO_IMPACT: the engineer decides and records it on the Mission Gate page.
 */
export function rationaleSuggestion(row, revision) {
  const changes = revision.changes.filter((c) => row.parameters.some((p) => norm(p) === norm(c.parameter)));
  const changeText = changes.map((c) => `${c.parameter}: ${c.from || '(new)'} -> ${c.to}`).join('; ');
  const method = row.method || 'unknown method';
  return {
    evidenceId: row.evidenceId, jiraLink: `/browse/${row.issueKey}`, label: SUGGESTION_LABEL,
    context: `${row.evidenceId} (${row.issueKey}, ${method}${row.subsystem ? `, ${row.subsystem}` : ''}) was verified against ${row.verifiedAgainst}. ${revision.id} changes ${changeText || row.parameters.join(', ')}.`,
    checkBeforeDeciding: [METHOD_CHECKS[row.method] || 'Does the verification still hold for the new value? State what the evidence actually covered.', 'Is the old value inside the range or margin that was verified?'],
    ifEngineerDecidesReverify: `Re-verification needed: ${changeText || 'the changed parameters'} changed in ${revision.id}, which the ${method.toLowerCase()} did not cover.`,
    ifEngineerDecidesNoImpact: `No impact (engineer to confirm and complete): ${changeText || 'the change'} does not affect ${row.evidenceId} because <state the engineering reason>. Needs at least 10 characters of real reasoning.`,
    decisionBelongsTo: 'An engineer records the disposition on the Mission Gate page.'
  };
}

/**
 * A DRAFT of board minutes: facts from the gate, the ranked questions, and blank decision lines for people to fill in.
 * The "Decision" lines are always blank: MissionPulse never writes the board's decision.
 */
export function boardMinutesDraft({ mission, gate, rids, gaps, proposals, weather, generatedAt, now = Date.now() }) {
  const questions = boardQuestions({ gate, rids, gaps, proposals, now });
  const facts = boardSummary({ mission, gate, rids, gaps, weather, generatedAt, now });
  const pend = proposals.map((p) => `Proposed revision ${p.revisionId}: ${p.affectedCount} affected, ${p.awaitingImpactAssessment} awaiting impact assessment (gate unchanged until activation).`);
  return [
    `DRAFT MINUTES: ${mission.name}, ${mission.lifecycle ? mission.lifecycle.current : 'gate'} review`,
    'Attendees: <to be filled in>', '',
    'STATUS (facts from MissionPulse)', facts, ...(pend.length ? ['', ...pend] : []), '',
    'QUESTIONS FOR THE BOARD (ranked)', ...(questions.length ? questions.map((q) => `${q.rank}. [${q.topic}] ${q.question}`) : ['None raised by MissionPulse.']), '',
    'DISCUSSION: <to be filled in>', 'DECISION (review board): <to be recorded by the board>', 'ACTIONS (owner, due date): <to be filled in>', '',
    `Draft generated ${generatedAt}. Not a decision; MissionPulse never clears a gate.`
  ].join('\n');
}
