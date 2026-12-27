import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { withMosaic, current } from '@edgecode/mosaic/node'
import { bind, compose, components } from '@edgecode/mosaic/runtime'
import { manifestPath, artifactPath } from '../packages/mosaic/src/protocol.js'

const catalog = {
  release: 'fixture@1',
  tiles: [
    { id: 'team', revision: 'r1', hash: 'a'.repeat(64), key: 'depot', scope: 'org', target: 'queue', operation: 'replace',
      source: 'team-only', factory: () => ({ label: () => 'team' }) },
    { id: 'me', revision: 'r2', hash: 'b'.repeat(64), key: 'operator', scope: 'user', target: 'queue', operation: 'wrap',
      source: 'operator-only', factory: (_, __, original) => ({ label: () => 'me+' + original().label() }) },
  ],
}
const operator = { binding: 'session-a', version: '1', org: 'depot', user: 'operator', allowed: ['me', 'team'] }
const team = { binding: 'session-b', version: '1', org: 'depot', user: 'agent', allowed: ['team'] }
const label = bind(current, 'queue', { label: () => 'base' }, 'label')
const request = (path = '/', who = 'a', init = {}) => new Request('https://example.test' + path, {
  ...init, headers: { cookie: 'session=' + who, ...init.headers },
})
function app(handler, sessions = { a: operator, b: team }, onFailure) {
  return withMosaic({ fetch: handler }, {
    catalog, onFailure,
    resolve: req => sessions[req.headers.get('cookie').slice(8)],
  })
}

test('request-local overrides stay isolated across interleaved awaits and streaming pulls', async () => {
  const barrier = Promise.withResolvers()
  let waiting = 0
  const handler = app(async () => {
    const first = label()
    if (++waiting === 3) barrier.resolve()
    await barrier.promise
    const second = label()
    return new Response(new ReadableStream({
      async pull(controller) {
        await new Promise(resolve => setImmediate(resolve))
        controller.enqueue(new TextEncoder().encode([first, second, label()].join('/')))
        controller.close()
      },
    }, { highWaterMark: 0 }))
  })
  const results = await Promise.all(['a', 'b', 'c'].map(who => handler.fetch(request('/', who))))
  assert.throws(() => label(), /request handler/)
  assert.deepEqual(await Promise.all(results.map(res => res.text())), [
    'me+team/me+team/me+team', 'team/team/team', 'base/base/base',
  ])
})

test('every private fetch checks current identity, active membership, assignment and version', async () => {
  const sessions = { a: operator, b: team, other: { ...operator, binding: 'session-c' } }
  const handler = app(() => new Response(current().snapshot), sessions)
  const snapshot = await (await handler.fetch(request())).text()
  const url = manifestPath(snapshot)
  const manifest = await (await handler.fetch(request(url))).json()
  assert.deepEqual(manifest.tiles.map(t => t.id), ['team', 'me'])
  assert.doesNotMatch(JSON.stringify(manifest), /operator|depot|session-a|team-only/)
  const path = artifactPath(snapshot, manifest.tiles[1])
  const file = await handler.fetch(request(path))
  assert.equal(await file.text(), 'operator-only')
  assert.match(file.headers.get('Content-Type'), /^text\/javascript/)
  for (const req of [
    request(path, 'other'), request(url, 'b'), request(path, 'c'),
    request(url + '?user=operator&org=depot', 'b'),
    request(path.replace(/b{64}/, 'c'.repeat(64))),
    request(path, 'a', { method: 'POST' }),
    request(url, 'a', { headers: { 'Sec-Fetch-Site': 'cross-site' } }),
  ]) {
    const denied = await handler.fetch(req)
    assert.equal(denied.status, 404)
    assert.equal(await denied.text(), '')
    assert.equal(denied.headers.get('Cache-Control'), 'private, no-store')
  }
  for (const change of [{ user: 'other' }, { org: 'other' }, { version: '2' }, { allowed: ['team'] }, { allowed: [] }]) {
    sessions.a = { ...operator, ...change }
    assert.equal((await handler.fetch(request(url))).status, 404)
    assert.equal((await handler.fetch(request(path))).status, 404)
  }
  const otherSnapshot = await (await handler.fetch(request('/', 'other'))).text()
  assert.equal((await handler.fetch(request(artifactPath(otherSnapshot, manifest.tiles[1]), 'other'))).status, 200)
})

test('fallback uses base on failed resolution and preserves response semantics', async () => {
  const failures = []
  const handler = withMosaic({
    fetch: () => new Response(label(), { status: 202, headers: {
      'Cache-Control': 'public, max-age=3600', Vary: 'Accept-Encoding', 'Set-Cookie': 'opaque=value',
    } }),
  }, { catalog, resolve: () => { throw Error('offline') }, onFailure: t => failures.push(t) })
  const res = await handler.fetch(request())
  assert.equal(res.status, 202)
  assert.equal(res.headers.get('Cache-Control'), 'private, no-store')
  assert.match(res.headers.get('Vary'), /Accept-Encoding/)
  assert.deepEqual(res.headers.getSetCookie(), ['opaque=value'])
  assert.equal(await res.text(), 'base')
  assert.deepEqual(failures, [{ 'mosaic.phase': 'resolve', 'mosaic.outcome': 'fallback' }])
  const recovery = await handler.fetch(request('/?__mosaic_base=1'))
  assert.equal(await recovery.text(), 'base')
  assert.equal(failures.length, 1)
  assert.equal((await handler.fetch(request('/_mosaic/anything'))).status, 404)
})

