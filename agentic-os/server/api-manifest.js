// Single source of truth for HTTP API inventory; used by contract smoke tests and SECURITY.md.
export const API_ENDPOINTS = [
  { method: 'GET', path: '/api/state' },
  { method: 'POST', path: '/api/intent', body: () => ({ text: '列出当前工作区有哪些文件' }) },
  { method: 'POST', path: '/api/confirm', body: () => ({ confirmId: 'no-such-id', approved: false }) },
  { method: 'POST', path: '/api/logout', body: () => ({}) },
  { method: 'POST', path: '/api/surface-action', body: (ctx) => ({ surfaceId: ctx.surfaceId, sectionId: ctx.sectionId, action: '未注册动作', values: {} }) },
  { method: 'POST', path: '/api/template', body: (ctx) => ({ surfaceId: ctx.surfaceId, templateNo: 1 }) },
  { method: 'POST', path: '/api/section', body: (ctx) => ({ surfaceId: ctx.surfaceId, command: '/SECTION-X 简化' }) },
  { method: 'GET', path: '/api/surfaces' },
  { method: 'GET', path: '/api/surfaces/:id' },
  { method: 'GET', path: '/api/surfaces/:id/versions' },
  { method: 'POST', path: '/api/surfaces/:id/revert', body: () => ({ versionId: 1 }) },
  { method: 'POST', path: '/api/surfaces/:id/layout', body: (ctx) => ({ sections: ctx.sections, state: {} }) },
  { method: 'POST', path: '/api/surfaces/:id/sections/:sid', body: () => ({ content: 'contract smoke' }) },
  { method: 'GET', path: '/api/files', query: () => '?path=' },
  { method: 'GET', path: '/api/raw', query: () => '?path=not-exists.bin' },
  { method: 'GET', path: '/api/search', query: () => '?q=project' },
  { method: 'GET', path: '/api/style' },
  { method: 'GET', path: '/api/templates' },
  { method: 'GET', path: '/api/events', sse: true },
  { method: 'GET', path: '/api/events/recent' },
  { method: 'GET', path: '/api/audit' },
  { method: 'POST', path: '/api/reindex', body: () => ({}) },
  { method: 'GET', path: '/api/capabilities' },
  { method: 'GET', path: '/api/kada' },
  { method: 'GET', path: '/api/cache' },
  { method: 'POST', path: '/api/cache/evict', body: () => ({}) },
];

export function fillPath(template, ctx = {}) {
  return template
    .replace(':id', encodeURIComponent(ctx.surfaceId || 'missing-id'))
    .replace(':sid', encodeURIComponent(ctx.sectionId || 'missing-section'));
}
