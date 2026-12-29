import assert from 'node:assert/strict'
import { test } from 'node:test'
import { credentials, fixture, host } from './hosted-fixture.mjs'

async function client(t) {
  const { state, grant, handle, close } = await fixture()
  t.after(close)
  const get = (path, cookie = '') => handle(path, { headers: { cookie }, redirect: 'manual' })
  const post = (action, data = {}, cookie = '', headers = {}) => handle('/auth/' + action, {
    method: 'POST', headers: { origin: host, 'X-Mosaic-Auth': '1', 'Content-Type': 'application/json', cookie, ...headers },
    body: JSON.stringify(data),
  })
  const start = async fragment => {
    const response = await post('google', { fragment })
    const pending = sealed(response)
    const { challenge } = await response.json()
    assert.match(challenge, /^[0-9a-f]{64}$/)
    const result = await grant({ challenge })
    const code = await result.text()
    assert.match(code, /^[0-9a-f]{64}$/)
    return { pending, path: '/auth/google/callback?code=' + code }
  }
  return { state, grant, get, post, start }
}

function sealed(response) {
  assert.match(response.headers.get('cache-control'), /private, no-store/)
  const cookie = response.headers.getSetCookie()[0]
  assert.match(cookie, /^__Host-mosaic-(session|google)=[^;]+; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=\d+$/)
  assert.doesNotMatch(cookie, /private-bearer-|private-id|example.test|upstream/)
  return cookie.split(';')[0]
}

test('only the sign-in page and public site are available without a verified session', async t => {
  const { get, post, state } = await client(t)
  assert.equal(await (await get('/dashboard/')).text(), '/sign-in/')
  assert.equal((await get('/dashboard/index.html')).status, 302)
  assert.equal((await get('/dashboard/assets/index-123.js')).status, 401)
  assert.equal(await (await get('/')).text(), '/')
  assert.equal(await (await get('/auth/session')).json(), null)
  assert.deepEqual(await (await get('/auth/google', 'other=ignore')).json(), { enabled: true })
  state.enabled = false
  assert.deepEqual(await (await get('/auth/google')).json(), { enabled: false })
  for (const action of ['google', 'login', 'signup', 'sign-out']) {
    assert.equal((await post(action, credentials, '', { origin: 'https://other.example' })).status, 403)
    assert.equal((await post(action, credentials, '', { 'X-Mosaic-Auth': '' })).status, 403)
  }
  assert.equal((await get('/auth/login')).status, 405)
  assert.equal((await post('login', { ...credentials, padding: 'a'.repeat(4096) })).status, 400)
  assert.equal((await post('login', credentials, '', { 'Content-Type': 'text/plain' })).status, 400)
  for (const action of ['start', 'poll', 'google/callback']) assert.equal((await post(action)).status, 404)
  assert.equal((await get('/operator')).status, 404)
  assert.equal((await get('/login')).status, 404)
  assert.equal(state.requests.length, 0)
})

test('email login keeps the token private, scopes the profile, and honors relay revocation', async t => {
  const { state, get, post } = await client(t)
  const result = await post('login', { ...credentials, callbackURL: 'https://example.test', name: 'ignored' }, 'other=private')
  const signed = sealed(result)
  assert.deepEqual(await result.json(), { signedIn: true })
  assert.equal(state.requests[0].path, '/api/auth/sign-in/email')
  assert.deepEqual(state.requests[0].data, credentials)
  assert.equal(state.requests[0].headers.has('cookie'), false)
  assert.equal(result.headers.getSetCookie().some(c => c.startsWith('upstream=')), false)
  assert.equal(await (await get('/dashboard/', signed)).text(), '/dashboard/')
  assert.equal((await get('/dashboard/assets/index-123.js', signed)).status, 200)
  const identity = await (await get('/auth/session', signed)).json()
  assert.equal(identity.name, 'Sam')
  assert.equal(identity.email, credentials.email)
  assert.doesNotMatch(JSON.stringify(identity), /private-bearer|private-id/)
  assert.match(identity.workspace, /^[\w-]{43}$/)
  assert.ok(identity.expiresAt - Date.now() <= 86_400_000)
  assert.deepEqual(await (await post('google', {}, signed)).json(), { signedIn: true })
  assert.equal((await post('sign-out', {}, signed, { origin: 'null' })).status, 403)
  state.unavailable = true
  const failed = await get('/dashboard/', signed)
  assert.equal(failed.status, 503)
  assert.doesNotMatch(await failed.text(), /Internal error/)
  state.unavailable = false
  const out = await post('sign-out', {}, signed)
  assert.deepEqual(await out.json(), { revoked: true })
  assert.equal(out.headers.getSetCookie().filter(value => value.includes('Max-Age=0')).length, 2)
  assert.equal(state.sessions.size, 0)
  assert.equal(await (await get('/auth/session', signed)).json(), null)
  assert.equal(await (await get('/dashboard/', signed)).text(), '/sign-in/')
})

