/** In-memory stand-in for the Jira layer (src/jira.js) used by service tests. */
export function createFakeJira() {
  const state = { projectProps: {}, issues: new Map(), comments: [], nextKey: 1 };
  const jira = {
    state,
    async getProjectProperty(key, prop) { return structuredClone(state.projectProps[`${key}/${prop}`] ?? null); },
    async setProjectProperty(key, prop, value) {
      if (jira.denyProjectWrites) { const e = new Error('403'); e.status = 403; throw e; } state.projectProps[`${key}/${prop}`] = structuredClone(value); },
    projects: [{ key: 'SCRUM', name: 'PEGASUS' }, { key: 'OTHER', name: 'Other' }],
    denyProjectWrites: false,
    /** Mirrors jira.hasPermission: a user who cannot write project properties is not a project admin. */
    async hasPermission() { return !jira.denyProjectWrites; },
    async listProjects() { return jira.projects; },
    async loadMission(key) { return jira.getProjectProperty(key, 'missionpulse.mission'); },
    async loadAudit(key) { const v = await jira.getProjectProperty(key, 'missionpulse.audit'); return v ? v.entries : []; },
    /** Mirrors the real client: the audit is written AS THE APP, so denyProjectWrites (a non-admin user) does not block it. */
    async appendAudit(key, entries) {
      if (jira.denyAuditWrites) { jira.auditWarning = 'The action was saved, but its audit entry could not be written (Jira 403).'; return; }
      const cur = await jira.loadAudit(key);
      jira.state.projectProps[`${key}/missionpulse.audit`] = structuredClone({ entries: [...cur, ...entries] });
    },
    async searchEvidenceIssues() {
      return {
        issues: [...state.issues.values()].filter((i) => i.fields.labels.includes('mp-evidence'))
          .map((i) => structuredClone({ key: i.key, fields: i.fields, properties: i.property ? { 'missionpulse.evidence': i.property } : {} })),
        truncated: false
      };
    },
    async findGateReviewIssue() {
      const i = [...state.issues.values()].find((x) => x.fields.labels.includes('mp-gate-review'));
      return i ? { key: i.key, summary: i.fields.summary, done: false } : null;
    },
    async hasCommentContaining(issueKey, text) { return state.comments.some((c) => c.issueKey === issueKey && c.lines.join('\n').includes(text)); },
    async setIssueProperty(issueKey, value, prop = 'missionpulse.evidence') {
      const i = state.issues.get(issueKey);
      if (prop === 'missionpulse.rid') i.ridProp = structuredClone(value);
      else if (prop === 'missionpulse.evidence') i.property = structuredClone(value);
      else { i.props = i.props || {}; i.props[prop] = structuredClone(value); }
    },
    async getIssueProperty(issueKey, prop) { const i = state.issues.get(issueKey); return structuredClone(i && i.props ? (i.props[prop] ?? null) : null); },
    async assignIssue(issueKey, accountId) {
      if (jira.denyAssign) { const e = new Error('not assignable'); e.status = 400; throw e; }
      state.issues.get(issueKey).fields.assignee = { accountId, displayName: 'Owner ' + accountId };
    },
    async addLabel(issueKey, label) { const i = state.issues.get(issueKey); if (!i.fields.labels.includes(label)) i.fields.labels.push(label); },
    /** Test helper: an ordinary pre-existing team issue. */
    addIssue({ summary, labels = [], assignee = null }) {
      const key = `${jira.state.project || 'SCRUM'}-${state.nextKey++}`;
      state.issues.set(key, { key, property: null, fields: { summary, labels: [...labels], status: { name: 'To Do', statusCategory: { key: 'new' } }, assignee, components: [] } });
      return key;
    },
    /** Test helper: a person closes an issue in Jira. */
    closeIssue(key) { state.issues.get(key).fields.status = { name: 'Done', statusCategory: { key: 'done' } }; },
    async searchIssues(jql) {
      const m = /labels = "([^"]+)"/.exec(jql);
      const issues = [...state.issues.values()].filter((i) => !m || i.fields.labels.includes(m[1]));
      return { issues: structuredClone(issues.map((i) => ({ key: i.key, fields: i.fields }))), truncated: false };
    },
    async searchRids() {
      return structuredClone([...state.issues.values()].filter((i) => i.fields.labels.includes('RID'))
        .map((i) => ({ key: i.key, fields: i.fields, properties: i.ridProp ? { 'missionpulse.rid': i.ridProp } : {} })));
    },
    async addComment(issueKey, lines) { state.comments.push({ issueKey, lines }); },
    async pickIssueType() { return '10001'; },
    calls: { bulk: 0 },
    failBulk: null,
    async createIssues({ key, items }) {
      jira.calls.bulk += 1;
      if (jira.failBulk) { const e = new Error(jira.failBulk); e.status = 400; throw e; }
      return Promise.all(items.map((i) => jira.createIssue({ key, summary: i.summary, labels: i.labels }).then((r) => r.key)));
    },
    async createIssue({ key, summary, labels, assigneeAccountId }) {
      const issueKey = `${key}-${state.nextKey++}`;
      state.issues.set(issueKey, {
        key: issueKey, property: null,
        fields: { summary, labels, status: { name: 'To Do', statusCategory: { key: 'new' } }, assignee: assigneeAccountId ? { accountId: assigneeAccountId, displayName: 'Tester' } : null, components: [] }
      });
      return { key: issueKey };
    }
  };
  return jira;
}
