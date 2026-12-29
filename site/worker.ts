import { base64url, EncryptJWT, jwtDecrypt } from 'jose'
import { dashboardLink } from './dashboardLink'

const origin = 'https://mosaic.edgecode.dev'
const googleFlow = '__Host-mosaic-google'
const session = '__Host-mosaic-session'
export const sessionSeconds = 86_400
type User = { id: string, email: string, name: string }
type Claims = { token: string, google?: User, fragment?: string }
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

async function seal(env: Env, name: string, claims: Claims, seconds: number) {
  const sealed = await new EncryptJWT(claims)
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .setIssuer(origin).setAudience(name).setIssuedAt().setExpirationTime(Math.floor(Date.now() / 1000) + seconds)
    .encrypt(sessionKey(env))
  if (sealed.length > 4000) throw new Error('Invalid session size')
  return sealed
}

async function read(request: Request, env: Env, name: string) {
  const pair = request.headers.get('Cookie')?.split(';').map(s => s.trim()).find(s => s.startsWith(name + '='))
  if (!pair || pair.length > 4096) return
  const key = sessionKey(env)
  try {
    const { payload } = await jwtDecrypt<Claims>(pair.slice(name.length + 1), key, {
      issuer: origin, audience: name, requiredClaims: ['exp'],
      keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'],
    })
    if (typeof payload.token === 'string' && payload.token && payload.exp) {
      return { token: payload.token, expiresAt: payload.exp * 1000, google: payload.google, fragment: payload.fragment }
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

async function relayUser(request: Request, env: Env, token: string) {
  const result = await relay(request, env, 'get-session', undefined, token)
  if (result.status === 401) return
  if (!result.ok) throw new Error('Session unavailable')
  return (await result.json<{ user: User } | null>())?.user
}

async function profile(request: Request, env: Env) {
  const current = await read(request, env, session)
  if (!current) return
  const user = current.google
    ? await env.GOOGLE_LOGINS.getByName(current.token).active() && current.google
    : await relayUser(request, env, current.token)
  if (!user || typeof user.id !== 'string' || !user.id || typeof user.email !== 'string' || !user.email.trim()) return
  const name = typeof user.name === 'string' && user.name.trim() || user.email
  // Local sample storage is namespaced by immutable identity, never by email.
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('mosaic:' + user.id))
  const workspace = base64url.encode(new Uint8Array(digest))
  return { workspace, name, email: user.email, expiresAt: current.expiresAt }
}

const hex = /^[a-f0-9]{64}$/
function toHex(bytes: Uint8Array) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}
function randomHex() {
  return toHex(crypto.getRandomValues(new Uint8Array(32)))
}
async function digest(value: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return toHex(new Uint8Array(hash))
}

// Invoked only by the private MosaicLogin entrypoint. The Edgecode site has
// verified a new Google session. Mosaic receives no Google or site credentials.
export async function issueGoogleLogin(request: Request, env: Env) {
  if (request.method !== 'POST' || request.url !== 'https://mosaic.internal/login') return json(null, 404)
  const data = await request.json<{ challenge: string, subject: string, email: string, name: string }>().catch(() => null)
  if (!data || typeof data.challenge !== 'string' || !hex.test(data.challenge) ||
      typeof data.subject !== 'string' || !data.subject || typeof data.email !== 'string' || !data.email.trim() ||
      typeof data.name !== 'string') return json(null, 400)
  const code = randomHex()
  const token = await digest(code)
  const google = { id: data.subject, email: data.email, name: data.name }
  const sealed = await seal(env, session, { token, google }, sessionSeconds)
  await env.GOOGLE_LOGINS.getByName(token).grant(data.challenge, sealed)
  return new Response(code, { headers: privateHeaders })
}

async function googleAvailable() {
  try {
    const result = await fetch('https://edgecode.dev/api/auth/mosaic', {
      redirect: 'manual', signal: AbortSignal.timeout(5000),
    })
    return result.ok && (await result.json<{ enabled?: boolean }>()).enabled === true
  } catch { return false }
}

async function startGoogle(env: Env, hash: unknown) {
  const fragment = dashboardLink(hash)
  const token = randomHex()
  const response = json({ challenge: await digest(token) })
  cookie(response, googleFlow, await seal(env, googleFlow, { token, fragment }, 600), 600)
  return response
}

async function finishGoogle(request: Request, env: Env, url: URL) {
  const pending = await read(request, env, googleFlow)
  const [code, extra] = url.searchParams.getAll('code')
  let sealed: string | null = null
  if (pending && code && extra === undefined && hex.test(code) && !url.searchParams.has('error')) {
    try {
      const login = env.GOOGLE_LOGINS.getByName(await digest(code))
      sealed = await login.redeem(await digest(pending.token))
    } catch { /* Show the same retry message without exposing provider details. */ }
  }
  const status = sealed ? '' : pending ? '?google=failed' : '?google=expired'
  const location = origin + '/dashboard/' + status + (pending?.fragment ?? '')
  const response = new Response(null, { status: 303, headers: { ...privateHeaders, location } })
  if (sealed) cookie(response, session, sealed, sessionSeconds)
  cookie(response, googleFlow)
  return response
}

async function signOut(request: Request, env: Env) {
  // Always clear this browser's credentials even when the service is down.
  let revoked = true
  try {
    const current = await read(request, env, session)
    if (current?.google) await env.GOOGLE_LOGINS.getByName(current.token).revoke()
    else if (current) {
      const result = await relay(request, env, 'sign-out', {}, current.token)
      revoked = result.ok || result.status === 401
    }
  } catch { revoked = false }
  const response = json({ revoked })
  cookie(response, session)
  cookie(response, googleFlow)
  return response
}

async function fields(request: Request) {
  if (!request.body || request.headers.get('Content-Type') !== 'application/json') return
  // Bound streamed bodies too, even when there is no Content-Length.
  const bytes = new Uint8Array(4096)
  let offset = 0
  for await (const part of request.body) {
    if (offset + part.length > bytes.length) return
    bytes.set(part, offset)
    offset += part.length
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes.subarray(0, offset))) as Record<string, unknown>
  } catch { return }
}

