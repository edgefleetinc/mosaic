import assert from 'node:assert/strict'
import test from 'node:test'
import { BrowserClient, Scope } from '@sentry/browser'
import { dispatch } from '@edgecode/mosaic'
import { signalReporter } from '@edgecode/mosaic/signal'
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
  const error = new Error('sensitive-message')
  const invoke = dispatch({
    current: () => ({ user: 'secret-selector' }),
    onFailure: signalReporter(scope),
  }, () => {}, [{
    key: 'secret-selector', scope: 'user', id: 't_123', revision: 'r_99',
    implementation() { throw error },
  }], false)

  assert.throws(() => invoke('sensitive-arg'), e => e === error)
  await client.close(2000)
  assert.equal(envelopes.length, 1)
  const [[, [[header, event]]]] = envelopes
  assert.equal(header.type, 'event')
  assert.equal(event.release, 'fixture@1')
  assert.equal(event.level, 'error')
  assert.equal(event.tags['mosaic.tile'], 't_123')
  assert.equal(event.tags['mosaic.revision'], 'r_99')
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
      'mosaic.phase': 'invoke', 'mosaic.outcome': 'failed' },
    { 'mosaic.phase': 'resolve', 'mosaic.outcome': 'fallback' },
    { 'mosaic.phase': 'resolve', 'mosaic.outcome': 'rejected' },
  ])
  assert.doesNotMatch(JSON.stringify(envelopes), /secret-/)
})
