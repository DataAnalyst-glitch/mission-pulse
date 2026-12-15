/**
 * Jira access layer. Every function goes through ONE injected `request(path, opts)`
 * so the same code runs inside Forge (as the calling user, via api.asUser()) and
 * inside the seed script / unit tests.
 *
 * Data model (all stored in Jira itself, nothing in Forge storage):
 *   - Evidence issues carry the label `mp-evidence` and the issue property
 *     `missionpulse.evidence`  { evidenceId, status, revision, parameters, reason, reverifyTask }
 *   - Project property `missionpulse.mission` { key, name, sample, baseline, revisions[] }
 *   - Project property `missionpulse.audit`   { entries[] }
 */
import { appendAudit } from './core/gate.js';

export const EVIDENCE_LABEL = 'mp-evidence';
export const EVIDENCE_PROP = 'missionpulse.evidence';
export const MISSION_PROP = 'missionpulse.mission';
export const AUDIT_PROP = 'missionpulse.audit';
export const GATE_REVIEW_LABEL = 'mp-gate-review';

const enc = encodeURIComponent;

/** An error carrying the HTTP status so callers can show friendly messages. */
export class JiraError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

/** A Jira call that takes longer than this is reported as an error instead of hanging the function. */
export const CALL_TIMEOUT_MS = 8000;

