/**
 * FICTIONAL sample mission "PEGASUS". Nothing here refers to a real spacecraft,
 * company or ICD. It exists so judges and new users can see the gate working.
 */
export const SAMPLE_LABEL = 'SAMPLE';

export const SAMPLE_BASELINE = 'ICD-POWER-003';

/** Six evidence items, all ACCEPTED against the baseline, so the gate starts CLEARED. */
export const SAMPLE_EVIDENCE = [
  { evidenceId: 'EV-001', title: 'Proximity sensor FOV coverage verification', parameters: ['sensor.fov'], requirementId: 'REQ-SEN-010', method: 'Test', subsystem: 'Sensors', radiationSensitive: true },
  { evidenceId: 'EV-002', title: 'GNC simulation with sensor model', parameters: ['sensor.fov', 'gnc.control_gain'], requirementId: 'REQ-GNC-024', method: 'Analysis', subsystem: 'GNC' },
  { evidenceId: 'EV-003', title: 'Docking adapter clearance angles', parameters: ['dock.clearance_deg'], requirementId: 'REQ-STR-007', method: 'Inspection', subsystem: 'Structures' },
  { evidenceId: 'EV-004', title: 'Power budget verification', parameters: ['power.budget_w'], requirementId: 'REQ-PWR-012', method: 'Analysis', subsystem: 'Power' },
  { evidenceId: 'EV-005', title: 'Thermal vacuum test report', parameters: ['thermal.max_c'], requirementId: 'REQ-THM-003', method: 'Test', subsystem: 'Thermal' },
  { evidenceId: 'EV-006', title: 'Battery bus redundancy analysis', parameters: ['power.redundancy'], requirementId: 'REQ-PWR-015', method: 'Analysis', subsystem: 'Power' }
];

/** Bump when the sample's stored shape changes; the page offers "Update sample data" for older ones. */
// 3: pre-accepted sample items carry an acceptance record marked as a pre-accepted fictional sample.
export const SAMPLE_SCHEMA = 3;
export const GATE_REVIEW_SUMMARY = '[SAMPLE] Gate Review: CDR';

const DAY = 86400000;
/** Fields every sample evidence record gets (test window only for radiation-sensitive items). */
export function sampleMeta(e, nowMs) {
  return {
    requirementId: e.requirementId, method: e.method, subsystem: e.subsystem,
    radiationSensitive: !!e.radiationSensitive,
    testWindow: e.radiationSensitive ? { start: new Date(nowMs - 6 * 3600000).toISOString(), end: new Date(nowMs + 6 * 3600000).toISOString() } : null
  };
}

/** What the "Use sample ICD-POWER-004" button pre-fills in the register form. */
export const SAMPLE_NEXT_REVISION = {
  id: 'ICD-POWER-004',
  summary: 'SAMPLE: wider proximity sensor FOV, higher power budget, hot-standby bus',
  changesText: [
    'sensor.fov: 60 deg -> 75 deg',
    'power.budget_w: 85 -> 92',
    'power.redundancy: single string -> hot standby'
  ].join('\n')
};

/** The mission property written on first run. */
export function sampleMission(key, now, actor) {
  return {
    key, name: 'Mission PEGASUS (SAMPLE - fictional)', sample: true, schema: SAMPLE_SCHEMA,
    vehicle: 'PEGASUS-1 (fictional demo vehicle)',
    reviewDate: new Date(Date.parse(now) + 21 * DAY).toISOString().slice(0, 10),
    lifecycle: { phases: ['PDR', 'CDR', 'TRR', 'FRR', 'Launch'], current: 'CDR' },
    gateReviewIssue: null,
    baseline: SAMPLE_BASELINE,
    revisions: [{
      id: SAMPLE_BASELINE, summary: 'SAMPLE baseline power interface', changes: [{ parameter: 'baseline', from: null, to: 'initial release' }],
      registeredAt: now, registeredBy: actor
    }]
  };
}

export const sampleIssueSummary = (e) => `[SAMPLE] ${e.evidenceId} - ${e.title}`;
export const sampleIssueLines = (e) => [
  'FICTIONAL SAMPLE evidence item created by MissionPulse for demonstration.',
  `Covers interface parameters: ${e.parameters.join(', ')}.`
];
/**
 * The acceptance record of a PRE-ACCEPTED sample item. It says plainly that no human accepted it: the fictional sample
 * starts accepted so the demo gate starts CLEARED. `by` is not a person; `preAcceptedSample` marks it for tools and UI.
 */
export const preAcceptedSampleRecord = (e, now) => ({
  by: 'MissionPulse sample loader (no human acceptance)', at: now, baseline: SAMPLE_BASELINE, method: e.method,
  rationale: 'Pre-accepted fictional sample: loaded as ACCEPTED so the demo starts CLEARED. Not a real acceptance.',
  preAcceptedSample: true
});
export const sampleProperty = (e, actor, now) => ({
  evidenceId: e.evidenceId, status: 'ACCEPTED', revision: SAMPLE_BASELINE, parameters: e.parameters,
  reason: null, reverifyTask: null, decidedBy: actor, decidedAt: now, ...sampleMeta(e, Date.parse(now)),
  acceptance: preAcceptedSampleRecord(e, now)
});
