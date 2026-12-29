import { token } from './protocol.js'

export const signalRoute = key => 'mosaic/' + key
export const signalOp = arm => 'mosaic.' + arm

// Signal's occurrence reader exposes an allowlist of tags, capped at 80
// characters. The final delimiter keeps truncated values from matching.
export function signalComponent(id, revision) {
  if (![id, revision].every(v => typeof v === 'string' && token.test(v))) return
  const value = 'mosaic.' + id + '.' + revision + '.'
  if (value.length <= 80) return value
  if (!globalThis.crypto?.subtle) return
  return crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)).then(buffer =>
    'mosaic.sha256.' + Array.from(new Uint8Array(buffer), b => b.toString(16).padStart(2, '0')).join(''))
}