export function createJira(request, { log = console.log, timeoutMs = CALL_TIMEOUT_MS, auditRequest } = {}) {
  // `auditRequest` (optional) is a second request function used ONLY for the audit log: in Forge it runs as the APP,
  // so a reviewer without "Administer projects" still leaves an audit entry. Without it (tests, seed script) the audit
  // uses the same request as everything else.
  const call = makeCall(request);
  const auditCall = auditRequest ? makeCall(auditRequest) : call;
  /** Build a `call` function around one request function. */
  function makeCall(request) {
  /** Call Jira and return parsed JSON (or null for 204 / allowed 404). */
  async function call(path, { method = 'GET', body, okStatuses = [] } = {}) {
    const started = Date.now();
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new JiraError(`Jira did not answer ${method} ${path.split('?')[0]} within ${timeoutMs / 1000}s`, 504)), timeoutMs);
    });
    let res;
    try {
      res = await Promise.race([request(path, {
        method,
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body)
      }), timeout]);
    } finally {
      clearTimeout(timer);
    }
    // One log line per Jira call: visible with `forge logs`, makes slow or failing calls easy to find.
    log(`[jira] ${method} ${path.split('?')[0]} -> ${res.status} (${Date.now() - started}ms)`);
    if (okStatuses.includes(res.status)) return null;
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.text()).slice(0, 300); } catch { /* ignore */ }
      if (res.status === 403) throw new JiraError(`Jira denied access (403) for ${method} ${path}. You may lack the required project permission.`, 403);
      throw new JiraError(`Jira ${method} ${path} failed (${res.status}) ${detail}`, res.status);
    }
    if (res.status === 204) return null;
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }
  return call;
  }

  /** ADF (Atlassian Document Format) paragraph(s) from plain text lines. */
  const adf = (lines) => ({
    type: 'doc', version: 1,
    content: lines.map((l) => ({ type: 'paragraph', content: [{ type: 'text', text: l }] }))
  });

  return {
    /** Read a project property value, or null if it does not exist. */
    async getProjectProperty(key, prop) {
      const r = await call(`/rest/api/3/project/${enc(key)}/properties/${enc(prop)}`, { okStatuses: [404] });
      return r ? r.value : null;
    },
    async setProjectProperty(key, prop, value) {
      await call(`/rest/api/3/project/${enc(key)}/properties/${enc(prop)}`, { method: 'PUT', body: value });
    },
    /** Read an issue property value, or null if it does not exist. */
    async getIssueProperty(issueKey, prop) {
      const r = await call(`/rest/api/3/issue/${enc(issueKey)}/properties/${enc(prop)}`, { okStatuses: [404] });
      return r ? r.value : null;
    },
    /** Set the assignee (the RID "owner"). Throws JiraError 400/403 if that user cannot be assigned here. */
    async assignIssue(issueKey, accountId) {
      await call(`/rest/api/3/issue/${enc(issueKey)}/assignee`, { method: 'PUT', body: { accountId } });
    },
    async setIssueProperty(issueKey, value, prop = EVIDENCE_PROP) {
      await call(`/rest/api/3/issue/${enc(issueKey)}/properties/${prop}`, { method: 'PUT', body: value });
    },
    /** Add a label without touching the others. */
    async addLabel(issueKey, label) {
      await call(`/rest/api/3/issue/${enc(issueKey)}`, { method: 'PUT', body: { update: { labels: [{ add: label }] } } });
    },
    /** Run a JQL search (first 100 results). Used to find existing issues to adopt as evidence. */
    async searchIssues(jql) {
      const r = await call(`/rest/api/3/search/jql?jql=${enc(jql)}&fields=summary,status,assignee,labels&maxResults=100`);
      return { issues: r.issues || [], truncated: !!r.nextPageToken };
    },
    /** All RIDs of a project (issues labelled RID) with their gate/severity property. */
    async searchRids(key) {
      const jql = `project = "${key}" AND labels = "RID" ORDER BY key ASC`;
      const r = await call(`/rest/api/3/search/jql?jql=${enc(jql)}&fields=summary,status,assignee,labels&properties=missionpulse.rid&maxResults=100`);
      return r.issues || [];
    },
    /**
     * Does the CALLING user hold a project permission (e.g. ADMINISTER_PROJECTS)? true / false, or null when Jira could not say.
     * Used only to refuse early with a clear message; the real write is still checked by Jira.
     */
    async hasPermission(key, permission) {
      try {
        const r = await call(`/rest/api/3/mypermissions?projectKey=${enc(key)}&permissions=${enc(permission)}`);
        const p = r && r.permissions && r.permissions[permission];
        return p ? !!p.havePermission : null;
      } catch { return null; }
    },
    async loadMission(key) { return this.getProjectProperty(key, MISSION_PROP); },
    /** Projects visible to the caller (first 50): used to find which project holds a mission. */
    async listProjects() {
      const r = await call('/rest/api/3/project/search?maxResults=50&orderBy=key');
      return (r.values || []).map((p) => ({ key: p.key, name: p.name }));
    },
    /** Read the audit log (as the app when `auditRequest` was given, so non-admins can still read it). */
    async loadAudit(key) {
      const r = await auditCall(`/rest/api/3/project/${enc(key)}/properties/${enc(AUDIT_PROP)}`, { okStatuses: [404] });
      const v = r ? r.value : null;
      return v && Array.isArray(v.entries) ? v.entries : [];
    },
    /**
     * Append audit entries (read-modify-write; fine for a human-paced workflow).
     * The caller already checked the user's permission by doing the action itself as the user; this write runs as the app.
     * It NEVER fails silently: on failure it logs (no personal data) and records `auditWarning` on this client so the
     * resolver can tell the person. It does not throw: the human action itself already happened and must not look undone.
     */
    async appendAudit(key, entries) {
      if (entries.length === 0) return;
      try {
        const current = await this.loadAudit(key);
        await auditCall(`/rest/api/3/project/${enc(key)}/properties/${enc(AUDIT_PROP)}`, { method: 'PUT', body: { entries: appendAudit(current, entries) } });
      } catch (e) {
        log(`[audit] WRITE FAILED for ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'} (${entries.map((x) => x.action).join(', ')}): ${e.message}`);
        this.auditWarning = `The action was saved, but its audit entry could not be written (${e instanceof JiraError && e.status ? `Jira ${e.status}` : 'error'}). Ask a project admin to check the MissionPulse audit trail.`;
      }
    },
    /** All evidence issues of a mission, live from Jira (JQL), with their evidence property. */
    async searchEvidenceIssues(key) {
      const jql = `project = "${key}" AND labels = "${EVIDENCE_LABEL}" ORDER BY key ASC`;
      const url = `/rest/api/3/search/jql?jql=${enc(jql)}&fields=summary,status,assignee,components,labels&properties=${EVIDENCE_PROP}&maxResults=100`;
      const r = await call(url);
      return { issues: r.issues || [], truncated: !!r.nextPageToken };
    },
    /** The (single) Gate Review issue of a mission, found by label. Null if none. */
    async findGateReviewIssue(key) {
      const jql = `project = "${key}" AND labels = "${GATE_REVIEW_LABEL}" ORDER BY key ASC`;
      const r = await call(`/rest/api/3/search/jql?jql=${enc(jql)}&fields=summary,status,labels&maxResults=1`);
      const issue = (r.issues || [])[0];
      return issue ? { key: issue.key, summary: issue.fields.summary, done: !!(issue.fields.status && issue.fields.status.statusCategory && issue.fields.status.statusCategory.key === 'done') } : null;
    },
    /** Does this issue already carry a comment containing the text? (used for once-a-day briefs) */
    async hasCommentContaining(issueKey, text) {
      const r = await call(`/rest/api/3/issue/${enc(issueKey)}/comment?maxResults=100&orderBy=-created`);
      return (r.comments || []).some((c) => JSON.stringify(c.body || {}).includes(text));
    },
    async addComment(issueKey, lines) {
      await call(`/rest/api/3/issue/${enc(issueKey)}/comment`, { method: 'POST', body: { body: adf(lines) } });
    },
    /** Pick "Task" if the project has it, else the first non-subtask issue type. */
    async pickIssueType(key) {
      const p = await call(`/rest/api/3/project/${enc(key)}`);
      const types = (p.issueTypes || []).filter((t) => !t.subtask);
      const chosen = types.find((t) => t.name === 'Task') || types[0];
      if (!chosen) throw new JiraError(`Project ${key} has no usable issue type.`, 400);
      return chosen.id;
    },
    /**
     * Create several issues in ONE request (Jira bulk create, max 50).
     * Returns the new keys in the same order. Any per-issue error is raised with Jira's own text.
     */
    async createIssues({ key, issueTypeId, items }) {
      const issueUpdates = items.map((i) => ({
        fields: { project: { key }, issuetype: { id: issueTypeId }, summary: i.summary, description: adf(i.lines), labels: i.labels }
      }));
      const r = await call('/rest/api/3/issue/bulk', { method: 'POST', body: { issueUpdates } });
      if (r.errors && r.errors.length > 0) {
        const text = r.errors.map((e) => JSON.stringify(e.elementErrors || e)).join('; ').slice(0, 400);
        throw new JiraError(`Jira could not create some issues: ${text}`, 400);
      }
      return r.issues.map((i) => i.key);
    },
    async createIssue({ key, issueTypeId, summary, lines, labels, assigneeAccountId }) {
      const fields = { project: { key }, issuetype: { id: issueTypeId }, summary, description: adf(lines), labels };
      if (assigneeAccountId) fields.assignee = { accountId: assigneeAccountId };
      try {
        return await call('/rest/api/3/issue', { method: 'POST', body: { fields } });
      } catch (e) {
        // Assignee may not be assignable in this project: retry unassigned rather than fail the whole batch.
        if (assigneeAccountId && e.status === 400) {
          delete fields.assignee;
          return call('/rest/api/3/issue', { method: 'POST', body: { fields } });
        }
        throw e;
      }
    }
  };
}
