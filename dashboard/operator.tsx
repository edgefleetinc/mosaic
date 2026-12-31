import { createRoot } from 'react-dom/client'
import { Problem } from './model.ts'
import type { Client } from './model.ts'
import { App } from './ui/App'

// Credentials stay in memory for this page only. No ambient cookies or URLs.
let credential = ''
// Only signal that a new read is needed. Every tab uses its own credentials.
const updates = typeof BroadcastChannel === 'function' ? new BroadcastChannel('mosaic-operator') : null
const client: Client = {
  mode: 'server',
  login(token) { credential = token },
  logout() { credential = '' },
  subscribe(listener) {
    updates?.addEventListener('message', listener)
    return () => updates?.removeEventListener('message', listener)
  },
  async request(query) {
    const response = await fetch('/operator', {
      method: 'POST', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: {
        'X-Mosaic-Client': 'dashboard', 'Content-Type': 'application/json',
        ...(credential && { Authorization: 'Bearer ' + credential }),
      },
      body: JSON.stringify(query),
    })
    const data = await response.json()
    if (!response.ok) throw new Problem(data.error, response.status)
    if (query.kind === 'write') updates?.postMessage('updated')
    return data
  },
}
createRoot(document.getElementById('root')!).render(<App client={client} />)
