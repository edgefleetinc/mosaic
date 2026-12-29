import { randomBytes } from 'node:crypto'
import { build } from 'esbuild'
import { convertV4MiniflareOptions, Miniflare } from 'miniflare'
import { preview } from 'vite'

export const host = 'https://mosaic.edgecode.dev'
export const credentials = { email: 'sam@example.test', password: 'demo-password-123' }

// Run the deployed entrypoints, including SQLite-backed grant redemption, in
// workerd. External services are synthetic and cannot contact a real provider.
export async function fixture() {
  const sessions = new Map()
  const state = { enabled: true, status: 200, unavailable: false, sessions, requests: [],
    assets: request => new Response(new URL(request.url).pathname) }
  async function relay(request) {
    const path = new URL(request.url).pathname
    const token = request.headers.get('authorization')?.slice(7)
    if (state.unavailable) return new Response('Internal error should not be exposed', { status: 503 })
    if (path === '/api/auth/get-session') {
      const user = sessions.get(token)
      return Response.json(user ? { session: { token }, user } : null)
    }
    if (path === '/api/auth/sign-out') {
      sessions.delete(token)
      return Response.json({ success: true })
    }
    const data = await request.json()
    state.requests.push({ path, data, headers: request.headers })
    if (path === '/api/auth/sign-in/email' || path === '/api/auth/sign-up/email') {
      if (state.status !== 200) return new Response('private failure', { status: state.status })
      const name = data.name || (data.email === 'kim@example.test' ? 'Kim' : 'Sam')
      const token = 'private-bearer-' + crypto.randomUUID()
      const user = { id: name + '-private-id', name, email: data.email }
      sessions.set(token, user)
      return Response.json({ token, user }, { headers: { 'set-cookie': 'upstream=private; HttpOnly' } })
    }
    return new Response(null, { status: 404 })
  }

  const { outputFiles } = await build({ entryPoints: ['site/entry.ts'], bundle: true,
    format: 'esm', external: ['cloudflare:workers'], write: false })
  // Use real HTTPS on loopback. WebKit rejects __Host- cookies over plain HTTP.
  const mf = new Miniflare(convertV4MiniflareOptions({ host: '127.0.0.1', https: true, workers: [{
    name: 'loopback', modules: true, compatibilityDate: '2026-12-17',
    serviceBindings: { APP: 'mosaic' },
    script: `export default {
      async fetch(request, env) {
        const url = new URL(request.url)
        const host = '${host}'
        const mapped = new Request(host + url.pathname + url.search, request)
        if (mapped.headers.get('origin') === url.origin) mapped.headers.set('origin', host)
        const result = await env.APP.fetch(mapped)
        const location = result.headers.get('location')
        if (!location?.startsWith(host + '/dashboard/')) return result
        const response = new Response(result.body, result)
        response.headers.set('location', location.replace(host, url.origin))
        return response
      }
    }`,
  }, {
    name: 'mosaic', modules: true, compatibilityDate: '2026-12-17', script: outputFiles[0].text,
    bindings: { MOSAIC_SESSION_KEY: randomBytes(32).toString('base64url') },
    serviceBindings: { ASSETS: request => state.assets(request), RELAY: relay },
    durableObjects: { GOOGLE_LOGINS: { className: 'GoogleLogin', useSQLite: true } },
    outboundService: request => {
      if (request.url !== 'https://edgecode.dev/api/auth/mosaic' || request.headers.has('cookie')) return new Response(null, { status: 403 })
      return Response.json({ enabled: state.enabled })
    },
  }, {
    name: 'site', modules: true, script: 'export default {}',
    serviceBindings: { MOSAIC_LOGIN: { name: 'mosaic', entrypoint: 'MosaicLogin' } },
  }] }))
  const { MOSAIC_LOGIN } = await mf.getBindings('site')
  const grant = data => MOSAIC_LOGIN.fetch('https://mosaic.internal/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subject: 'Sam-private-id', name: 'Sam', email: credentials.email, ...data }),
  })
  return { state, grant, url: (await mf.ready).href, handle: (path, init) => mf.dispatchFetch(host + path, init), close: () => mf.dispose() }
}

export async function hosted(policy, signInPolicy) {
  const { url, state, grant, close } = await fixture()
  const assets = await preview({ root: 'site', configFile: false, preview: { host: '127.0.0.1', port: 0, open: false } })
  state.assets = async request => {
    const path = new URL(request.url).pathname
    const asset = await fetch(new URL(path, assets.resolvedUrls.local[0]), { headers: { 'Accept-Encoding': 'identity' } })
    const response = new Response(asset.body, asset)
    response.headers.set('Content-Security-Policy', path === '/sign-in/' ? signInPolicy : policy)
    return response
  }
  return { url, state, grant, async close() { await close(); await assets.close() } }
}