test('signup uses the Edgecode policy and offers safe errors for email authentication', async t => {
  const { state, get, post } = await client(t)
  for (const input of [credentials, { ...credentials, name: '  ' }, { ...credentials, name: 'Sam', password: 'short' }]) {
    assert.deepEqual(await (await post('signup', input)).json(), { error: 'invalid' })
  }
  assert.equal(state.requests.length, 0)
  const fields = { ...credentials, name: 'Sam' }
  const signed = sealed(await post('signup', { ...fields, role: 'ignored' }))
  assert.equal(state.requests[0].path, '/api/auth/sign-up/email')
  assert.deepEqual(state.requests[0].data, fields)
  assert.equal((await (await get('/auth/session', signed)).json()).name, 'Sam')
  for (const status of [401, 422, 429, 503]) {
    state.status = status
    const response = await post('login', credentials)
    assert.equal(response.headers.has('Set-Cookie'), false)
    if (status === 503) assert.equal(response.status, 503)
    else assert.deepEqual(await response.json(), { error: status === 429 ? 'limited' : 'invalid' })
  }
})

test('a Google grant needs the initiating browser, redeems once and revokes independently', async t => {
  const { state, get, post, start, grant } = await client(t)
  assert.equal((await grant({ challenge: 'invalid' })).status, 400)
  const { pending, path } = await start('#signal')
  assert.equal(await (await get('/dashboard/', pending)).text(), '/sign-in/')
  assert.equal(await (await get('/auth/session', pending.replace('google', 'session'))).json(), null)
  assert.equal((await get(path)).headers.get('location'), host + '/dashboard/?google=expired')
  const other = sealed(await post('google'))
  assert.equal((await get(path, other)).headers.get('location'), host + '/dashboard/?google=failed')
  const attempts = await Promise.all([get(path, pending), get(path, pending)])
  const successes = attempts.filter(r => r.headers.get('location') === host + '/dashboard/#signal')
  assert.equal(successes.length, 1)
  assert.equal(successes[0].status, 303)
  assert.equal(successes[0].headers.get('referrer-policy'), 'no-referrer')
  const signed = sealed(successes[0])
  assert.equal((await get(path, pending)).headers.get('location'), host + '/dashboard/?google=failed#signal')
  assert.equal(await (await get('/dashboard/', signed)).text(), '/dashboard/')
  assert.equal((await get('/dashboard/assets/entry-abc.js', signed)).status, 200)
  const identity = await (await get('/auth/session', signed)).json()
  const emailSession = sealed(await post('login', credentials))
  assert.equal(identity.workspace, (await (await get('/auth/session', emailSession)).json()).workspace)
  assert.equal(identity.name, 'Sam')
  assert.equal(identity.email, credentials.email)
  assert.deepEqual(await (await post('sign-out', {}, signed)).json(), { revoked: true })
  assert.equal(state.sessions.size, 1)
  assert.equal(await (await get('/auth/session', signed)).json(), null)
})

test('Google cancellation preserves only public links and never loads the dashboard', async t => {
  const { get, start } = await client(t)
  for (const fragment of ['#canary=10&tiles=t_17,t_18', '//invalid.example', '#private=1']) {
    const { pending, path } = await start(fragment)
    const suffix = fragment.startsWith('#canary') ? fragment : ''
    for (const callback of [path + '&code=', path + '&error=failed', '/auth/google/callback?error=failed']) {
      const result = await get(callback, pending)
      assert.equal(result.headers.get('location'), host + '/dashboard/?google=failed' + suffix)
      assert.deepEqual(result.headers.getSetCookie().map(s => s.split(';')[0]), ['__Host-mosaic-google='])
    }
  }
})

test('sign-out clears both cookies even when revocation cannot be confirmed', async t => {
  const { state, post } = await client(t)
  const signed = sealed(await post('login', credentials))
  state.unavailable = true
  const out = await post('sign-out', {}, signed)
  assert.deepEqual(await out.json(), { revoked: false })
  assert.equal(out.headers.getSetCookie().filter(value => value.includes('Max-Age=0')).length, 2)
})
