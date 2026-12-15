/**
 * Pieces shared by the Mission Gate page and the issue panel (UI Kit only).
 * No gate logic here: everything shown was computed by the backend.
 */
import React from 'react';
import { Button, Inline, Lozenge, Text, Tooltip } from '@forge/react';

// Colour AND text for every status (never colour alone).
export const STATUS_APPEARANCE = { ACCEPTED: 'success', SUBMITTED: 'inprogress', REJECTED: 'removed', REVERIFY: 'moved', MISSING: 'default', IMPACT_ASSESSMENT_REQUIRED: 'new' };
export const STATUS_LABEL = { ACCEPTED: 'ACCEPTED', SUBMITTED: 'AWAITING REVIEW', REJECTED: 'REJECTED', REVERIFY: 'RE-VERIFY', MISSING: 'MISSING', IMPACT_ASSESSMENT_REQUIRED: 'IMPACT ASSESSMENT REQUIRED' };
export const SEVERITY_APPEARANCE = { QUIET: 'success', NEGLIGIBLE: 'success', MINOR: 'inprogress', SIGNIFICANT: 'moved', EXTREME: 'removed' };

/** Never spin forever: give the backend this long, then show an error with next steps. */
export const LOAD_TIMEOUT_MS = 40000; // the backend itself gives up after ~25s and reports the real error
export const withTimeout = (promise) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error(`The MissionPulse backend did not answer within ${LOAD_TIMEOUT_MS / 1000} seconds.`)), LOAD_TIMEOUT_MS))
]);

/** Error text; adds a hint when the cause is missing user consent. */
export const friendly = (e) => {
  const msg = (e && e.message) || String(e);
  return /authentication|allow access/i.test(msg)
    ? `${msg} MissionPulse needs your permission to use Jira on your behalf: reload the page and choose "Allow access" when Forge asks.`
    : msg;
};

/**
 * Backend answers: status 'ERROR' = something really failed (red). status 'REFUSED' = an expected business rule said
 * "not like this" (role separation, missing rationale, awaiting assessment, no permission): shown as a calm warning
 * with the rule's own title. Both mean "nothing was saved".
 */
export const isProblem = (res) => !!res && (res.status === 'ERROR' || res.status === 'REFUSED');

/** The notice to show for a backend answer. `okTitle` is the success headline (string or function of the answer). */
export function noticeFor(res, okTitle) {
  // The action succeeded but its audit entry could not be written: say so, never hide it.
  if (res.auditWarning && !isProblem(res)) return { appearance: 'warning', title: `${typeof okTitle === 'function' ? okTitle(res) : okTitle} - audit entry NOT written`, text: res.auditWarning };
  if (res.status === 'REFUSED') return { appearance: 'warning', title: res.title || 'Not allowed', text: res.message };
  if (res.status === 'ERROR') return { appearance: 'error', title: 'Something went wrong', text: res.message };
  return { appearance: 'success', title: typeof okTitle === 'function' ? okTitle(res) : okTitle, text: null };
}

/** Compact local timestamp for display. */
export const fmt = (iso) => (iso ? new Date(iso).toLocaleString() : 'n/a');

/** Status lozenge plus the extra badges that explain WHY (mismatch, Jira closed, radiation advisory). */
export const StatusCell = ({ e }) => (
  <Inline space="space.050" alignBlock="center" shouldWrap>
    <Lozenge appearance={STATUS_APPEARANCE[e.status]} isBold>{STATUS_LABEL[e.status]}</Lozenge>
    {e.recordedStatus === 'ACCEPTED' && e.status === 'REVERIFY' ? <Lozenge appearance="removed">Revision mismatch</Lozenge> : null}
    {e.jiraTaskClosed && e.status !== 'ACCEPTED' ? <Lozenge appearance="removed">Jira closed, not verified</Lozenge> : null}
    {e.advisory ? <Tooltip content={e.advisory.message}><Lozenge appearance="moved">Radiation advisory {e.advisory.flareClass}</Lozenge></Tooltip> : null}
  </Inline>
);

/**
 * Human review buttons. SUBMITTED -> Accept / Reject (BOTH need a note: the acceptance rationale / the rejection reason);
 * IMPACT_ASSESSMENT_REQUIRED -> an engineer assesses it on the Revision Impact tab; anything else not accepted -> Submit evidence.
 * `onAct(decision)` is provided by the caller.
 */
export const EvidenceActions = ({ e, busy, note, onAct }) => {
  if (e.status === 'SUBMITTED') {
    return (
      <Inline space="space.050">
        <Button appearance="primary" spacing="compact" isDisabled={busy || !note.trim()} onClick={() => onAct('ACCEPTED')}>Accept</Button>
        <Button appearance="danger" spacing="compact" isDisabled={busy || !note.trim()} onClick={() => onAct('REJECTED')}>Reject</Button>
      </Inline>
    );
  }
  if (e.status === 'IMPACT_ASSESSMENT_REQUIRED') return <Text>Assess impact (Revision Impact tab)</Text>;
  if (e.status !== 'ACCEPTED') return <Button spacing="compact" isDisabled={busy} onClick={() => onAct('SUBMITTED')}>Submit evidence</Button>;
  return <Text>-</Text>;
};
