#!/usr/bin/env node
/**
 * Seed the FICTIONAL, SAMPLE-labelled PEGASUS mission into a Jira project.
 *
 *   node tools/seed-pegasus.mjs [PROJECT_KEY]            dry run (default, changes nothing)
 *   node tools/seed-pegasus.mjs [PROJECT_KEY] --apply    really create issues + properties
 *
 * Credentials come from environment variables (never from arguments, never printed):
 *   JIRA_SITE       e.g. https://your-site.atlassian.net
 *   JIRA_EMAIL      the Atlassian account email
 *   JIRA_API_TOKEN  an API token for that account
 * Without credentials the script prints the offline plan only.
 *
 * The same logic runs from the "Load PEGASUS sample mission" button on the Jira page.
 */
import { createJira } from '../src/jira.js';
import { seedSample } from '../src/service.js';
import { SAMPLE_EVIDENCE, sampleIssueSummary, SAMPLE_BASELINE } from '../src/sample-mission.js';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const key = (args.find((a) => !a.startsWith('--')) || 'PEGASUS').toUpperCase();
const { JIRA_SITE, JIRA_EMAIL, JIRA_API_TOKEN } = process.env;

if (!JIRA_SITE || !JIRA_EMAIL || !JIRA_API_TOKEN) {
  console.log(`[offline plan] No JIRA_SITE / JIRA_EMAIL / JIRA_API_TOKEN set, so Jira was NOT contacted.`);
  console.log(`Would write project property missionpulse.mission (baseline ${SAMPLE_BASELINE}) in ${key} and create:`);
  SAMPLE_EVIDENCE.forEach((e) => console.log(`  - ${sampleIssueSummary(e)}  (labels: mp-evidence, SAMPLE)`));
  process.exit(apply ? 1 : 0); // --apply without credentials is an error, not a silent success
}

const auth = Buffer.from(`${JIRA_EMAIL}:${JIRA_API_TOKEN}`).toString('base64');
const base = JIRA_SITE.replace(/\/+$/, '');
const jira = createJira((path, opts) => fetch(base + path, { ...opts, headers: { ...opts.headers, Authorization: `Basic ${auth}` } }));

try {
  const result = await seedSample(jira, { missionKey: key, actor: JIRA_EMAIL, dryRun: !apply });
  console.log(JSON.stringify(result, null, 2));
  if (!apply) console.log('\nDry run only. Re-run with --apply to write to Jira.');
} catch (e) {
  console.error(`Seed failed: ${e.message}`);
  process.exit(1);
}
