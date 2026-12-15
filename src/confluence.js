/**
 * Minimal Confluence client (REST v2) used only by "Publish Gate Review Pack".
 * Same injected-request pattern as jira.js. Scopes needed (granular):
 *   read:space:confluence  - list spaces to choose from
 *   read:page:confluence   - find an existing pack page by title
 *   write:page:confluence  - create / update that page
 */
export class ConfluenceError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export function createConfluence(request) {
  async function call(path, { method = 'GET', body } = {}) {
    const res = await request(path, {
      method, headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.text()).slice(0, 300); } catch { /* ignore */ }
      const hint = res.status === 404 || res.status === 410
        ? ' Confluence may not be installed on this site, or you cannot see it.' : '';
      throw new ConfluenceError(`Confluence ${method} ${path.split('?')[0]} failed (${res.status}).${hint} ${detail}`.trim(), res.status);
    }
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }
  return {
    async listSpaces() {
      const r = await call('/wiki/api/v2/spaces?limit=50&status=current');
      return (r.results || []).map((s) => ({ id: s.id, key: s.key, name: s.name }));
    },
    async findPage(spaceId, title) {
      const r = await call(`/wiki/api/v2/spaces/${encodeURIComponent(spaceId)}/pages?title=${encodeURIComponent(title)}&limit=1`);
      const p = (r.results || [])[0];
      return p ? { id: p.id, version: p.version ? p.version.number : 1 } : null;
    },
    async createPage(spaceId, title, html) {
      const r = await call('/wiki/api/v2/pages', { method: 'POST', body: { spaceId, status: 'current', title, body: { representation: 'storage', value: html } } });
      return { id: r.id, url: r._links ? r._links.webui : null };
    },
    async updatePage(page, title, html) {
      const r = await call(`/wiki/api/v2/pages/${encodeURIComponent(page.id)}`, {
        method: 'PUT',
        body: { id: page.id, status: 'current', title, body: { representation: 'storage', value: html }, version: { number: page.version + 1, message: 'Updated by MissionPulse' } }
      });
      return { id: r.id, url: r._links ? r._links.webui : null };
    }
  };
}
