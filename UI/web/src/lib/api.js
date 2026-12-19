const json = async (res) => {
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || res.statusText)
  return res.json()
}
const send = (method, url, body) =>
  fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }).then(json)

export const api = {
  env: () => fetch('/api/env').then(json),
  presets: () => fetch('/api/presets').then(json),
  flows: () => fetch('/api/flows').then(json),
  getFlow: (name) => fetch(`/api/flows/${encodeURIComponent(name)}`).then(json),
  saveFlow: (name, cfg) => send('PUT', `/api/flows/${encodeURIComponent(name)}`, cfg),
  deleteFlow: (name) => send('DELETE', `/api/flows/${encodeURIComponent(name)}`),
  sample: (name) => fetch(`/api/samples/${encodeURIComponent(name)}`).then(json),
  build: (body) => send('POST', '/api/builder', body),
  validate: (cfg) => send('POST', '/api/validate', cfg),
}
