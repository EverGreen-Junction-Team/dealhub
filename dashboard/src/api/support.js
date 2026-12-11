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
  // { systemId, title, requestType, description, steps[]?, linkedTutorials?, attachments?, links? } → { request, post, steps }
  createRequest: (body) => apiClient.post('/api/support/requests', body),
  // { title?, linkedTutorials? } → { request, actions }
  updateRequest: (id, body) => apiClient.patch(`/api/support/requests/${enc(id)}`, body),
  // Files for a post, before it is written: multipart `files` → { attachments }.
  // Their ids go in the post's or request's `attachments`. No 60 s timeout: a
  // screen recording on a slow line takes longer.
  //
  // The multipart header is REQUIRED. apiClient defaults every request to
  // application/json, and axios 1.x answers FormData + a JSON content type by
  // turning the form into a JSON string: the files are dropped and the server
  // says "No file was sent". Naming multipart keeps the form; the browser adds
  // the boundary (as uploadMessageAttachments in deals.js does).
  upload: (files, onProgress) => {
    const form = new FormData()
    for (const f of files) form.append('files', f)
    return apiClient.post('/api/support/uploads', form, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 0,
      onUploadProgress: onProgress ? (e) => onProgress(e.total ? e.loaded / e.total : 0) : undefined
    })
  },
  // { description, title?, attachments?: [uploadId], links?: [url | { url, name }] } → { post }
  addPost: (id, body) => apiClient.post(`/api/support/requests/${enc(id)}/posts`, body),
  // { side, personId?, description, title? } → { step }
  addStep: (id, body) => apiClient.post(`/api/support/requests/${enc(id)}/steps`, body),
  // Every open step set to Done and the request Completed (also one with no steps).
  complete: (id) => apiClient.post(`/api/support/requests/${enc(id)}/complete`),

  // { status?, description? } → { step, action, requestStatus }
  updateStep: (id, body) => apiClient.patch(`/api/support/steps/${enc(id)}`, body),

  // { query?, section? } → { tutorials }
  tutorials: (params = {}) => apiClient.get('/api/support/tutorials', { params }),
  // Evergreen Junction only. { scope, section, title, description, link } → { tutorial }
  createTutorial: (body) => apiClient.post('/api/support/tutorials', body),
  updateTutorial: (id, body) => apiClient.patch(`/api/support/tutorials/${enc(id)}`, body)
}
