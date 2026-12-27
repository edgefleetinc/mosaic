import assert from 'node:assert/strict'
import test from 'node:test'
import { BrowserClient, Scope } from '@sentry/browser'
import { dispatch } from '@edgecode/mosaic'
import { signalReporter } from '@edgecode/mosaic/signal'

test('Signal receives a scoped SDK event without the selector, arguments or raw error', async () => {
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
