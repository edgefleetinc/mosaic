import { randomUUID } from 'node:crypto'
import start from '@tanstack/react-start/server-entry'
import { withMosaic, type Assignment } from 'mosaic:server'
import { onFailure } from './diagnostics'

// Local demonstration only. A real host should look up authenticated sessions
// and current project membership using its existing identity provider.
const sessions = new Map<string, Assignment>()
function sessionId(request: Request) {
  return request.headers.get('cookie')?.match(/(?:^|;\s*)desk=([\da-f-]{36})(?:;|$)/)?.[1]
}

const app = withMosaic(start, {
  onFailure,
  resolve(request) {
    return sessions.get(sessionId(request) ?? '') ?? null
  },
})

async function switchProfile(request: Request) {
  if (request.method !== 'POST' || request.headers.get('origin') !== new URL(request.url).origin) {
    return new Response(null, { status: 403 })
  }
  const profile = (await request.formData()).get('profile')
  if (profile !== 'base' && profile !== 'warehouse' && profile !== 'operator') {
    return new Response(null, { status: 400 })
  }
  sessions.delete(sessionId(request) ?? '')
  const id = randomUUID()
  const operator = profile === 'operator'
  if (profile !== 'base') {
    sessions.set(id, {
      user: operator ? 'cold' : 'standard',
      org: 'depot',
      binding: randomUUID(),
      version: '1',
      allowed: operator ? ['t_01', 't_02', 't_03', 't_04'] : ['t_01', 't_03'],
    })
  }
  return new Response(null, {
    status: 303,
    headers: {
      Location: '/',
      'Cache-Control': 'private, no-store',
      'Set-Cookie': `desk=${id}; Path=/; HttpOnly; SameSite=Strict`,
    },
  })
}

export default {
  fetch(request: Request) {
    if (new URL(request.url).pathname === '/session') return switchProfile(request)
    return app.fetch(request)
  },
}
