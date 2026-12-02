import apiClient from './client'

// The audit log (server routes/audit.js). Only the people the 'audit'
// feature names can read it — anyone else gets 403 audit_disabled.
export const auditAPI = {
  // { type, kind, userId, entityId, from, cursor, limit } → { entries, nextCursor }
  list: (params = {}) => apiClient.get('/api/audit', { params })
}