test('rotating the user within one organization invalidates even a team-only snapshot', async () => {
  const sessions = { a: team }
  const handler = app(() => new Response(current().snapshot), sessions)
  const previous = await (await handler.fetch(request())).text()
  sessions.a = { ...team, user: 'another-user' }
  const res = await handler.fetch(request(manifestPath(previous)))
  assert.equal(res.status, 404)
  assert.notEqual(await (await handler.fetch(request())).text(), previous)
})

test('the selection header can opt down to base or reject a stale action before it runs', async () => {
  const sessions = { a: operator }
  const ran = []
  const handler = app(req => {
    ran.push([req.method, req.url, label()])
    return new Response(current().snapshot)
  }, sessions)
  const snapshot = await (await handler.fetch(request())).text()
  const recovery = await handler.fetch(request('/orders?filter=open&__mosaic_base=1'))
  assert.equal(await recovery.text(), 'base')
  const submit = selection => handler.fetch(request('/export', 'a', {
    method: 'POST', headers: { 'X-Mosaic-Snapshot': selection },
  }))
  assert.equal(await (await submit('base')).text(), 'base')
  assert.equal(await (await submit(snapshot)).text(), snapshot)
  sessions.a = team
  assert.equal((await submit(snapshot)).status, 409)
  assert.equal((await submit('a-made-up-selection')).status, 409)
  assert.deepEqual(ran, [
    ['GET', 'https://example.test/', 'me+team'],
    ['GET', 'https://example.test/orders?filter=open', 'base'],
    ['POST', 'https://example.test/export', 'base'],
    ['POST', 'https://example.test/export', 'me+team'],
  ])
})

test('diagnostics expose only immutable selected tile metadata', () => {
  const scope = compose('s1', [{ ...catalog.tiles[0], exports: ['label'] }])
  assert.deepEqual(scope.tiles, [{
    id: 'team', revision: 'r1', operation: 'replace', target: 'queue', slot: undefined, exports: ['label'],
  }])
  assert.throws(() => scope.tiles.pop(), TypeError)
  assert.throws(() => { scope.tiles[0].target = 'another' }, TypeError)
  assert.throws(() => scope.tiles[0].exports.push('extra'), TypeError)
})

test('failed factories fall back once per layer and preserve working selections', async () => {
  const events = []
  function broken() { throw new Error('sensitive message') }
  const scope = compose('s1', [
    catalog.tiles[0],
    { ...catalog.tiles[1], factory: broken },
    { id: 'extra', revision: 'r1', operation: 'append', slot: 'notes', factory: broken },
  ], async tags => { events.push(tags); throw new Error('offline') })
  const read = bind(() => scope, 'queue', { label: () => 'base' }, 'label')
  assert.equal(read(), 'team')
  assert.equal(read(), 'team')
  assert.equal(scope.slots.has('notes'), false)
  assert.deepEqual(events.map(e => [e['mosaic.tile'], e['mosaic.phase'], e['mosaic.outcome']]),
    [['extra', 'load', 'fallback'], ['me', 'load', 'fallback']])
  assert.doesNotMatch(JSON.stringify(events), /sensitive|operator|binding|depot/)
})

test('slot order includes base children followed by all selected additions', () => {
  const tiles = ['org-a', 'org-z', 'user-a'].map(id => ({
    slot: 'actions', id, factory: () => ({ default: () => createElement('li', null, id) }),
  }))
  const scope = compose('s1', tiles)
  const { MosaicSlot } = components(() => scope)
  const html = renderToStaticMarkup(createElement(MosaicSlot,
    { name: 'actions' }, createElement('li', null, 'base')))
  assert.equal(html, '<li>base</li><li>org-a</li><li>org-z</li><li>user-a</li>')
})

test('a wrapper reports only its own failures and never replays lower calls', () => {
  const baseError = new Error('base')
  const failures = []
  let calls = 0
  const base = { quote() { calls++; throw baseError } }
  const inner = {
    id: 't2', revision: 'rev1', target: 'shipping', operation: 'wrap',
    factory: (_r, _j, original) => ({ quote(mode) {
      if (mode === 'override') throw new Error('tile')
      return original().quote()
    } }),
  }
  const outer = {
    ...inner, id: 't3',
    factory: (_r, _j, original) => ({ quote: mode => original().quote(mode) }),
  }
  const scope = compose('s1', [inner, outer], tags => { failures.push(tags); throw new Error('offline') })
  const quote = bind(() => scope, 'shipping', base, 'quote')
  assert.throws(() => quote('base'), e => e === baseError)
  assert.equal(calls, 1)
  assert.equal(failures.length, 0)
  assert.throws(() => quote('override'), /tile/)
  assert.equal(calls, 1)
  assert.deepEqual(failures, [{
    'mosaic.tile': 't2', 'mosaic.revision': 'rev1',
    'mosaic.operation': 'wrap', 'mosaic.phase': 'invoke', 'mosaic.outcome': 'failed',
  }])
})

test('stream cancellation reaches the producer in its original scope', async () => {
  let cancelled
  const handler = app(() => new Response(new ReadableStream({
    cancel(reason) { cancelled = [reason, label()] },
  })))
  const res = await handler.fetch(request())
  await res.body.cancel('left')
  assert.deepEqual(cancelled, ['left', 'me+team'])
})
