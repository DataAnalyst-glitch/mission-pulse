import { ridOverdue } from './gate.js';
/** Daily Gate Brief text (pure). Posted as ONE comment per day on the Gate Review issue. */

/** Marker so a brief for a given day can be recognised and never posted twice. */
export const briefMarker = (dateIso) => `MissionPulse daily brief ${dateIso}`;

export function buildBrief({ date, gate, previousOpenIds, openTasks, weather }) {
  const prev = new Set(previousOpenIds || []);
  const openIds = gate.openItems.map((i) => i.evidenceId);
  const newBlockers = openIds.filter((id) => !prev.has(id));
  const lines = [
    briefMarker(date),
    `Gate: ${gate.gate} for ${gate.baseline}. Readiness ${gate.completeness}% (${gate.accepted}/${gate.total} evidence items accepted and valid).`,
    newBlockers.length > 0
      ? `New blockers since the last brief: ${newBlockers.join(', ')}.`
      : 'No new blockers since the last brief.',
    (gate.counts.IMPACT_ASSESSMENT_REQUIRED || 0) > 0
      ? `Awaiting impact assessment: ${gate.counts.IMPACT_ASSESSMENT_REQUIRED} evidence item(s).`
      : 'Awaiting impact assessment: none.',
    `Open re-verification tasks: ${openTasks}.`,
    (gate.openRids || []).length > 0
      ? `Open RIDs: ${gate.openRids.length} (${gate.openRids.map((r) => r.key + (ridOverdue(r) ? ' OVERDUE' : '')).join(', ')}).`
      : 'Open RIDs: none.',
    weather && weather.status === 'OK'
      ? `Space environment: NOAA flare class ${weather.flareClass}, observed ${weather.observedAt} (source: ${weather.source}).`
      : 'Space environment: NOAA data unavailable at brief time (this is not an all-clear).',
    'Human review required. This brief reports status only; the review board decides the gate.'
  ];
  return { lines, newBlockers, openIds };
}
