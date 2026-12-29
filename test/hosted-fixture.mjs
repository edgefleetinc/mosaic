import { randomBytes } from 'node:crypto'
import { serve } from 'srvx/node'
import { preview } from 'vite'
import worker from '../site/worker.ts'

export const host = 'https://mosaic.edgecode.dev'

// Only the relay and asset bindings are fixtures. Requests go through the
// production Worker, including approval, cookie validation and revocation.
export function fixture() {
  const sessions = new Map()
  const codes = new Set()
  const state = { name: 'Sam', status: 'approved', unavailable: false, sessions }
  const env = {
    MOSAIC_SESSION_KEY: randomBytes(32).toString('base64url'),
    ASSETS: { fetch: async input => new Response(new URL(input.url ?? input).pathname) },
    RELAY: {
      async fetch(url, init) {
        const request = new Request(url, init)
        const path = new URL(request.url).pathname
        const token = request.headers.get('authorization')?.slice(7)
        if (state.unavailable) throw new Error('Internal error should not be exposed')
        if (path === '/api/auth/get-session') {
          const name = sessions.get(token)
          return Response.json(name ? { session: { token }, user: { id: name + '-private-id', name,
            email: name.toLowerCase() + '@example.test' } } : null)
        }
        const data = await request.json()
        if (path === '/api/auth/sign-out') {
          sessions.delete(token)
          return Response.json({ success: true })
        }
        if (data.client_id === 'edgecode-web' && path === '/api/auth/device/code') {
          const device_code = 'private-device-' + crypto.randomUUID()
          codes.add(device_code)
          return Response.json({ user_code: 'ABCD2345', device_code, interval: 5, expires_in: 600 })
        }
        if (data.client_id === 'edgecode-web' && path === '/api/auth/device/token' &&
            data.grant_type === 'urn:ietf:params:oauth:grant-type:device_code' && codes.has(data.device_code)) {
          if (state.status !== 'approved') return Response.json({ error: state.status }, { status: 400 })
          codes.delete(data.device_code)
          const access_token = 'private-bearer-' + crypto.randomUUID()
          sessions.set(access_token, state.name)
          return Response.json({ access_token, expires_in: 604800 })
        }
        return new Response(null, { status: 400 })
      },
    },
  }
  return { env, state, handle: req => worker.fetch(req, env) }
}

export async function hosted(policy) {
  const { env, handle, state } = fixture()
  // Serve only files here. The Worker under test owns dashboard routing.
  const assets = await preview({ root: 'site', configFile: false, preview: {
    host: '127.0.0.1', port: 0, open: false, headers: { 'Content-Security-Policy': policy },
  } })
  env.ASSETS.fetch = input => fetch(new URL(new URL(input.url ?? input).pathname, assets.resolvedUrls.local[0]), {
    headers: { 'Accept-Encoding': 'identity' },
  })
  const server = serve({
    hostname: '127.0.0.1', port: 0, silent: true, gracefulShutdown: false,
    async fetch(request) {
      const url = new URL(request.url)
      const headers = new Headers(request.headers)
      if (headers.get('origin') === url.origin) headers.set('origin', host)
      const response = await handle(new Request(host + url.pathname + url.search, { method: request.method, headers }))
      return response.headers.get('location') === host + '/dashboard/'
        ? Response.redirect(url.origin + '/dashboard/', 302) : response
    },
  })
  await server.ready()
  return { url: server.url, state, async close() { await server.close(true); await assets.close() } }
}
