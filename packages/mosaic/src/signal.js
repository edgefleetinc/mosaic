import { signalComponent, signalOp, signalRoute } from './signal-protocol.js'

// Accept the host's SDK client. Do not initialize it or set global tags here.
export function signalReporter(client) {
  return async tags => {
    const phase = tags['mosaic.phase']
    const outcome = tags['mosaic.outcome']
    const stale = outcome === 'rejected'
    const ref = signalComponent(tags['mosaic.tile'], tags['mosaic.revision'])
    const component = typeof ref === 'string' ? ref : ref && await ref.catch(() => undefined)
    await client.captureEvent({
      message: stale ? 'Mosaic selection changed' : 'Mosaic ' + phase + ' failed',
      level: stale ? 'warning' : 'error',
      tags: component ? { ...tags, component, service: 'mosaic.' + phase + '.' + outcome } : tags,
    })
  }
}

// Random correlation IDs only. The host SDK still owns its DSN, release,
// environment, privacy filters, transport and rate limits.
function traceId(bytes) {
  const data = new Uint8Array(bytes)
  if (globalThis.crypto?.getRandomValues) crypto.getRandomValues(data)
  else for (let i = 0; i < bytes; i++) data[i] = Math.floor(Math.random() * 256)
  return Array.from(data, b => b.toString(16).padStart(2, '0')).join('')
}

export function signalPerformance(client, { sampleRate }) {
  if (!Number.isFinite(sampleRate) || sampleRate < 0 || sampleRate > 1) {
    throw new Error('Specify a Mosaic execution sample rate between 0 and 1')
  }
  return ({ routes, arm, durationMs, failed }) => {
    // Sample successes and failures alike, once per invocation. A shared
    // function contributes to each source, never twice to one rollout.
    if (Math.random() >= sampleRate || !Number.isFinite(durationMs) || durationMs < 0 ||
        !['base', 'override'].includes(arm)) return
    const timestamp = Date.now() / 1000
    return Promise.all([...new Set(routes)].map(async key => {
      if (typeof key !== 'string' || !/^[a-f0-9]{32}$/.test(key)) return
      await client.captureEvent({
        type: 'transaction', transaction: signalRoute(key),
        start_timestamp: timestamp - durationMs / 1000, timestamp,
        contexts: { trace: {
          trace_id: traceId(16), span_id: traceId(8), op: signalOp(arm),
          status: failed ? 'internal_error' : 'ok',
        } },
      })
    })).then(() => {})
  }
}
