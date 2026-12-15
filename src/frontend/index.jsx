/**
 * "Mission Gate" workspace (UI Kit): a Jira project page with five tabs.
 * It contains NO gate logic: it shows what the backend computed and sends human clicks back.
 *
 * Text inputs are UNCONTROLLED on purpose (defaultValue + onChange). With a controlled `value`,
 * every keystroke round-trips through the UI Kit bridge and fast typing/pasting lost characters.
 * To reset or pre-fill a field we change its `key`, which remounts it with a new defaultValue.
 */
import React, { useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  BarChart, Box, Button, CodeBlock, DatePicker, DynamicTable, Heading, Inline, Link, Lozenge, ProgressBar,
  ProgressTracker, SectionMessage, Select, Spinner, Stack, Tab, TabList, TabPanel, Tabs, Text,
  Textfield, TextArea, User, UserPicker, xcss
} from '@forge/react';
import { invoke } from '@forge/bridge';
import {
  EvidenceActions, StatusCell, SEVERITY_APPEARANCE, STATUS_LABEL, fmt, friendly, withTimeout, isProblem, noticeFor
} from './common';

const tone = (bg) => xcss({ backgroundColor: bg, padding: 'space.300', borderRadius: 'border.radius' });
const bannerBlocked = tone('color.background.danger');
const bannerCleared = tone('color.background.success');
const card = xcss({ borderColor: 'color.border', borderStyle: 'solid', borderWidth: 'border.width', padding: 'space.200', borderRadius: 'border.radius' });

const head = (cols) => ({ cells: cols.map((c) => ({ key: c, content: c })) });
const T = ({ children }) => <Text>{children}</Text>;
const opt = (v) => ({ label: v, value: v });
const RID_APPEARANCE = { Critical: 'removed', Major: 'moved', Minor: 'default' };

