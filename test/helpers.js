/** Shared test helpers for the change-control flow (propose -> assess -> activate -> tasks). */
import * as svc from '../src/service.js';

/** Propose, assess every affected item as REVERIFY_REQUIRED (engineer), then activate (admin). Mirrors the old "register" outcome. */
export async function registerAndAssess(jira, args) {
  const proposed = await svc.proposeRevision(jira, { ...args, actor: 'admin1' });
  for (const a of proposed.impact.affected) {
    await svc.recordDisposition(jira, { missionKey: args.missionKey, evidenceId: a.evidenceId, revisionId: args.revisionId, decision: 'REVERIFY_REQUIRED', rationale: 'Parameter change affects this verification', actor: 'eng1' });
  }
  return svc.activateRevision(jira, { missionKey: args.missionKey, revisionId: args.revisionId, actor: 'admin1' });
}

/** Dry run, then execute with the returned token (what a human click does in the UI). */
export async function createTasks(jira, { missionKey, revisionId, actor = 'u' }) {
  const plan = await svc.createReverificationTasks(jira, { missionKey, revisionId, actor });
  if (plan.status !== 'CONFIRMATION_REQUIRED') return plan;
  return svc.createReverificationTasks(jira, { missionKey, revisionId, actor, confirmationToken: plan.confirmationToken });
}

/** Submit by one person, accept by ANOTHER with a rationale (role separation + acceptance record). */
export async function submitAndAccept(jira, missionKey, evidenceId, { submitter = 'eng2', acceptor = 'reviewer1' } = {}) {
  await svc.reviewEvidence(jira, { missionKey, evidenceId, decision: 'SUBMITTED', actor: submitter });
  await svc.reviewEvidence(jira, { missionKey, evidenceId, decision: 'ACCEPTED', reason: 'Re-verified; results match the requirement', actor: acceptor });
}
