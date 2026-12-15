/**
 * Program templates. They ONLY set the gate (review milestone) names; nothing else, and no
 * claim of compliance with any agency standard. Names are editable per mission later.
 */
export const TEMPLATES = [
  { key: 'spacecraft', label: 'Spacecraft / Satellite (NASA-style gate names)', phases: ['SRR', 'PDR', 'CDR', 'TRR', 'FRR', 'Launch'] },
  { key: 'esa', label: 'ESA-style gate names', phases: ['SRR', 'PDR', 'CDR', 'QR', 'AR'] },
  { key: 'launcher', label: 'Launch vehicle', phases: ['SRR', 'PDR', 'CDR', 'FRR', 'Launch'] },
  { key: 'ground', label: 'Ground segment', phases: ['SRR', 'PDR', 'CDR', 'TRR', 'ORR'] }
];
export const templateByKey = (key) => TEMPLATES.find((t) => t.key === key) || null;