async function auth(request: Request, env: Env, path: string) {
  if (path === '/auth/session' && request.method === 'GET') return json(await profile(request, env) ?? null)
  if (path === '/auth/google' && request.method === 'GET') return json({ enabled: await googleAvailable() })
  if (request.method !== 'POST') return json(null, 405)
  if (request.headers.get('Origin') !== origin || request.headers.get('X-Mosaic-Auth') !== '1') return json(null, 403)
  if (path === '/auth/sign-out') return signOut(request, env)
  if (!['/auth/google', '/auth/login', '/auth/signup'].includes(path)) return json(null, 404)
  const data = await fields(request)
  if (!data || typeof data !== 'object') return json(null, 400)
  if (await profile(request, env)) return json({ signedIn: true })
  if (path === '/auth/google') return startGoogle(env, data.fragment)

  // Only these fields reach Better Auth. Its session token never reaches page scripts.
  const signup = path === '/auth/signup'
  const email = typeof data.email === 'string' ? data.email.trim() : ''
  const name = typeof data.name === 'string' ? data.name.trim() : ''
  const password = data.password
  if (!email || email.length > 320 || typeof password !== 'string' || !password || password.length > 128 ||
      (signup && (!name || name.length > 120 || password.length < 12))) return json({ error: 'invalid' })
  const result = await relay(request, env, signup ? 'sign-up/email' : 'sign-in/email',
    signup ? { email, name, password } : { email, password })
  if (result.status === 429) return json({ error: 'limited' })
  if ([400, 401, 403, 409, 422].includes(result.status)) return json({ error: 'invalid' })
  if (!result.ok) return json(null, 503)
  const { token } = await result.json<{ token?: string }>()
  if (typeof token !== 'string' || !token) return json(null, 503)
  const response = json({ signedIn: true })
  cookie(response, session, await seal(env, session, { token }, sessionSeconds), sessionSeconds)
  cookie(response, googleFlow)
  return response
}

async function route(request: Request, env: Env) {
  const url = new URL(request.url)
  const path = url.pathname
  if (url.origin !== origin) return json(null, 404)
  if (path === '/auth/google/callback' && request.method === 'GET') return finishGoogle(request, env, url)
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
  // The cross-origin Google form sends only Mosaic's origin to the shared site.
  if (!viewer) response.headers.set('Referrer-Policy', 'strict-origin')
  return response
}

export default {
  async fetch(request, env) {
    try { return await route(request, env) }
    catch { return json({ error: 'Sign-in unavailable. Please try again.' }, 503) }
  },
} satisfies ExportedHandler<Env>
