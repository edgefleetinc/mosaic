import assert from 'node:assert/strict'
import test from 'node:test'
import { generateKeyPair, SignJWT } from 'jose'
import { resolveSelection } from '../examples/rollouts/selection.mjs'
import { createDemo } from '../examples/rollouts/demo.mjs'
import { listen } from '../examples/expo/api.mjs'
import catalog from '../examples/rollouts/catalog.json' with { type: 'json' }

test('only a verified, unexpired access token with a subject reaches the grant lookup', async () => {
  const issuer = 'https://id.example.test'
  const audience = 'local-api'
  const now = Math.floor(Date.now() / 1000)
  const { privateKey, publicKey } = await generateKeyPair('ES256')
  const unrelated = await generateKeyPair('ES256')
  const subjects = []
  const verify = token => resolveSelection(token, {
    key: publicKey, issuer, audience,
    getPlan(userId) { subjects.push(userId); return null },
  })
  function issue(changes = {}, options = {}) {
    return new SignJWT({ iss: issuer, aud: audience, exp: now + 120, sub: 'demo-123', ...changes })
      .setProtectedHeader({ typ: options.type ?? 'at+jwt', alg: 'ES256' })
      .sign(options.key ?? privateKey)
  }
  for (const token of [
    'invalid', await issue({ exp: now - 10 }), await issue({ exp: undefined }),
    await issue({ nbf: now + 60 }), await issue({ iss: 'https://other.example.test' }),
    await issue({ aud: 'unrelated-api' }), await issue({ sub: undefined }),
    await issue({ sub: '   ' }), await issue({ sub: 42 }),
    await issue({}, { type: 'JWT' }), await issue({}, { key: unrelated.privateKey }),
  ]) await assert.rejects(verify(token))
  assert.deepEqual(subjects, [])
  assert.equal(await verify(await issue({ user: 'ignored', allowed: [catalog.tiles[0].id] })), null)
  assert.deepEqual(subjects, ['demo-123'])
})

test('unmodified signed tokens see only their current grants, including rollback', async () => {
  const demo = await createDemo()
  const target = await demo.login('maya')
  const control = await demo.login('leo')
  assert.throws(() => demo.login('not-a-profile'), /Unknown/)
  assert.equal(await demo.resolve(target), null)
  demo.setPolicy('hotfix')
  const until = Date.now() + 301000
  await Promise.all(Array.from({ length: 12 }, async (_, i) => {
    const result = await demo.resolve(i % 2 ? control : target)
    if (i % 2) return assert.equal(result, null)
    assert.equal(result.release, catalog.release)
    assert.deepEqual(result.tiles, [{ id: 't_17', revision: 'r_1' }])
    assert.ok(result.expiresAt <= until && result.expiresAt > Date.now())
    assert.doesNotMatch(JSON.stringify(result), /user_290|user_118|issuer|token|bearer/i)
  }))
  demo.setPolicy('off')
  assert.deepEqual(await Promise.all([demo.resolve(target), demo.resolve(control)]), [null, null])
})

test('loopback demo verifies bearer tokens, ignores client selectors and prevents shared caching', async t => {
  const server = await listen(0)
  t.after(() => server.close(true))
  const post = (path, headers = {}, input) => fetch(new URL(path, server.url), {
    method: 'POST', headers, body: JSON.stringify(input),
  })
  const start = async () => {
    const response = await post('/demo/policy', { 'X-Mosaic-Demo': 'new' }, 'off')
    assert.equal(response.status, 200)
    return { 'X-Mosaic-Demo': (await response.json()).id }
  }
  const demo = await start()
  const login = await post('/demo/login/maya', demo)
  assert.equal(login.headers.get('cache-control'), 'private, no-store')
  const { token } = await login.json()
  assert.equal((await post('/selection?user=s1', demo)).status, 401)
  assert.equal((await post('/selection', { ...demo, Authorization: 'Bearer invalid' })).status, 401)
  assert.equal((await post('/demo/login/leo')).status, 404)
  assert.equal((await post('/demo/policy', { ...demo, Origin: 'https://elsewhere.test' }, 'hotfix')).status, 403)
  const headers = { ...demo, Authorization: 'Bearer ' + token }
  assert.equal(await (await post('/selection?user=s1', headers)).json(), null)
  assert.equal((await post('/demo/policy', demo, 'hotfix')).status, 200)
  const response = await post('/selection', headers)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.match(response.headers.get('vary'), /Authorization/)
  assert.deepEqual((await response.json()).tiles, [{ id: 't_17', revision: 'r_1' }])
  const other = await start()
  assert.equal((await post('/selection', { ...headers, ...other })).status, 401)
  const alternate = await (await post('/demo/login/maya', other)).json()
  assert.equal(await (await post('/selection', { ...other, Authorization: 'Bearer ' + alternate.token })).json(), null)
  assert.equal((await post('/demo/preview', demo, { percent: 10, allowed: ['missing'] })).status, 400)
  assert.equal((await post('/demo/policy', demo, { percent: 10, allowed: 't_17' })).status, 400)
  const preview = await (await post('/demo/preview', demo, { percent: 100, allowed: ['t_18'] })).json()
  assert.equal(preview.affected, 100)
  assert.equal(preview.added, 99)
  assert.equal(preview.changed, 1)
  assert.doesNotMatch(JSON.stringify(preview), /user_290|user_118|sample-/)
  assert.deepEqual((await (await post('/selection', headers)).json()).tiles, [{ id: 't_17', revision: 'r_1' }])
  assert.equal((await post('/demo/policy', demo, 'off')).status, 200)
  assert.equal(await (await post('/selection', headers)).json(), null)
})
