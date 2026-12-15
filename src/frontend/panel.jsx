/**
 * Issue panel "MissionPulse evidence": shows the evidence record of the issue being viewed and
 * offers the same human Submit / Accept / Reject actions as the Mission Gate page.
 */
import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Box, Button, DatePicker, Heading, Inline, Lozenge, SectionMessage, Select, Spinner, Stack, Text, Textfield, Toggle, xcss } from '@forge/react';
import { invoke } from '@forge/bridge';
import { EvidenceActions, StatusCell, withTimeout, friendly, isProblem } from './common';

const card = xcss({ padding: 'space.100' });

const Panel = () => {
  const [data, setData] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  // Details form. Inputs are UNCONTROLLED (defaultValue) so fast typing/pasting never loses characters;
  // formKey remounts them with fresh defaults after a save.
  const [details, setDetails] = useState({});
  const [method, setMethod] = useState(undefined);
  const [radiation, setRadiation] = useState(undefined);
  const [windowDates, setWindowDates] = useState({});
  const [formKey, setFormKey] = useState(0);
  const setField = (name) => (ev) => { const v = ev.target.value; setDetails((p) => ({ ...p, [name]: v })); };

  const load = async () => {
    try { setData(await withTimeout(invoke('panel-load'))); } catch (e) { setData({ status: 'ERROR', message: friendly(e) }); }
  };
  useEffect(() => { load(); }, []);

  const act = async (decision) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await withTimeout(invoke('ui-review-evidence', { evidenceId: data.item.evidenceId, decision, reason: note }));
      // REFUSED = an expected rule (e.g. role separation): a warning with its own title, and the note is kept.
      const outcome = res.status === 'REFUSED' ? { appearance: 'warning', title: res.title, text: res.message }
        : res.status === 'ERROR' ? { appearance: 'error', title: 'Something went wrong', text: res.message }
          : res.auditWarning ? { appearance: 'warning', title: 'Recorded, but the audit entry was NOT written', text: res.auditWarning }
            : { appearance: 'success', text: `${data.item.evidenceId}: ${decision} recorded.` };
      if (!isProblem(res)) setNote('');
      // Refresh first, then show the message: buttons stay disabled until the data is current, never "recorded but dead".
      await load();
      setNotice(outcome);
    } catch (e) {
      setNotice({ appearance: 'error', text: friendly(e) });
    } finally {
      setBusy(false);
    }
  };

  /** Save only the fields the person touched; the backend validates and writes an audit entry. */
  const saveDetails = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const input = { ...details };
      if (method !== undefined) input.method = method ? method.value : '';
      if (radiation !== undefined) input.radiationSensitive = radiation;
      if (windowDates.start !== undefined) input.windowStart = windowDates.start;
      if (windowDates.end !== undefined) input.windowEnd = windowDates.end;
      const res = await withTimeout(invoke('ui-update-details', input));
      setNotice(res.status === 'REFUSED' ? { appearance: 'warning', title: res.title, text: res.message }
        : res.status === 'ERROR' ? { appearance: 'error', title: 'Something went wrong', text: res.message }
        : res.auditWarning ? { appearance: 'warning', title: 'Saved, but the audit entry was NOT written', text: res.auditWarning }
        : { appearance: 'success', text: res.status === 'NO_CHANGE' ? 'Nothing changed.' : `Details saved (${res.changed.join(', ')}) and audit-logged.` });
      if (!isProblem(res)) { setDetails({}); setMethod(undefined); setRadiation(undefined); setWindowDates({}); setFormKey((k) => k + 1); }
      await load();
    } catch (err) {
      setNotice({ appearance: 'error', text: friendly(err) });
    } finally {
      setBusy(false);
    }
  };

  if (!data) return <Spinner label="Loading evidence" />;
  if (data.status === 'ERROR') return <SectionMessage appearance="error" title="Could not load"><Text>{data.message}</Text></SectionMessage>;
  if (data.status === 'NOT_CONFIGURED') return <Text>MissionPulse has no mission data in this project yet. Open the Mission Gate page and load the sample.</Text>;
  if (data.status === 'NOT_EVIDENCE') return <Text>This issue is not tracked as MissionPulse evidence (no mp-evidence label).</Text>;

  const e = data.item;
  const radiationOn = radiation === undefined ? e.radiationSensitive : radiation;
  const methodValue = method === undefined ? (e.method ? { label: e.method, value: e.method } : null) : method;
  return (
    <Box xcss={card}>
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center">
          <Heading size="small">{e.evidenceId}</Heading>
          <StatusCell e={e} />
        </Inline>
        <Text>Gate for the mission: {data.gate}. Current ICD revision: {data.baseline}. This evidence was verified against {e.verifiedAgainst || 'n/a'}.{e.revisionValidity ? ` ${e.revisionValidity.text}` : ''}</Text>
        <Text>Requirement: {e.requirementId || 'n/a'} | Method: {e.method || 'n/a'} | Subsystem: {e.subsystem || 'n/a'}</Text>
        {e.reason && <Text>Why: {e.reason}</Text>}
        {e.status === 'IMPACT_ASSESSMENT_REQUIRED' && (
          <SectionMessage appearance="information" title="Impact assessment required">
            <Text>Revision {e.awaitingAssessmentFor.join(', ')} changes parameters this evidence covers. An engineer records a disposition on the Revision Impact tab of the Mission Gate page.</Text>
          </SectionMessage>
        )}
        {Object.keys(e.dispositions || {}).length > 0 && (
          <Stack space="space.050">
            <Text size="small">Impact dispositions:</Text>
            {Object.entries(e.dispositions).map(([rev, d]) => <Text key={rev} size="small">{rev}: {d.decision}{d.rationale ? ` - ${d.rationale}` : ''} ({d.by}, {d.at})</Text>)}
          </Stack>
        )}
        {e.acceptance ? (
          <SectionMessage appearance="success" title="Acceptance record">
            <Text>Accepted by {e.acceptance.by} at {e.acceptance.at} against {e.acceptance.baseline}; method: {e.acceptance.method || 'n/a'}.</Text>
            <Text>Rationale: {e.acceptance.rationale}</Text>
          </SectionMessage>
        ) : (e.recordedStatus === 'ACCEPTED' && <Text size="small">Accepted without an acceptance record (traceability gap).</Text>)}
        {data.gaps.length > 0 && <Text size="small">Traceability gaps: {data.gaps.map((x) => x.message).join(' ')}</Text>}
        {e.advisory && (
          <SectionMessage appearance="warning" title="Space-weather advisory (status unchanged)">
            <Text>{e.advisory.message}</Text>
          </SectionMessage>
        )}
        {e.radiationSensitive && !e.advisory && <Lozenge>Radiation sensitive: no advisory raised (only NOAA's last 24 h can be checked)</Lozenge>}
        {notice && <SectionMessage appearance={notice.appearance} title={notice.title}><Text>{notice.text}</Text></SectionMessage>}
        {e.status !== 'ACCEPTED' && <Textfield placeholder="Review note: acceptance rationale (required to accept) or rejection reason" onChange={(ev) => setNote(ev.target.value)} />}
        <EvidenceActions e={e} busy={busy} note={note} onAct={act} />
        <Heading size="small">Verification details</Heading>
        <Textfield key={`rq${formKey}`} placeholder="Requirement ID, e.g. REQ-PWR-012" defaultValue={e.requirementId || ''} onChange={setField('requirementId')} />
        <Select placeholder="Verification method" isClearable value={methodValue} onChange={(o) => setMethod(o)}
          options={data.methods.map((m) => ({ label: m, value: m }))} />
        <Textfield key={`ss${formKey}`} placeholder="Subsystem, e.g. GNC" defaultValue={e.subsystem || ''} onChange={setField('subsystem')} />
        <Textfield key={`pa${formKey}`} placeholder="Interface parameters (comma-separated), e.g. power.budget_w, sensor.fov" defaultValue={(e.parameters || []).join(', ')} onChange={setField('parameters')} />
        <Inline space="space.100" alignBlock="center">
          <Toggle isChecked={radiationOn} onChange={() => setRadiation(!radiationOn)} />
          <Text>Radiation sensitive</Text>
        </Inline>
        {radiationOn && (
          <Inline space="space.100" shouldWrap>
            <DatePicker placeholder="Test window start" defaultValue={e.testWindow ? e.testWindow.start.slice(0, 10) : undefined} onChange={(v) => setWindowDates((p) => ({ ...p, start: v }))} />
            <DatePicker placeholder="Test window end" defaultValue={e.testWindow ? e.testWindow.end.slice(0, 10) : undefined} onChange={(v) => setWindowDates((p) => ({ ...p, end: v }))} />
          </Inline>
        )}
        <Button isDisabled={busy} onClick={saveDetails}>Save details</Button>
        <Text size="small">Saving details never changes the evidence status. Each change is written to the audit trail.</Text>
        <Text size="small">Human review required. MissionPulse never accepts evidence or clears a gate by itself. Details: Mission Gate page. NOAA flare class {data.weather.flareClass || 'unavailable'}.</Text>
      </Stack>
    </Box>
  );
};

ForgeReconciler.render(<React.StrictMode><Panel /></React.StrictMode>);
