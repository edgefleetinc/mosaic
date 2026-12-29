import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixture, host } from './hosted-fixture.mjs'

function client() {
  const { state, handle, env } = fixture()
  const get = (path, cookie = '') => handle(new Request(host + path, { headers: { cookie } }))
  const post = (action, cookie = '', headers = {}) => handle(new Request(host + '/auth/' + action, {
    method: 'POST', headers: { origin: host, 'X-Mosaic-Auth': '1', 'X-Mosaic-Code': 'ABCD2345', cookie, ...headers },
  }))
  return { state, get, post, env }
}

function sealed(response) {
  assert.match(response.headers.get('cache-control'), /private, no-store/)
  const cookie = response.headers.getSetCookie()[0]
  assert.match(cookie, /^__Host-mosaic-.*; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=\d+$/)
  assert.doesNotMatch(cookie, /private-device-|private-bearer-/)
  return cookie.split(';')[0]
}

test('only the sign-in page and public site are available without a verified session', async () => {
  const { get, post } = client()
  assert.equal(await (await get('/dashboard/')).text(), '/sign-in/')
  assert.equal((await get('/dashboard/index.html')).status, 302)
  assert.equal((await get('/dashboard/assets/index-123.js')).status, 401)
  assert.equal(await (await get('/')).text(), '/')
  assert.equal(await (await get('/auth/session')).json(), null)
  assert.equal((await get('/auth/start')).status, 405)
  assert.equal((await post('start', '', { origin: 'https://other.example' })).status, 403)
  assert.equal((await post('start', '', { 'X-Mosaic-Auth': '' })).status, 403)
  assert.equal((await get('/operator')).status, 404)
})

test('device approval never doubles as a session and the relay controls revocation', async () => {
  const { state, get, post } = client()
  const begin = await post('start')
  assert.deepEqual(await begin.json(), { code: 'ABCD2345', seconds: 600, interval: 5 })
  const pending = sealed(begin)
  const other = await post('start', pending)
  const resumed = await other.json()
  assert.equal(resumed.code, 'ABCD2345')
  assert.ok(resumed.seconds > 0 && resumed.seconds <= 600)
  assert.equal(resumed.interval, 5)
  assert.equal(other.headers.has('set-cookie'), false)
  assert.equal(await (await get('/dashboard/', pending)).text(), '/sign-in/')
  assert.equal(await (await get('/auth/session', pending.replace('approval', 'session'))).json(), null)
  assert.deepEqual(await (await post('poll', pending, { 'X-Mosaic-Code': 'WRONG' })).json(), { error: 'expired' })
  for (const status of ['authorization_pending', 'slow_down', 'access_denied', 'expired_token']) {
    state.status = status
    const response = await post('poll', pending)
    if (status === 'access_denied' || status === 'expired_token') {
      assert.match(response.headers.get('set-cookie'), /approval=; .*Max-Age=0/)
    } else assert.equal(response.headers.has('set-cookie'), false)
    assert.deepEqual(await response.json(), { error: status === 'expired_token' ? 'expired' : status })
  }
  state.status = 'approved'
  const result = await post('poll', pending)
  const signed = sealed(result)
  assert.deepEqual(await result.json(), { signedIn: true })
  assert.equal(await (await get('/dashboard/', signed)).text(), '/dashboard/')
  assert.equal((await get('/dashboard/assets/index-123.js', signed)).status, 200)
  const identity = await (await get('/auth/session', signed)).json()
  assert.equal(identity.name, 'Sam')
  assert.equal(identity.email, 'sam@example.test')
  assert.doesNotMatch(JSON.stringify(identity), /private-bearer|private-id|private-device/)
  assert.match(identity.workspace, /^[\w-]{43}$/)
  assert.equal((await post('sign-out', signed, { origin: 'null' })).status, 403)
  state.unavailable = true
  const failed = await get('/dashboard/', signed)
  assert.equal(failed.status, 503)
  assert.doesNotMatch(await failed.text(), /Internal error/)
  state.unavailable = false
  const out = await post('sign-out', signed)
  assert.equal(out.status, 200)
  assert.deepEqual(await out.json(), { revoked: true })
  assert.equal(out.headers.getSetCookie().filter(value => value.includes('Max-Age=0')).length, 2)
  assert.equal(state.sessions.size, 0)
  assert.equal(await (await get('/auth/session', signed)).json(), null)
  assert.equal(await (await get('/dashboard/', signed)).text(), '/sign-in/')
})

test('sign-out clears both cookies even when revocation cannot be confirmed', async () => {
  const { state, post, env } = client()
  const pending = sealed(await post('start'))
  const signed = sealed(await post('poll', pending))
  state.unavailable = true
  for (const failure of ['network', 'unavailable']) {
    if (failure === 'unavailable') env.RELAY.fetch = async () => new Response(null, { status: 503 })
    const out = await post('sign-out', signed)
    assert.deepEqual(await out.json(), { revoked: false })
    assert.equal(out.headers.getSetCookie().filter(value => value.includes('Max-Age=0')).length, 2)
  }
})
