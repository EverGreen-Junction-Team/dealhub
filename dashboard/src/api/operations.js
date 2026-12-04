import apiClient from './client'

// Operations Hub on GHL custom objects — docs/operations-hub-plan.md §0 and
// server/src/routes/operations.js. Every save goes to GHL first; reads come
// from Deal Hub's copy.
const enc = encodeURIComponent

export const opsAPI = {
  meta: () => apiClient.get('/api/ops/meta'),
  setup: (refresh = false) => apiClient.get(`/api/ops/setup${refresh ? '?refresh=1' : ''}`),
  sync: () => apiClient.post('/api/ops/sync', {}, { timeout: 180000 }),

  overview: ({ mine = false } = {}) => apiClient.get(`/api/ops/overview${mine ? '?mine=1' : ''}`),
  jobs: (kind) => apiClient.get(`/api/ops/jobs?kind=${kind === 'remedial' ? 'remedial' : 'project'}`),
  job: (id) => apiClient.get(`/api/ops/jobs/${enc(id)}`),
  activity: (id) => apiClient.get(`/api/ops/jobs/${enc(id)}/activity`),
  refreshJob: (id) => apiClient.post(`/api/ops/jobs/${enc(id)}/refresh`, {}),
  // The hub's own AI: reads the hub's data only, changes nothing.
  ask: (question, history = []) => apiClient.post('/api/ops/ask', { question, history }, { timeout: 120000 }),

  updateJob: (id, props) => apiClient.patch(`/api/ops/jobs/${enc(id)}`, { props }),
  moveStage: (id, stage) => apiClient.put(`/api/ops/jobs/${enc(id)}/stage`, { stage }),
  linkContact: (id, contactId) => apiClient.post(`/api/ops/jobs/${enc(id)}/contacts`, { contactId }),
  unlinkContact: (id, contactId) => apiClient.delete(`/api/ops/jobs/${enc(id)}/contacts/${enc(contactId)}`),
  // Companies already used as a supplier on an order line.
  suppliers: () => apiClient.get('/api/ops/suppliers'),
  // The job's company (Project company / Remedial company in GHL); null removes it.
  setCompany: (id, businessId) => apiClient.put(`/api/ops/jobs/${enc(id)}/company`, { businessId: businessId || null }),

  nextNumber: () => apiClient.get('/api/ops/projects/next-number'),
  wonDeals: (q = '') => apiClient.get(`/api/ops/won-deals?q=${enc(q)}`),
  createProject: (body) => apiClient.post('/api/ops/projects', body),
  logRemedial: (projectId, props, extra = {}) => apiClient.post('/api/ops/remedials', { projectId, props, ...extra }),

  // Import order lines from a file: rows already mapped to our field keys.
  // apply:false previews; apply:true writes and saves the mapping.
  importOrders: (jobId, body) => apiClient.post(`/api/ops/jobs/${enc(jobId)}/orders/import`, body, { timeout: 180000 }),
  importMapping: (kind) => apiClient.get(`/api/ops/import-mapping/${enc(kind)}`),
  // kind: 'tasks' | 'notes' | 'orders' | 'time'
  addChild: (jobId, kind, props, extra = {}) => apiClient.post(`/api/ops/jobs/${enc(jobId)}/${kind}`, { props, ...extra }),
  updateChild: (id, body) => apiClient.patch(`/api/ops/children/${enc(id)}`, body),
  deleteChild: (id) => apiClient.delete(`/api/ops/children/${enc(id)}`),

  tasks: () => apiClient.get('/api/ops/tasks'),

  // Order dates in a Google calendar ("Orders"), one Google account per
  // sub-account — server/src/services/orderCalendar.js.
  google: () => apiClient.get('/api/ops/google'),
  googleConnectUrl: () => apiClient.get('/api/ops/google/connect'),
  googleCalendars: () => apiClient.get('/api/ops/google/calendars'),
  googleSetCalendar: (calendarId) => apiClient.put('/api/ops/google/calendar', { calendarId }, { timeout: 180000 }),
  googleSync: () => apiClient.post('/api/ops/google/sync', {}, { timeout: 180000 }),
  googleDisconnect: () => apiClient.delete('/api/ops/google')
}
