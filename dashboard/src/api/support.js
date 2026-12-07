import apiClient from './client'

// Support Hub (server routes/support.js, services/supportHub.js). Only the
// people the 'support' feature names can use it — anyone else gets 403
// support_disabled. Posts written here are recorded as "By hand"; the same
// routes, called by the EGJ MCP, record "Claude".
const enc = encodeURIComponent

export const supportAPI = {
  // → { me, people, systems, requests, tutorials, options }
  state: () => apiClient.get('/api/support/state'),
  // → { me, steps } — open steps waiting on me
  mySteps: () => apiClient.get('/api/support/my-steps'),

  // → { system, requests, changeLog, tutorials, people }
  getSystem: (id) => apiClient.get(`/api/support/systems/${enc(id)}`),
  // { title, systemType, whatItDoes, goal, people[], instructionsLink?, linkedTutorials? } → { system }
  createSystem: (body) => apiClient.post('/api/support/systems', body),
  // { status?, people? | addPeople? | removePeople?, title?, … } → { system, actions }
  updateSystem: (id, body) => apiClient.patch(`/api/support/systems/${enc(id)}`, body),

  // → { request, system, posts, steps, tutorials, people }
  getRequest: (id) => apiClient.get(`/api/support/requests/${enc(id)}`),
  // { systemId, title, requestType, description, steps[]?, linkedTutorials? } → { request, post, steps }
  createRequest: (body) => apiClient.post('/api/support/requests', body),
  // { title?, linkedTutorials? } → { request, actions }
  updateRequest: (id, body) => apiClient.patch(`/api/support/requests/${enc(id)}`, body),
  // { description, title? } → { post }
  addPost: (id, body) => apiClient.post(`/api/support/requests/${enc(id)}/posts`, body),
  // { side, personId?, description, title? } → { step }
  addStep: (id, body) => apiClient.post(`/api/support/requests/${enc(id)}/steps`, body),

  // { status?, description? } → { step, action, requestStatus }
  updateStep: (id, body) => apiClient.patch(`/api/support/steps/${enc(id)}`, body),

  // { query?, section? } → { tutorials }
  tutorials: (params = {}) => apiClient.get('/api/support/tutorials', { params }),
  // Evergreen Junction only. { scope, section, title, description, link } → { tutorial }
  createTutorial: (body) => apiClient.post('/api/support/tutorials', body),
  updateTutorial: (id, body) => apiClient.patch(`/api/support/tutorials/${enc(id)}`, body)
}
