import { createRoot } from 'react-dom/client'
import { Problem } from './model.ts'
import type { Client } from './model.ts'
import { App } from './ui/App'

// Credentials stay in memory for this page only. No ambient cookies or URLs.
let credential = ''
const client: Client = {
  mode: 'server',
  login(token) { credential = token },
  logout() { credential = '' },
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
    return data
  },
}
createRoot(document.getElementById('root')!).render(<App client={client} />)
