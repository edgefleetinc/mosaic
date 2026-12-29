import { base64url, EncryptJWT, jwtDecrypt } from 'jose'

// The only client of the Edgecode relay is this Worker. Neither the device
// credential nor the resulting bearer is available to the page's JavaScript.
const origin = 'https://mosaic.edgecode.dev'
const approval = '__Host-mosaic-approval'
const session = '__Host-mosaic-session'
const privateHeaders = {
  'Cache-Control': 'private, no-store, no-transform', 'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', Vary: 'Cookie',
}

function json(data: unknown, status = 200) {
  return Response.json(data, { headers: privateHeaders, status })
}

function cookie(response: Response, name: string, value = '', seconds = 0) {
  response.headers.append('Set-Cookie', name + '=' + value + '; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=' + seconds)
}

function sessionKey(env: Env) {
  const key = base64url.decode(env.MOSAIC_SESSION_KEY)
  if (key.length !== 32) throw new Error('Invalid session key')
  return key
}

async function issue(env: Env, response: Response, name: string, token: string, seconds: number,
  pending?: { code: string, interval: number }) {
  const sealed = await new EncryptJWT({ token, ...pending })
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .setIssuer(origin).setAudience(name).setIssuedAt().setExpirationTime(Math.floor(Date.now() / 1000) + seconds)
    .encrypt(sessionKey(env))
  cookie(response, name, sealed, seconds)
}

async function read(request: Request, env: Env, name: string) {
  const pair = request.headers.get('Cookie')?.split(';').map(s => s.trim()).find(s => s.startsWith(name + '='))
  if (!pair || pair.length > 4096) return
  const key = sessionKey(env)
  try {
    const { payload } = await jwtDecrypt(pair.slice(name.length + 1), key, {
      issuer: origin, audience: name, requiredClaims: ['exp'],
      keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'],
    })
    if (typeof payload.token === 'string' && payload.token && payload.exp) {
      return { token: payload.token, expiresAt: payload.exp * 1000, code: payload.code, interval: payload.interval }
    }
  } catch { /* Expired or invalid cookie. */ }
}

function relay(request: Request, env: Env, path: string, data?: object, bearer?: string) {
  const headers = new Headers()
  for (const name of ['CF-Connecting-IP', 'User-Agent']) {
    const value = request.headers.get(name)
    if (value) headers.set(name, value)
  }
  if (data) headers.set('Content-Type', 'application/json')
  if (bearer) headers.set('Authorization', 'Bearer ' + bearer)
  return env.RELAY.fetch('https://relay.internal/api/auth/' + path, {
    method: data ? 'POST' : 'GET', headers, body: JSON.stringify(data),
    redirect: 'manual', signal: AbortSignal.timeout(10_000),
  })
}

async function profile(request: Request, env: Env) {
  const current = await read(request, env, session)
  if (!current) return
  const result = await relay(request, env, 'get-session', undefined, current.token)
  if (result.status === 401) return
  if (!result.ok) throw new Error('Session unavailable')
  const data = await result.json<{ user: { id: string, name: string, email: string } } | null>()
  const user = data?.user
  if (!user || typeof user.id !== 'string' || !user.id || typeof user.email !== 'string' || !user.email.trim()) return
  const name = typeof user.name === 'string' && user.name.trim() || user.email
  // Local sample storage is namespaced by immutable identity, never by email.
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('mosaic:' + user.id))
  const workspace = base64url.encode(new Uint8Array(digest))
  return { workspace, name, email: user.email, expiresAt: current.expiresAt }
}

