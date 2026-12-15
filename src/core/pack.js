/**
 * Gate Review Pack (pure): builds Confluence "storage format" HTML and a plain-text summary
 * from data the app already computed. Nothing is invented: every value comes from the inputs.
 */
const esc = (v) => String(v === null || v === undefined ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const table = (head, rows) =>
  `<table><tbody><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>` +
  rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('') +
  '</tbody></table>';

export const packTitle = (mission) => `MissionPulse Gate Review Pack: ${mission.name}`;

export function summaryText({ mission, gate, explanation, weather, generatedAt }) {
  return [
    `${mission.name}${mission.sample ? ' [SAMPLE DATA - FICTIONAL]' : ''}`,
    `Current ICD revision: ${gate.baseline}`,
    `Gate: ${gate.gate}. Readiness ${gate.completeness}% (${gate.accepted}/${gate.total}). Open RIDs: ${(gate.openRids || []).length}.`,
    explanation,
    weather && weather.status === 'OK'
      ? `NOAA flare class ${weather.flareClass}, observed ${weather.observedAt}.`
      : 'NOAA space weather unavailable.',
    `Generated ${generatedAt} from Jira by MissionPulse. Decision by the review board, not by MissionPulse.`
  ].join('\n');
}

export function buildPackHtml({ mission, gate, rows, revisions, openItems, weather, generatedAt, explanation, daysToReview }) {
  const rids = gate.openRids || [];
  const diff = revisions.flatMap((r) => r.changes.map((c) => [r.id, c.parameter, c.from || '(new)', c.to]));
  return [
    `<p><strong>${esc(mission.sample ? 'SAMPLE DATA - FICTIONAL. ' : '')}Generated ${esc(generatedAt)} from Jira by MissionPulse.</strong> This page is a status snapshot. The gate decision is made by the review board, not by MissionPulse.</p>`,
    '<h2>Mission</h2>',
    table(['Mission', 'Vehicle', 'ICD revision', 'Review date', 'Days to review'],
      [[mission.name, mission.vehicle || '', gate.baseline, mission.reviewDate || '', daysToReview === null ? '' : daysToReview]]),
    '<h2>Gate</h2>',
    `<p><strong>${esc(gate.gate)}</strong> - readiness ${esc(gate.completeness)}% (${esc(gate.accepted)} of ${esc(gate.total)} evidence items accepted and valid). ${esc(explanation)}</p>`,
    '<h2>Evidence matrix</h2>',
    table(['Requirement', 'Evidence', 'Verification method', 'Subsystem', 'Verified against', 'Status', 'Owner', 'Jira'],
      rows.map((r) => [r.requirementId || '', `${r.evidenceId}: ${r.title}`, r.method || '', r.subsystem || '', r.verifiedAgainst || '', r.status, r.owner || 'Unassigned', r.jiraIssue])),
    '<h2>Revision diff (all registered revisions)</h2>',
    table(['Revision', 'Parameter', 'From', 'To'], diff),
    '<h2>Open items</h2>',
    openItems.length === 0 ? '<p>None.</p>' : table(['Evidence', 'Status', 'Jira', 'Why'], openItems.map((r) => [r.evidenceId, r.status, r.jiraIssue, r.reason || ''])),
    '<h2>Open RIDs (Review Item Discrepancies)</h2>',
    rids.length === 0 ? '<p>None.</p>' : table(['RID', 'Title', 'Severity', 'Gate', 'Owner', 'Status'], rids.map((r) => [r.key, r.summary, r.severity || '', r.gate || '', r.assignee ? r.assignee.displayName : 'Unassigned', r.jiraStatus || ''])),
    '<h2>Space environment (NOAA SWPC, live at generation time)</h2>',
    weather && weather.status === 'OK'
      ? `<p>Flare class ${esc(weather.flareClass)}, observed ${esc(weather.observedAt)}. Source: ${esc(weather.source)}.</p>`
      : '<p>NOAA data was unavailable when this page was generated. This is not an all-clear.</p>',
    '<h2>Sign-off</h2>',
    table(['Role', 'Name', 'Decision', 'Date', 'Signature'],
      ['Chair', 'Systems Engineering', 'Safety / Quality', 'Project Manager'].map((role) => [role, '', '', '', '']))
  ].join('\n');
}
