import { token } from './protocol.js'
import { report } from './report.js'

const base = Object.freeze({})
const valid = value => typeof value === 'string' && token.test(value)

// An invalid diagnostic hint can only disable measurement. It must never
// authorize code or invalidate an otherwise usable grant.
function readMeasurements(input) {
  if (!Array.isArray(input) || !input.length || input.length > 64) return
  const seen = new Set()
  const ids = new Set()
  const measurements = []
  for (const item of input) {
    const { id, revision, routes } = item ?? {}
    if (!valid(id) || !valid(revision) || ids.has(id) ||
        !Array.isArray(routes) || !routes.length || routes.length > 64) return
    ids.add(id)
    for (const key of routes) {
      if (typeof key !== 'string' || !/^[a-f0-9]{32}$/.test(key) || seen.has(key)) return
      seen.add(key)
    }
    measurements.push(Object.freeze({ id, revision, routes: Object.freeze([...routes]) }))
  }
  return Object.freeze(measurements)
}

// Only copy the public fields a renderer needs. Reject incompatible responses
// as a unit. Never use response data as an import path or executable code.
export function readSelection(value, release) {
  if (value === null) return null
  const { release: actual, expiresAt, user, org, tiles } = value
  const measurements = readMeasurements(value.measurements)
  if (actual !== release || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() ||
      (user !== undefined && !valid(user)) || (org !== undefined && !valid(org)) ||
      !Array.isArray(tiles) || (tiles.length ? !user && !org : !measurements || user || org)) {
    throw new Error('Invalid Mosaic selection')
  }
  const ids = new Set()
  const grants = Array.from(tiles, ({ id, revision }) => {
    if (!valid(id) || !valid(revision) || ids.has(id)) throw new Error('Invalid Mosaic tile')
    ids.add(id)
    return Object.freeze({ id, revision })
  })
  return Object.freeze({ release, expiresAt, user, org, tiles: Object.freeze(grants), ...(measurements && { measurements }) })
}

// One instance per client runtime (never a shared server process).
export function createBundledContext({ release, available, onFailure, onExecution, timeout = 10000 }) {
  if (typeof release !== 'string' || !release || !Number.isInteger(timeout) || timeout <= 0 || timeout > 2147483647) {
    throw new Error('Specify a Mosaic release and positive timeout in milliseconds')
  }
  const listeners = new Set()
  let snapshot = Object.freeze({ status: 'base', selection: null })
  let pending, expiry

  function publish(status, selection = null) {
    snapshot = Object.freeze({ status, selection })
    for (const notify of listeners) notify()
  }

  function reset(status, request) {
    clearTimeout(expiry)
    const previous = pending
    pending = request
    publish(status)
    previous?.abort()
  }

  function expire() {
    const remaining = snapshot.selection.expiresAt - Date.now()
    if (remaining <= 0) reset('expired')
    else expiry = setTimeout(expire, Math.min(remaining, 2147483647))
  }

  return {
    onFailure,
    onExecution,
    // A suspended app may resume before its expiry timer gets a turn.
    current() {
      const value = snapshot.selection
      return value && value.expiresAt > Date.now() ? value : base
    },
    getSnapshot: () => snapshot,
    subscribe(notify) {
      listeners.add(notify)
      return () => listeners.delete(notify)
    },
    clear() { reset('base') },
    async refresh(load) {
      const request = new AbortController()
      reset('loading', request)
      if (pending !== request) return
      const timer = setTimeout(() => request.abort(), timeout)
      let selection
      try {
        const stopped = new Promise((_, reject) => {
          request.signal.addEventListener('abort', () => reject(new Error('Stopped')), { once: true })
        })
        const value = await Promise.race([stopped, load(request.signal)])
        if (pending !== request) return
        selection = readSelection(value, release)
        if (selection && available && !selection.tiles.every(tile =>
          available.some(t => t.id === tile.id && t.revision === tile.revision))) {
          throw new Error('Mosaic tile missing in this build')
        }
      } catch {
        if (pending !== request) return
        pending = undefined
        publish('fallback')
        report(onFailure, { 'mosaic.phase': 'resolve', 'mosaic.outcome': 'fallback' })
        return
      } finally {
        clearTimeout(timer)
      }
      pending = undefined
      publish(selection?.tiles.length ? 'ready' : 'base', selection)
      if (selection && snapshot.selection === selection) expire()
    },
  }
}