async function auth(request: Request, env: Env, path: string) {
  if (path === '/auth/session' && request.method === 'GET') return json(await profile(request, env) ?? null)
  if (request.method !== 'POST') return json(null, 405)
  if (request.headers.get('Origin') !== origin || request.headers.get('X-Mosaic-Auth') !== '1') return json(null, 403)

  if (path === '/auth/sign-out') {
    // Always clear this browser's credentials, even when the relay is down.
    let revoked = true
    try {
      const current = await read(request, env, session)
      if (current) {
        const result = await relay(request, env, 'sign-out', {}, current.token)
        revoked = result.ok || result.status === 401
      }
    } catch { revoked = false }
    const response = json({ revoked })
    cookie(response, session)
    cookie(response, approval)
    return response
  }
  if (path === '/auth/start') {
    if (await profile(request, env)) return json({ signedIn: true })
    // A second tab can continue the same approval without invalidating the first.
    const pending = await read(request, env, approval)
    if (pending && typeof pending.code === 'string' && typeof pending.interval === 'number') {
      const seconds = Math.ceil((pending.expiresAt - Date.now()) / 1000)
      if (seconds > 0) return json({ code: pending.code, seconds, interval: pending.interval })
    }
    const result = await relay(request, env, 'device/code', { client_id: 'edgecode-web' })
    if (!result.ok) return json(null, result.status === 429 ? 429 : 503)
    const { user_code, device_code, interval, expires_in } = await result.json<{
      user_code: string, device_code: string, expires_in: number, interval: number
    }>()
    if (typeof user_code !== 'string' || !/^[a-zA-Z0-9]{4,32}$/.test(user_code) ||
        typeof device_code !== 'string' || !device_code || !Number.isInteger(expires_in) || expires_in <= 0 ||
        !Number.isInteger(interval) || interval < 1) return json(null, 503)
    const seconds = Math.min(600, expires_in)
    const details = { code: user_code, interval: Math.max(5, interval) }
    const response = json({ ...details, seconds })
    await issue(env, response, approval, device_code, seconds, details)
    return response
  }
  if (path === '/auth/poll') {
    const pending = await read(request, env, approval)
    if (!pending || pending.code !== request.headers.get('X-Mosaic-Code')) return json({ error: 'expired' })
    const result = await relay(request, env, 'device/token', {
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code', client_id: 'edgecode-web', device_code: pending.token,
    })
    if (result.status === 429) return json({ error: 'slow_down' })
    if (result.status === 400) {
      const { error } = await result.json<{ error: string }>()
      if (error === 'authorization_pending' || error === 'slow_down') return json({ error })
      const response = json({ error: error === 'access_denied' ? error : 'expired' })
      cookie(response, approval)
      return response
    }
    if (!result.ok) return json(null, 503)
    const { access_token, expires_in } = await result.json<{ access_token: string, expires_in: number }>()
    if (typeof access_token !== 'string' || !access_token || !Number.isInteger(expires_in) || expires_in < 1) return json(null, 503)
    const response = json({ signedIn: true })
    await issue(env, response, session, access_token, Math.min(86_400, expires_in))
    cookie(response, approval)
    return response
  }
  return json(null, 404)
}

async function route(request: Request, env: Env) {
  const url = new URL(request.url)
  const path = url.pathname
  if (url.origin !== origin) return json(null, 404)
  if (path.startsWith('/auth/') && !url.search) return auth(request, env, path)
  if (request.method !== 'GET' && request.method !== 'HEAD') return json(null, 405)
  if (path === '/index.html') return Response.redirect(origin + '/' + url.search, 302)
  if (path === '/' || path === '/licenses.txt' || path === '/social.png' || /^\/assets\/[\w.-]+$/.test(path)) {
    const headers = new Headers(request.headers)
    headers.delete('Cookie')
    headers.delete('Authorization')
    return env.ASSETS.fetch(new Request(request, { headers }))
  }
  if (path === '/dashboard' || path === '/dashboard/index.html') return Response.redirect(origin + '/dashboard/', 302)
  const page = path === '/dashboard/'
  if (!page && !/^\/dashboard\/assets\/[\w-]+\.js$/.test(path)) return json(null, 404)
  const viewer = await profile(request, env)
  if (!viewer && !page) return json(null, 401)
  // Serve the sign-in document at the same URL to keep #signal and #canary
  // in the browser. Never forward cookies or other credentials to static assets.
  const asset = await env.ASSETS.fetch(origin + (viewer ? path : '/sign-in/'), { method: request.method })
  const response = new Response(asset.body, asset)
  for (const [key, value] of Object.entries(privateHeaders)) response.headers.set(key, value)
  return response
}

export default {
  async fetch(request, env) {
    try { return await route(request, env) }
    catch { return json({ error: 'Sign-in unavailable. Please try again.' }, 503) }
  },
} satisfies ExportedHandler<Env>