const App = () => {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [notice, setNotice] = useState(null);
  // evidence matrix
  const [note, setNote] = useState('');
  const [noteKey, setNoteKey] = useState(0);
  const [fSub, setFSub] = useState(null);
  const [fStatus, setFStatus] = useState(null);
  // revision form (uncontrolled inputs; formKey remounts them when "Use sample" pre-fills)
  const [revId, setRevId] = useState('');
  const [revSummary, setRevSummary] = useState('');
  const [revChanges, setRevChanges] = useState('');
  const [formKey, setFormKey] = useState(0);
  const [impact, setImpact] = useState(null);
  const [fromId, setFromId] = useState('');
  const [toId, setToId] = useState('');
  // confluence pack
  const [spaces, setSpaces] = useState(null);
  const [space, setSpace] = useState(null);
  const [packResult, setPackResult] = useState(null);
  // onboarding form
  const [setup, setSetup] = useState({ name: '', vehicle: '', baseline: '', reviewDate: '', label: 'verification', jql: '' });
  const [sTemplate, setSTemplate] = useState(null);
  const [sGate, setSGate] = useState(null);
  const [adoptPreview, setAdoptPreview] = useState(null);
  // RID form + edit mission
  const [rid, setRid] = useState({ title: '', description: '', dueDate: '' });
  const [ridOwner, setRidOwner] = useState(null);
  // impact assessment (disposition) note; remounted with noteKey2 after each save
  const [dispoNote, setDispoNote] = useState('');
  const [dispoKey, setDispoKey] = useState(0);
  const [ridSeverity, setRidSeverity] = useState({ label: 'Major', value: 'Major' });
  const [ridKey, setRidKey] = useState(0);
  const [edit, setEdit] = useState({ name: null, vehicle: null, reviewDate: null, label: 'verification', jql: '' });
  const [editGate, setEditGate] = useState(null);

  /** onChange handler factory: functional update so fast typing never loses a character. */
  const field = (setter) => (name) => (e) => { const v = e.target.value; setter((prev) => ({ ...prev, [name]: v })); };

  /** Load page data. Any failure becomes a visible error state instead of a spinner. */
  const load = async () => {
    try { setData(await withTimeout(invoke('ui-load'))); } catch (e) { setData({ status: 'ERROR', message: friendly(e) }); }
  };
  useEffect(() => { load(); }, []);

  /**
   * Run a backend call, refresh the page data, THEN show the outcome.
   *
   * Why this order (task 4, "first click did not register"): this used to show the success message first and keep
   * `busy` (which disables every button) until the page data had reloaded. People saw "recorded", clicked the next
   * button, and that click landed on a still-disabled button and was dropped. Now the message and the re-enabled
   * buttons appear together, a visible "Saving..." shows while the request runs, and `inFlight` (a ref, so it is
   * never stale inside a click handler) makes a second click during a request a harmless no-op instead of a race.
   *
   * Returns the backend answer, or null if nothing ran. Callers clear their note field only when `!isProblem(res)`.
   */
  const act = async (name, payload, okTitle) => {
    if (inFlight.current) return null;
    inFlight.current = true;
    setBusy(true);
    setNotice(null);
    let outcome = null;
    let res = null;
    try {
      res = await withTimeout(invoke(name, payload));
      outcome = noticeFor(res, okTitle);
      await load();
    } catch (e) {
      outcome = { appearance: 'error', title: 'Something went wrong', text: friendly(e) };
    } finally {
      // One batch: notice visible and buttons enabled at the same moment.
      inFlight.current = false;
      setNotice(outcome);
      setBusy(false);
    }
    return res;
  };
  const review = (e, decision) => act('ui-review-evidence', { evidenceId: e.evidenceId, decision, reason: note },
    () => `${e.evidenceId}: ${decision === 'SUBMITTED' ? 'submitted for review' : decision.toLowerCase()}`).then((res) => { if (res && !isProblem(res)) { setNote(''); setNoteKey((k) => k + 1); } });
  const noticeBox = notice && <SectionMessage appearance={notice.appearance} title={notice.title}>{notice.text && <Text>{notice.text}</Text>}</SectionMessage>;
  // Shown while a request runs: buttons are disabled, and the person can see why.
  const savingBox = busy && <Inline space="space.100" alignBlock="center"><Spinner size="small" label="Saving" /><Text>Saving to Jira... buttons are disabled until this finishes.</Text></Inline>;
  const seedButton = (label) => (
    <Button appearance={label.startsWith('Update') ? 'primary' : 'default'} isDisabled={busy}
      onClick={() => act('ui-seed', {}, (r) => `Sample ready: ${r.created.length} issue(s) created, ${r.recordsWritten || 0} existing record(s) updated (${r.metadataUpdated || 0} with metadata, ${r.backfilled ? r.backfilled.length : 0} with an acceptance record)`)}>
      {label}
    </Button>
  );

  if (!data) return <Spinner label="Loading mission data from Jira" />;

  // ---------------- error state: say what failed, still offer retry
  if (data.status === 'ERROR') {
    return (
      <Stack space="space.200">
        <Heading size="large">Mission Gate</Heading>
        <SectionMessage appearance="error" title="Could not load mission data">
          <Text>{data.message}</Text>
          <Text>Creating a mission and registering revisions write Jira project properties, which needs the "Administer projects" permission.</Text>
        </SectionMessage>
        {noticeBox}
        <Inline space="space.100">
          <Button isDisabled={busy} onClick={() => { setData(null); load(); }}>Retry</Button>
        </Inline>
      </Stack>
    );
  }

  const w = data.weather;
  const weatherCard = (
    <Box xcss={card}>
      <Stack space="space.100">
        <Heading size="small">Space environment (NOAA, live)</Heading>
        {w.status === 'OK' ? (
          <Inline space="space.100" alignBlock="center">
            <Lozenge appearance={SEVERITY_APPEARANCE[w.severity] || 'default'} isBold>{w.flareClass}</Lozenge>
            <Text>{w.message}</Text>
          </Inline>
        ) : <Text>{w.message}</Text>}
        <Text size="small">Source: {w.source}. Observed {fmt(w.observedAt)}; retrieved {fmt(w.retrievedAt)}.</Text>
        <Link href={w.sourceUrl}>NOAA data feed</Link>
      </Stack>
    </Box>
  );

  // ---------------- first run: set up YOUR mission, or try the sample
  if (data.status === 'NOT_CONFIGURED') {
    const tpl = data.templates.find((t) => t.key === (sTemplate && sTemplate.value));
    const setupPayload = () => ({
      name: setup.name, vehicle: setup.vehicle, baseline: setup.baseline, reviewDate: setup.reviewDate,
      template: sTemplate && sTemplate.value, currentGate: sGate && sGate.value, label: setup.label, jql: setup.jql
    });
    const ready = setup.name.trim() && setup.baseline.trim() && sTemplate;
    const onSetup = field(setSetup);
    return (
      <Stack space="space.200">
        <Heading size="large">Mission Gate</Heading>
        <SectionMessage appearance="information" title={`No MissionPulse mission in project ${data.missionId} yet`}>
          <Text>Set up your own mission from your existing Jira issues, or try the fictional sample first.</Text>
        </SectionMessage>
        {savingBox}
        {noticeBox}
        <Box xcss={card}>
          <Stack space="space.150">
            <Heading size="medium">Set up your mission</Heading>
            <Text>The template only sets gate (review milestone) names. It is not a compliance claim; you can edit everything later.</Text>
            <Select placeholder="Program template" value={sTemplate} onChange={(o) => { setSTemplate(o); setSGate(null); }}
              options={data.templates.map((t) => ({ label: t.label, value: t.key }))} />
            {tpl && <Text>Gates: {tpl.phases.join(' > ')}</Text>}
            {tpl && <Select placeholder={`Current gate (default ${tpl.phases[0]})`} value={sGate} onChange={setSGate} options={tpl.phases.map(opt)} />}
            <Textfield placeholder="Mission name" defaultValue={setup.name} onChange={onSetup('name')} />
            <Textfield placeholder="Vehicle (optional)" defaultValue={setup.vehicle} onChange={onSetup('vehicle')} />
            <Textfield placeholder="Current ICD baseline, e.g. ICD-POWER-003" defaultValue={setup.baseline} onChange={onSetup('baseline')} />
            <DatePicker placeholder="Next review date (optional)" onChange={(v) => setSetup((p) => ({ ...p, reviewDate: v }))} />
            <Heading size="small">Evidence: adopt your existing issues</Heading>
            <Text>Issues with this label become evidence items with status MISSING until a person submits real evidence. Nothing is invented.</Text>
            <Textfield placeholder="Label (default: verification)" defaultValue={setup.label} onChange={onSetup('label')} />
            <Textfield placeholder="Or your own JQL (replaces the label), e.g. issuetype = Task" defaultValue={setup.jql} onChange={onSetup('jql')} />
            <Button isDisabled={busy} onClick={async () => {
              setBusy(true); setAdoptPreview(null);
              try { setAdoptPreview(await withTimeout(invoke('ui-setup-preview', { label: setup.label, jql: setup.jql }))); } catch (e) { setAdoptPreview({ status: 'ERROR', message: friendly(e) }); } finally { setBusy(false); }
            }}>Check matching issues</Button>
            {adoptPreview && adoptPreview.status === 'ERROR' && <SectionMessage appearance="error" title="Cannot search"><Text>{adoptPreview.message}</Text></SectionMessage>}
            {adoptPreview && adoptPreview.status === 'OK' && (
              <SectionMessage appearance={adoptPreview.willAdopt > 0 ? 'success' : 'warning'} title={`${adoptPreview.found} issue(s) found; ${adoptPreview.willAdopt} will be adopted as evidence`}>
                {adoptPreview.examples.map((x) => <Text key={x.key}>{x.key}: {x.title}</Text>)}
                {adoptPreview.leftOver > 0 && <Text>{adoptPreview.leftOver} more match; only the first 50 are adopted per click. Use "Edit mission" later to adopt the rest.</Text>}
                {adoptPreview.willAdopt === 0 && <Text>Nothing matches. You can still create the mission and add the label to issues later.</Text>}
              </SectionMessage>
            )}
            <Button appearance="primary" isDisabled={busy || !ready}
              onClick={async () => {
                const r = await act('ui-setup-create', setupPayload(), (x) => `Mission created: ${x.adopted.length} existing issue(s) adopted as evidence (MISSING)`);
                if (r && r.status === 'CREATED') {
                  setNotice({ appearance: 'success', title: `Mission created: ${r.adopted.length} existing issue(s) adopted as evidence (MISSING)`,
                    text: `Next: open the Evidence Matrix; on each evidence issue set its details in the MissionPulse panel; engineers submit real evidence; reviewers accept or reject. Gate Review issue: ${r.gateReviewIssue}.` });
                }
              }}>
              Create mission
            </Button>
            {!ready && <Text size="small">Choose a template, and enter a mission name and ICD baseline to enable Create mission.</Text>}
          </Stack>
        </Box>
        <Box xcss={card}>
          <Stack space="space.100">
            <Heading size="medium">Try with sample mission</Heading>
            <Text>Creates clearly labelled FICTIONAL [SAMPLE] issues (6 evidence items and a Gate Review issue) so you can explore without touching real work.</Text>
            {seedButton('Load PEGASUS sample mission')}
          </Stack>
        </Box>
        {weatherCard}
      </Stack>
    );
  }

  const g = data.gate;
  const blocked = g.status !== 'CLEARED';
  const dRev = data.daysToReview;
  const reviewText = dRev === null ? 'no review date set' : dRev >= 0 ? `${dRev} day(s) to review (${data.reviewDate})` : `review date passed ${-dRev} day(s) ago (${data.reviewDate})`;
  const advisories = data.evidence.filter((e) => e.advisory);

  // ---------------- tab 2: evidence matrix (filters applied here, display only)
  const shown = data.evidence
    .filter((e) => !fSub || e.subsystem === fSub.value)
    .filter((e) => !fStatus || e.status === fStatus.value)
    .sort((a, b) => (a.status === 'ACCEPTED') - (b.status === 'ACCEPTED'));
  const matrixRows = shown.map((e) => ({
    key: e.evidenceId,
    cells: [
      { key: 'req', content: <T>{e.requirementId || '-'}</T> },
      { key: 'ev', content: <T>{e.evidenceId}: {e.title.replace(/^\[SAMPLE\] EV-\d+ - /, '')}</T> },
      { key: 'm', content: <T>{e.method || '-'}</T> },
      { key: 's', content: <T>{e.subsystem || '-'}</T> },
      // Revision = what the item was verified against, plus WHY that still counts (or not) for the active baseline.
      { key: 'r', content: (
        <Stack space="space.025">
          <T>{e.verifiedAgainst || 'n/a'}</T>
          {e.revisionValidity && e.revisionValidity.basis !== 'NO_IMPACT' && <Text size="small">{e.revisionValidity.text}</Text>}
          {/* NO IMPACT: one inline line, "... disposition by [user chip])", no stray colon */}
          {e.revisionValidity && e.revisionValidity.basis === 'NO_IMPACT' && (
            <Inline space="space.050" alignBlock="center" shouldWrap>
              <Text size="small">{`${e.status === 'ACCEPTED' ? 'Valid' : 'Submitted; would be valid once accepted'} for ${data.baseline} (no impact from ${e.revisionValidity.viaRevisions.join(', ')}, disposition by`}</Text>
              {e.revisionValidity.decidedBy.map((a) => <User key={a} accountId={a} />)}
              <Text size="small">)</Text>
            </Inline>
          )}
        </Stack>) },
      { key: 'st', content: <StatusCell e={e} /> },
      { key: 'o', content: <T>{e.owner || 'Unassigned'}</T> },
      { key: 'j', content: <Link href={`/browse/${e.jiraIssue}`}>{e.jiraIssue}</Link> },
      { key: 'a', content: <EvidenceActions e={e} busy={busy} note={note} onAct={(d) => review(e, d)} /> }
    ]
  }));

  // ---------------- tab 3: revision impact
  const revs = data.revisions;
  const cFrom = fromId || (revs.length > 1 ? revs[revs.length - 2].id : revs[0].id);
  const cTo = toId || data.baseline;
  const fi = revs.findIndex((r) => r.id === cFrom);
  const ti = revs.findIndex((r) => r.id === cTo);
  const diff = fi >= 0 && ti > fi ? revs.slice(fi + 1, ti + 1).flatMap((r) => r.changes.map((c) => ({ ...c, revision: r.id }))) : [];
  const registerPayload = (dryRun) => ({ revisionId: revId, summary: revSummary, changesText: revChanges, dryRun });
  const rec = data.latestImpact;
  const showingResult = impact && impact.blastRadius;
  const blast = showingResult ? impact.blastRadius : rec.blast;
  const blastTitle = showingResult ? `${impact.status === 'PREVIEW' ? 'Preview of' : 'Impact of'} ${impact.revisionId}` : `Latest revision ${rec.revisionId} (${rec.state || 'as recorded when it was registered'})`;
  const blastText = showingResult ? 'Affected evidence items per subsystem.'
    : rec.count === 0 ? 'No evidence was affected when this revision was registered (a baseline, or no evidence covers the changed parameters).'
      : `${rec.count} affected when registered; ${rec.resolved} resolved since (${rec.reverified} re-verified and accepted again, ${rec.noImpact} assessed no impact), ${rec.stillOpen} still open. Source: ${rec.source}.`;
  const onRid = field(setRid);
  const onEdit = field(setEdit);
  const currentGateSel = editGate || (data.currentGate ? opt(data.currentGate) : null);

  return (
    <Stack space="space.200">
      {/* ---- Mission header */}
      <Inline spread="space-between" alignBlock="center" shouldWrap>
        <Stack space="space.050">
          <Heading size="large">{data.missionName}</Heading>
          <Text>
            Vehicle: {data.vehicle || 'n/a'} | Current gate: {data.currentGate || 'n/a'} | Active ICD baseline: {data.baseline}{data.proposedRevisions.length > 0 ? ` | Proposed: ${data.proposedRevisions.join(', ')}` : ''} | {reviewText}
          </Text>
        </Stack>
        <Inline space="space.100" alignBlock="center">
          {data.sample && <Lozenge appearance="new">SAMPLE DATA - FICTIONAL</Lozenge>}
          <Lozenge appearance={blocked ? 'removed' : 'success'} isBold>GATE {g.status}</Lozenge>
        </Inline>
      </Inline>
      <ProgressTracker items={data.lifecycle} label={`Mission gates: ${data.phases.join(', ')}`} />
      {savingBox}
      {noticeBox}
      {data.sampleNeedsUpdate && (
        <SectionMessage appearance="information" title="This sample was created by an older version">
          <Text>Update it to add requirement ids, verification methods, subsystems, a review date and the Gate Review issue. Evidence statuses are not changed.</Text>
          {seedButton('Update sample data')}
        </SectionMessage>
      )}

      <Tabs id="workspace">
        <TabList>
          <Tab>Gate Overview</Tab>
          <Tab>Evidence Matrix</Tab>
          <Tab>Revision Impact</Tab>
          <Tab>Review Board</Tab>
          <Tab>Audit Trail</Tab>
        </TabList>

        {/* ================= Tab 1: Gate Overview ================= */}
        <TabPanel>
          <Stack space="space.200">
            <Box xcss={blocked ? bannerBlocked : bannerCleared}>
              <Stack space="space.100">
                <Inline space="space.200" alignBlock="center">
                  <Lozenge appearance={blocked ? 'removed' : 'success'} isBold>{g.status}</Lozenge>
                  <Heading size="medium">Readiness {g.completeness}%: {g.accepted} of {g.total} evidence items valid for {data.baseline}</Heading>
                </Inline>
                <ProgressBar value={g.completeness / 100} appearance={blocked ? 'default' : 'success'} />
                <Text>{data.blockedBecause}</Text>
                {g.closedButUnverified.length > 0 && <Text>A closed Jira task is not verified evidence. Closed in Jira but without valid evidence: {g.closedButUnverified.join(', ')}.</Text>}
              </Stack>
            </Box>
            <Heading size="medium">Next actions</Heading>
            {data.nextActions.length === 0 ? <Text>No open evidence actions.</Text> : (
              <DynamicTable
                head={head(['Evidence', 'Action', 'Owner', 'Jira'])}
                rows={data.nextActions.map((a) => ({
                  key: a.evidenceId,
                  cells: [
                    { key: 'e', content: <Inline space="space.050"><T>{a.evidenceId}</T><Lozenge appearance={a.status === 'REVERIFY' ? 'moved' : a.status === 'REJECTED' ? 'removed' : 'default'}>{STATUS_LABEL[a.status]}</Lozenge></Inline> },
                    { key: 'a', content: <T>{a.action}</T> },
                    { key: 'o', content: <T>{a.owner}</T> },
                    { key: 'j', content: <Link href={`/browse/${a.issueKey}`}>{a.issueKey}</Link> }
                  ]
                }))}
              />
            )}
            <Heading size="medium">Open RIDs for gate {data.currentGate || 'n/a'}</Heading>
            {data.rids.length === 0 ? <Text>No open RIDs. (RID = Review Item Discrepancy.)</Text> : (
              <DynamicTable
                head={head(['RID', 'Title', 'Severity', 'Owner', 'Due', 'Jira status'])}
                rows={data.rids.map((r) => ({
                  key: r.rid,
                  cells: [
                    { key: 'k', content: <Link href={`/browse/${r.rid}`}>{r.rid}</Link> },
                    { key: 't', content: <T>{r.title}</T> },
                    { key: 's', content: <Lozenge appearance={RID_APPEARANCE[r.severity] || 'default'}>{r.severity || 'n/a'}</Lozenge> },
                    { key: 'o', content: <T>{r.owner || 'Unassigned'}</T> },
                    { key: 'du', content: r.overdue ? <Lozenge appearance="removed" isBold>OVERDUE {r.dueDate}</Lozenge> : <T>{r.dueDate || 'n/a'}</T> },
                    { key: 'st', content: <T>{r.status}</T> }
                  ]
                }))}
              />
            )}
            {advisories.length > 0 && (
              <SectionMessage appearance="warning" title="Space-weather advisory (status unchanged)">
                {advisories.map((e) => <Text key={e.evidenceId}>{e.evidenceId}: {e.advisory.message}</Text>)}
              </SectionMessage>
            )}
            {weatherCard}
          </Stack>
        </TabPanel>

        {/* ================= Tab 2: Evidence Matrix ================= */}
        <TabPanel>
          <Stack space="space.150">
            <Inline space="space.100" shouldWrap>
              <Select placeholder="All subsystems" isClearable value={fSub} onChange={setFSub}
                options={data.subsystems.map(opt)} />
              <Select placeholder="All statuses" isClearable value={fStatus} onChange={setFStatus}
                options={Object.keys(STATUS_LABEL).map((s) => ({ label: STATUS_LABEL[s], value: s }))} />
            </Inline>
            <Textfield key={`note${noteKey}`} placeholder="Review note: the acceptance rationale (required to accept) or the rejection reason (required to reject)" onChange={(e) => setNote(e.target.value)} />
            {shown.length === 0 ? <Text>No evidence matches these filters.</Text> : (
              <DynamicTable
                head={head(['Requirement', 'Evidence', 'Verification method', 'Subsystem', 'Revision', 'Status', 'Owner', 'Jira', 'Human review'])}
                rows={matrixRows}
              />
            )}
            <Heading size="medium">Traceability health</Heading>
            {data.gaps.length === 0 ? <Text>No traceability gaps.</Text> : (
              <Stack space="space.100">
                <Text>{data.gaps.length} traceability gap(s). Gaps are flags for the review board; they do not change a status by themselves.</Text>
                <DynamicTable
                  head={head(['Evidence', 'Traceability gap', 'Jira'])}
                  rows={data.gaps.map((x, i) => ({ key: `${x.evidenceId}-${x.gap}-${i}`, cells: [
                    { key: 'e', content: <T>{x.evidenceId}</T> },
                    { key: 'g', content: <T>{x.message}</T> },
                    { key: 'j', content: <Link href={`/browse/${x.issueKey}`}>{x.issueKey}</Link> }] }))}
                />
              </Stack>
            )}
            <Text size="small">Accept and Reject are human decisions recorded with your account; Accept stores an acceptance record (who, when, baseline, method, rationale). The person who submitted evidence cannot accept it. MissionPulse never accepts evidence by itself. Set requirement, verification method, subsystem and test window in the MissionPulse panel on each evidence issue.</Text>
          </Stack>
        </TabPanel>

        {/* ================= Tab 3: Revision Impact ================= */}
        <TabPanel>
          <Stack space="space.200">
            <Box xcss={card}>
              <Stack space="space.150">
                <Heading size="medium">Propose new ICD revision</Heading>
                <Text>Needs the "Administer projects" permission. A proposed revision (for example from a supplier) is stored as PROPOSED: the active baseline and every evidence status stay unchanged. Affected evidence needs an impact assessment by an engineer; only then does a project admin approve and activate it.</Text>
                {data.sampleRevision && (
                  <Button spacing="compact" onClick={() => { setRevId(data.sampleRevision.id); setRevSummary(data.sampleRevision.summary); setRevChanges(data.sampleRevision.changesText); setFormKey((k) => k + 1); }}>
                    Use sample {data.sampleRevision.id}
                  </Button>
                )}
                <Textfield key={`ri${formKey}`} placeholder="Revision id, e.g. ICD-POWER-004" defaultValue={revId} onChange={(e) => setRevId(e.target.value)} />
                <Textfield key={`rs${formKey}`} placeholder="Summary" defaultValue={revSummary} onChange={(e) => setRevSummary(e.target.value)} />
                <TextArea key={`rc${formKey}`} placeholder="One change per line: parameter: old -> new" defaultValue={revChanges} onChange={(e) => setRevChanges(e.target.value)} />
                <Inline space="space.100">
                  <Button isDisabled={busy || !revId || !revChanges}
                    onClick={async () => { if (inFlight.current) return; inFlight.current = true; setBusy(true); try { setImpact(await withTimeout(invoke('ui-propose-revision', registerPayload(true)))); } catch (e) { setImpact({ status: 'ERROR', message: friendly(e) }); } finally { inFlight.current = false; setBusy(false); } }}>
                    Preview impact
                  </Button>
                  <Button appearance="primary" isDisabled={busy || !revId || !revChanges}
                    onClick={async () => { const r = await act('ui-propose-revision', registerPayload(false), (x) => (x.status === 'ALREADY_REGISTERED' ? 'Revision was already registered. Nothing changed.' : `Revision proposed (active baseline unchanged): ${x.needAssessment} evidence item(s) need an impact assessment`)); if (r) setImpact(r); }}>
                    Propose revision
                  </Button>
                </Inline>
                {impact && isProblem(impact) && <SectionMessage appearance={impact.status === 'REFUSED' ? 'warning' : 'error'} title={impact.status === 'REFUSED' ? impact.title : 'Cannot use these values'}><Text>{impact.message}</Text></SectionMessage>}
                {impact && impact.impact && (
                  <Stack space="space.100">
                    <Heading size="small">{impact.status === 'PREVIEW' ? 'Impact preview (nothing saved)' : 'Impact'} of {impact.revisionId}: {impact.impact.affected.length} need an impact assessment, {impact.impact.unaffected.length} unaffected</Heading>
                    <DynamicTable
                      head={head(['Evidence', 'Subsystem', 'Jira issue', 'Was', 'Changed parameters'])}
                      rows={impact.impact.affected.map((a) => ({
                        key: a.evidenceId,
                        cells: [
                          { key: 'e', content: <T>{a.evidenceId}</T> }, { key: 'ss', content: <T>{a.subsystem || '-'}</T> },
                          { key: 'i', content: <Link href={`/browse/${a.issueKey}`}>{a.issueKey}</Link> },
                          { key: 's', content: <T>{a.currentStatus} on {a.verifiedAgainst}</T> },
                          { key: 'p', content: <T>{a.matchedParameters.join(', ')}</T> }
                        ]
                      }))}
                    />
                  </Stack>
                )}
              </Stack>
            </Box>

            <Box xcss={card}>
              <Stack space="space.150">
                <Heading size="medium">Impact assessment and disposition</Heading>
                <Text>For each affected evidence item an engineer records a disposition: RE-VERIFY REQUIRED, or NO IMPACT with an engineering rationale. Until then the item is IMPACT ASSESSMENT REQUIRED and, on the active baseline, blocks the gate. MissionPulse never decides it, and only RE-VERIFY REQUIRED items get tasks.</Text>
                {data.assessments.length === 0 ? <Text>Nothing awaits an impact assessment.</Text> : (
                  <Stack space="space.150">
                    <Textfield key={`dn${dispoKey}`} placeholder="Engineering rationale (required for No impact; optional for Re-verify required)" onChange={(e) => setDispoNote(e.target.value)} />
                    {data.assessments.map((a) => (
                      <Stack key={a.revisionId} space="space.100">
                        <Inline space="space.100" alignBlock="center" shouldWrap>
                          <Heading size="small">{a.revisionId}</Heading>
                          <Lozenge appearance={a.state === 'PROPOSED' ? 'new' : a.state === 'ACTIVE' ? 'success' : 'default'} isBold>{a.state}</Lozenge>
                          {a.summary && <Text>{a.summary}</Text>}
                        </Inline>
                        {a.state === 'PROPOSED' && (
                          <Inline space="space.100" alignBlock="center" shouldWrap>
                            <Text>{a.rows.filter((r) => !r.disposition).length} of {a.rows.length} still need a disposition. Activating with open assessments is allowed; the gate then blocks until they are done.</Text>
                            <Button appearance="primary" isDisabled={busy}
                              onClick={() => act('ui-activate-revision', { revisionId: a.revisionId }, (x) => `${x.revisionId} is now ACTIVE. Gate ${x.gateAfter}; ${x.awaitingAssessment} awaiting impact assessment`)}>
                              Approve and activate {a.revisionId}
                            </Button>
                          </Inline>
                        )}
                        <DynamicTable
                          head={head(['Evidence', 'Subsystem', 'Changed parameters', 'Disposition', 'Engineer decision'])}
                          rows={a.rows.map((r) => ({ key: `${a.revisionId}-${r.evidenceId}`, cells: [
                            { key: 'e', content: <Inline space="space.050"><T>{r.evidenceId}</T><Link href={`/browse/${r.issueKey}`}>{r.issueKey}</Link></Inline> },
                            { key: 's', content: <T>{r.subsystem || '-'}</T> },
                            { key: 'p', content: <T>{r.parameters.join(', ')}</T> },
                            { key: 'd', content: r.disposition
                              ? <Stack space="space.025"><Lozenge appearance={r.disposition.decision === 'NO_IMPACT' ? 'success' : 'moved'}>{r.disposition.decision === 'NO_IMPACT' ? 'NO IMPACT' : 'RE-VERIFY REQUIRED'}</Lozenge>{r.disposition.by ? <User accountId={r.disposition.by} /> : null}<Text size="small">{fmt(r.disposition.at)}</Text>{r.disposition.rationale && <Text size="small">{r.disposition.rationale}</Text>}</Stack>
                              : <Lozenge appearance="new">AWAITING ASSESSMENT</Lozenge> },
                            { key: 'a', content: (
                              <Inline space="space.050">
                                <Button spacing="compact" isDisabled={busy}
                                  onClick={() => act('ui-record-disposition', { evidenceId: r.evidenceId, revisionId: a.revisionId, decision: 'REVERIFY_REQUIRED', rationale: dispoNote }, () => `${r.evidenceId}: re-verify required (recorded)`).then((res) => { if (res && !isProblem(res)) { setDispoNote(''); setDispoKey((k) => k + 1); } })}>
                                  Re-verify required
                                </Button>
                                <Button spacing="compact" isDisabled={busy || dispoNote.trim().length < 10}
                                  onClick={() => act('ui-record-disposition', { evidenceId: r.evidenceId, revisionId: a.revisionId, decision: 'NO_IMPACT', rationale: dispoNote }, () => `${r.evidenceId}: no impact (recorded with rationale)`).then((res) => { if (res && !isProblem(res)) { setDispoNote(''); setDispoKey((k) => k + 1); } })}>
                                  No impact
                                </Button>
                              </Inline>) }] }))}
                        />
                      </Stack>
                    ))}
                  </Stack>
                )}
              </Stack>
            </Box>

            <Box xcss={card}>
              <Stack space="space.100">
                <Heading size="medium">Blast radius: {blastTitle}</Heading>
                <Text>{blastText}</Text>
                {blast.length > 0 && <BarChart data={blast} xAccessor="subsystem" yAccessor="count" height={200} />}
              </Stack>
            </Box>

            {data.pendingTasks > 0 && (
              <SectionMessage appearance="warning" title={`${data.pendingTasks} evidence item(s) an engineer marked RE-VERIFY REQUIRED have no task for ${data.baseline}`}>
                <Text>Nothing is created until you click. Only RE-VERIFY REQUIRED items get a task. Tasks are plain Jira tasks; they never accept evidence or clear the gate.</Text>
                <Button appearance="primary" isDisabled={busy}
                  onClick={() => act('ui-create-tasks', { revisionId: data.baseline, confirm: true }, (r) => `Created ${r.created ? r.created.length : 0} re-verification task(s)`)}>
                  Create {data.pendingTasks} re-verification tasks
                </Button>
              </SectionMessage>
            )}

            <Box xcss={card}>
              <Stack space="space.100">
                <Heading size="medium">ICD diff</Heading>
                <Text>{revs.map((r) => `${r.id}: ${r.state}`).join(' | ')}</Text>
                <Inline space="space.100">
                  <Select placeholder="From" value={opt(cFrom)} onChange={(o) => o && setFromId(o.value)} options={revs.map((r) => opt(r.id))} />
                  <Select placeholder="To" value={opt(cTo)} onChange={(o) => o && setToId(o.value)} options={revs.map((r) => opt(r.id))} />
                </Inline>
                {diff.length === 0 ? <Text>Choose two registered revisions (older first) to see what changed.</Text> : (
                  <DynamicTable
                    head={head(['Revision', 'Parameter', 'From', 'To'])}
                    rows={diff.map((c, i) => ({ key: `${c.revision}-${i}`, cells: [
                      { key: 'r', content: <T>{c.revision}</T> }, { key: 'p', content: <T>{c.parameter}</T> },
                      { key: 'f', content: <T>{c.from || '(new)'}</T> }, { key: 't', content: <T>{c.to}</T> }] }))}
                  />
                )}
              </Stack>
            </Box>
          </Stack>
        </TabPanel>

        {/* ================= Tab 4: Review Board ================= */}
        <TabPanel>
          <Stack space="space.200">
            <SectionMessage appearance="discovery" title="Decision by the review board, not by MissionPulse">
              <Text>MissionPulse applies fixed rules to Jira data. It never accepts evidence, closes RIDs or clears a gate by itself.</Text>
            </SectionMessage>
            <Heading size="medium">Gate summary (select the text to copy it)</Heading>
            <CodeBlock text={data.packSummary} language="text" />
            {data.gateReviewIssue && (
              <Stack space="space.050">
                <Inline space="space.100" alignBlock="center">
                  <Text>Gate Review issue:</Text>
                  <Link href={`/browse/${data.gateReviewIssue}`}>{`${data.gateReviewIssue}`}</Link>
                </Inline>
                <Text>Gate Guard (if added to its workflow) blocks moving it to Done while the gate is not CLEARED; MissionPulse posts one daily brief there.</Text>
              </Stack>
            )}

            <Box xcss={card}>
              <Stack space="space.100">
                <Heading size="medium">Raise RID (Review Item Discrepancy)</Heading>
                <Text>Creates a Jira issue labelled RID for the current gate ({data.currentGate || 'n/a'}). While it is open the gate stays BLOCKED. People close RIDs in Jira; MissionPulse only reads their status.</Text>
                <Textfield key={`rt${ridKey}`} placeholder="RID title" defaultValue="" onChange={onRid('title')} />
                <TextArea key={`rd${ridKey}`} placeholder="Description" defaultValue="" onChange={onRid('description')} />
                <Select value={ridSeverity} onChange={(o) => o && setRidSeverity(o)} options={data.ridSeverities.map(opt)} />
                <DatePicker placeholder="Due date (optional)" onChange={(v) => setRid((p) => ({ ...p, dueDate: v }))} />
                <UserPicker label="Owner (optional; Jira assignee)" name="ridOwner" onChange={(u) => setRidOwner(u && u.id ? u.id : null)} />
                <Button appearance="primary" isDisabled={busy || !rid.title.trim()}
                  onClick={async () => {
                    const r = await act('ui-raise-rid', { title: rid.title, description: rid.description, severity: ridSeverity.value, dueDate: rid.dueDate, ownerAccountId: ridOwner }, (x) => `RID ${x.rid} raised for gate ${x.gate}`);
                    if (r && r.status === 'RAISED') { setRid({ title: '', description: '', dueDate: '' }); setRidKey((k) => k + 1); }
                  }}>
                  Raise RID
                </Button>
                {data.rids.length === 0 ? <Text>No open RIDs for this gate.</Text> : data.rids.map((r) => (
                  <Inline key={r.rid} space="space.100" alignBlock="center" shouldWrap>
                    <Link href={`/browse/${r.rid}`}>{r.rid}</Link>
                    <Lozenge appearance={RID_APPEARANCE[r.severity] || 'default'}>{r.severity || 'n/a'}</Lozenge>
                    <Text>{r.title} | owner: {r.owner || 'Unassigned'} | due: {r.dueDate || 'n/a'} | {r.status}</Text>
                    {r.overdue && <Lozenge appearance="removed" isBold>OVERDUE</Lozenge>}
                  </Inline>
                ))}
              </Stack>
            </Box>

            <Box xcss={card}>
              <Stack space="space.100">
                <Heading size="medium">Publish Gate Review Pack to Confluence</Heading>
                <Text>Creates or updates ONE page titled "{data.packTitle}" in the space you choose: mission, gate, readiness, evidence matrix, revision diff, open items, open RIDs, NOAA snapshot and a blank sign-off table. This needs a Confluence site and the "Allow access" consent for Confluence.</Text>
                <Button isDisabled={busy} onClick={async () => {
                  setBusy(true); setPackResult(null);
                  try {
                    const r = await withTimeout(invoke('ui-pack-spaces'));
                    if (isProblem(r)) setPackResult({ error: r.message }); else setSpaces(r.spaces);
                  } catch (e) { setPackResult({ error: friendly(e) }); } finally { setBusy(false); }
                }}>Choose Confluence space</Button>
                {spaces && (spaces.length === 0 ? <Text>No Confluence spaces are visible to you.</Text> : (
                  <Select placeholder="Select a space" value={space} onChange={setSpace} options={spaces.map((s) => ({ label: `${s.name} (${s.key})`, value: s.id }))} />
                ))}
                {space && (
                  <Button appearance="primary" isDisabled={busy}
                    onClick={async () => {
                      setBusy(true); setPackResult(null);
                      try {
                        const r = await withTimeout(invoke('ui-pack-publish', { spaceId: space.value }));
                        setPackResult(isProblem(r) ? { error: r.message } : r);
                        await load();
                      } catch (e) { setPackResult({ error: friendly(e) }); } finally { setBusy(false); }
                    }}>
                    Publish Gate Review Pack to {space.label}
                  </Button>
                )}
                {packResult && packResult.error && <SectionMessage appearance="error" title="Could not publish"><Text>{packResult.error}</Text></SectionMessage>}
                {packResult && packResult.pageId && <SectionMessage appearance="success" title={`Page ${packResult.status.toLowerCase()}`}><Text>{packResult.title}</Text>{packResult.pageUrl && <Link href={`/wiki${packResult.pageUrl}`}>Open the page</Link>}</SectionMessage>}
              </Stack>
            </Box>

            <Box xcss={card}>
              <Stack space="space.100">
                <Heading size="medium">Edit mission</Heading>
                <Text>Change the basics or adopt more existing issues as evidence (status MISSING). Evidence statuses are never changed here. Needs "Administer projects".</Text>
                <Textfield placeholder="Mission name" defaultValue={data.rawMission.name} onChange={onEdit('name')} />
                <Textfield placeholder="Vehicle" defaultValue={data.rawMission.vehicle} onChange={onEdit('vehicle')} />
                <DatePicker placeholder="Next review date" defaultValue={data.rawMission.reviewDate || undefined} onChange={(v) => setEdit((p) => ({ ...p, reviewDate: v }))} />
                <Select placeholder="Current gate" value={currentGateSel} onChange={setEditGate} options={data.phases.map(opt)} />
                <Button isDisabled={busy} onClick={() => {
                  const input = {};
                  if (edit.name !== null) input.name = edit.name;
                  if (edit.vehicle !== null) input.vehicle = edit.vehicle;
                  if (edit.reviewDate !== null) input.reviewDate = edit.reviewDate;
                  if (editGate) input.currentGate = editGate.value;
                  act('ui-edit-mission', input, (r) => `Mission updated: ${r.changed.length ? r.changed.join(', ') : 'nothing changed'}`);
                }}>Save mission changes</Button>
                <Heading size="small">Adopt more issues as evidence</Heading>
                <Textfield placeholder="Label (default: verification)" defaultValue={edit.label} onChange={onEdit('label')} />
                <Textfield placeholder="Or your own JQL" defaultValue={edit.jql} onChange={onEdit('jql')} />
                <Button isDisabled={busy} onClick={() => act('ui-edit-mission', { adopt: true, label: edit.label, jql: edit.jql }, (r) => `${r.adopted.length} issue(s) adopted as evidence (MISSING)${r.leftOver ? `; ${r.leftOver} more match, run again` : ''}`)}>
                  Adopt matching issues
                </Button>
              </Stack>
            </Box>
          </Stack>
        </TabPanel>

        {/* ================= Tab 5: Audit Trail ================= */}
        <TabPanel>
          <Stack space="space.100">
            <Heading size="medium">Audit trail (latest {data.audit.length})</Heading>
            {data.audit.length === 0 ? <Text>No entries yet.</Text> : data.audit.map((a, i) => (
              <Box key={i} xcss={card}>
                <Inline space="space.100" alignBlock="center" shouldWrap>
                  <Text size="small">{fmt(a.at)}</Text>
                  <Lozenge>{a.action}</Lozenge>
                  <Text>{a.object}: {a.details}</Text>
                  {a.actor && /^[0-9a-f]+:/.test(a.actor) ? <User accountId={a.actor} /> : <Text size="small">({a.actor})</Text>}
                </Inline>
              </Box>
            ))}
          </Stack>
        </TabPanel>
      </Tabs>

      <SectionMessage appearance="discovery" title="Human review required">
        <Text>MissionPulse applies fixed rules to Jira data. It never accepts evidence, closes RIDs or clears a gate by itself: a person clicks Accept (with a rationale), engineers record dispositions, and people close RIDs in Jira. Data loaded {fmt(data.loadedAt)} from Jira project {data.missionId}.</Text>
      </SectionMessage>
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
