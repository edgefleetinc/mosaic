import { token } from './protocol.js'

const nonempty = value => typeof value === 'string' && value.trim()
// On Node, avoid a thread-pool round trip for each small bucket input. Other
// runtimes use Web Crypto without taking a dependency on a Node polyfill.
const hash = globalThis.process?.getBuiltinModule?.('node:crypto')?.hash

// Assign on the trusted server after authenticating one issuer's subject.
// A fixed key gives repeatable cohorts across services, logins and devices.
export async function rolloutBucket(key, subject) {
  if (!nonempty(key) || !nonempty(subject)) throw new Error('Expected a rollout key and a verified subject')
  const input = JSON.stringify([key, subject])
  const word = hash ? hash('sha256', input, 'buffer').readUInt32BE(0)
    : new DataView(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))).getUint32(0)
  return Math.floor(word * 100 / 2 ** 32)
}

// Capture validated inputs once so editing the draft cannot mutate a live rule.
function matcher(rule) {
  if (rule === null) return () => false
  const { kind, key, subject, percent } = rule ?? {}
  if (kind === 'user' && nonempty(subject)) return id => id === subject
  if (kind === 'experiment' && nonempty(key)) return async id => (await rolloutBucket(key, id)) < 50
  if (kind === 'canary' && nonempty(key) && Number.isInteger(percent) && percent >= 0 && percent <= 100) {
    return async id => (await rolloutBucket(key, id)) < percent
  }
  throw new Error('Invalid Mosaic rollout rule')
}

export async function matchesRollout(subject, rule) {
  if (!nonempty(subject)) throw new Error('Expected a verified subject')
  return matcher(rule)(subject)
}

// Restrict a rule to reviewed tiles. A bad plan fails as a unit so a typo
// cannot turn a multi-tile change into a partial rollout.
export function createRollout({ rule, allowed }, available) {
  const matches = matcher(rule)
  const catalog = new Map()
  for (const { id, revision } of available) {
    if (![id, revision].every(v => typeof v === 'string' && token.test(v)) || catalog.has(id)) {
      throw new Error('Invalid Mosaic catalog')
    }
    catalog.set(id, Object.freeze({ id, revision }))
  }
  if (!Array.isArray(allowed) || new Set(allowed).size !== allowed.length ||
      !Array.from(allowed).every(id => catalog.has(id))) {
    throw new Error('Invalid Mosaic rollout tiles')
  }
  const tiles = Object.freeze(allowed.map(id => catalog.get(id)))
  async function eligible(subject) {
    if (!nonempty(subject)) throw new Error('Expected a verified subject')
    return tiles.length > 0 && matches(subject)
  }
  return Object.freeze({
    tiles,
    async resolve(subject) {
      return await eligible(subject) ? tiles : null
    },
    // Return counts and a mask in first-seen order, never the identifiers.
    async preview(subjects, previous = null) {
      const unique = [...new Set(subjects)]
      const mask = []
      const different = previous && (previous.tiles.length !== tiles.length ||
        previous.tiles.some(old => !tiles.some(tile => tile.id === old.id && tile.revision === old.revision)))
      let added = 0, removed = 0, changed = 0
      // Bound outstanding Web Crypto work for a large offline dry run.
      for (let start = 0; start < unique.length; start += 256) {
        const batch = unique.slice(start, start + 256)
        const next = await Promise.all(batch.map(eligible))
        const before = previous ? await Promise.all(batch.map(id => previous.resolve(id))) : []
        for (let i = 0; i < batch.length; i++) {
          if (next[i] && !before[i]) added++
          else if (!next[i] && before[i]) removed++
          else if (before[i] && different) changed++
        }
        mask.push(...next)
      }
      return { total: unique.length, affected: mask.filter(Boolean).length, mask, added, removed, changed }
    },
  })
}
