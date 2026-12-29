import assert from 'node:assert/strict'
import test from 'node:test'
import { BrowserClient, Scope } from '@sentry/browser'
import { dispatch } from '@edgecode/mosaic'
import { signalPerformance, signalReporter } from '@edgecode/mosaic/signal'
import { withMosaic, current } from '@edgecode/mosaic/node'
import { bind } from '@edgecode/mosaic/runtime'

function recordingSDK() {
  const envelopes = []
  const client = new BrowserClient({
    dsn: 'https://example@localhost/1',
    release: 'fixture@1',
    environment: 'test',
    integrations: [],
    transport: () => ({
      async send(envelope) { envelopes.push(envelope); return { statusCode: 200 } },
      async flush() { return true },
    }),
  })
  const scope = new Scope()
  scope.setClient(client)
  return { client, scope, envelopes }
}

test('Signal receives a scoped SDK event without the selector, arguments or raw error', async () => {
  const { client, scope, envelopes } = recordingSDK()
  scope.setTags({ component: 'host', service: 'app' })
  const error = new Error('sensitive-message')
  const invoke = dispatch({
    current: () => ({ user: 'secret-selector' }),
    onFailure: signalReporter(scope),
  }, () => {}, [{
    key: 'secret-selector', scope: 'user', id: 't_123', revision: 'r_99',
    implementation() { throw error },
  }], false)

  assert.throws(() => invoke('sensitive-arg'), e => e === error)
  scope.captureEvent({ message: 'Unrelated host event' })
  await client.close(2000)
  assert.equal(envelopes.length, 2)
  assert.deepEqual(envelopes[1][1][0][1].tags, { component: 'host', service: 'app' })
  const [[, [[header, event]]]] = envelopes
  assert.equal(header.type, 'event')
  assert.equal(event.release, 'fixture@1')
  assert.equal(event.level, 'error')
  assert.equal(event.tags['mosaic.tile'], 't_123')
  assert.equal(event.tags['mosaic.revision'], 'r_99')
  assert.equal(event.tags.component, 'mosaic.t_123.r_99.')
  assert.equal(event.tags.service, 'mosaic.invoke.failed')
  assert.doesNotMatch(JSON.stringify(envelopes), /secret-selector|sensitive-arg|sensitive-message/)
})

test('private SDK envelopes distinguish resolution from wrapper failures without request data', async () => {
  const { client, scope, envelopes } = recordingSDK()
  const read = bind(current, 'service', { read: () => 'base' }, 'read')
  const handler = withMosaic({ fetch: () => new Response(read('secret-argument')) }, {
    catalog: { release: 'fixture@1', tiles: [{
      id: 't_1', revision: 'r_2', operation: 'wrap', target: 'service',
      scope: 'user', key: 'secret-selector', hash: 'f'.repeat(64),
      factory: () => ({ read: () => { throw Error('secret-message') } }),
    }] },
    resolve(request) {
      if (request.headers.has('cookie')) {
        return { user: 'secret-selector', binding: 'secret-binding', version: '1', allowed: ['t_1'] }
      }
      throw Error('secret-auth-failure')
    },
    onFailure: signalReporter(scope),
  })
  const url = 'https://example.test/secret-path'
  await assert.rejects(handler.fetch(new Request(url, { headers: { cookie: 'id=secret-cookie' } })), /secret-message/)
  assert.equal(await (await handler.fetch(new Request(url))).text(), 'base')
  const stale = await handler.fetch(new Request(url, { headers: {
    cookie: 'id=secret-cookie', 'X-Mosaic-Snapshot': 'secret-stale-selection',
  } }))
  assert.equal(stale.status, 409)
  await client.close(2000)
  assert.equal(envelopes.length, 3)
  assert.equal(envelopes[2][1][0][1].level, 'warning')
  assert.equal(envelopes[2][1][0][1].message, 'Mosaic selection changed')
  assert.deepEqual(envelopes.map(envelope => envelope[1][0][1].tags), [
    { 'mosaic.tile': 't_1', 'mosaic.revision': 'r_2', 'mosaic.operation': 'wrap',
      'mosaic.phase': 'invoke', 'mosaic.outcome': 'failed', component: 'mosaic.t_1.r_2.', service: 'mosaic.invoke.failed' },
    { 'mosaic.phase': 'resolve', 'mosaic.outcome': 'fallback' },
    { 'mosaic.phase': 'resolve', 'mosaic.outcome': 'rejected' },
  ])
  assert.doesNotMatch(JSON.stringify(envelopes), /secret-/)
})

test('long opaque tile references survive Signal’s tag length limit', async () => {
  const { scope, client, envelopes } = recordingSDK()
  const id = 'tile_' + 't'.repeat(123)
  const revision = 'r'.repeat(128)
  await signalReporter(scope)({
    'mosaic.tile': id, 'mosaic.revision': revision, 'mosaic.phase': 'invoke', 'mosaic.outcome': 'failed',
  })
  await client.close(2000)
  const { tags } = envelopes[0][1][0][1]
  assert.match(tags.component, /^mosaic\.sha256\.[a-f0-9]{64}$/)
  assert.ok(tags.component.length <= 80)
})

test('performance sampling is optional and fails independently of synchronous application work', async t => {
  const key = 'a'.repeat(32)
  const events = []
  const client = { captureEvent(event) { events.push(event); throw Error('SDK offline') } }
  for (const sampleRate of [-1, 2, undefined, NaN]) {
    assert.throws(() => signalPerformance(client, { sampleRate }), /sample rate/)
  }
  const input = { routes: [key, key, 'invalid-route'], arm: 'override', failed: true, durationMs: 3 }
  await signalPerformance(client, { sampleRate: 0 })(input)
  assert.equal(events.length, 0)
  const original = new Error('original')
  const tile = { id: 't', revision: 'r', scope: 'user', key: 'u', implementation: () => { throw original } }
  const enabled = signalPerformance(client, { sampleRate: 1 })
  const context = {
    current: () => ({ user: 'u', measurements: [{ id: 't', revision: 'r', routes: input.routes }] }),
    onExecution: enabled,
  }
  const invoke = dispatch(context, () => 0, [tile], false)
  assert.throws(invoke, e => e === original)
  assert.equal(events.length, 1)
  assert.equal(events[0].contexts.trace.status, 'internal_error')
  t.mock.method(globalThis.performance, 'now', () => { throw new Error('No timer') })
  assert.throws(invoke, e => e === original)
  assert.equal(events.length, 1)
})
