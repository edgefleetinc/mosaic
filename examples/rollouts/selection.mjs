import { jwtVerify } from 'jose'
import { createRollout } from '@edgecode/mosaic/rollout'
import catalog from './catalog.json' with { type: 'json' }

// In production, run this on the server with trusted issuer settings.
export async function verifyAccessToken(token, { key, issuer, audience }) {
  if (![issuer, audience].every(value => typeof value === 'string' && value.trim())) {
    throw new Error('Missing JWT configuration')
  }
  const { payload } = await jwtVerify(token, key, {
    algorithms: ['ES256'], issuer, audience, typ: 'at+jwt',
    requiredClaims: ['exp', 'sub'],
  })
  const userId = payload.sub
  if (typeof userId !== 'string' || !userId.trim()) throw new Error('Invalid subject')
  return { userId, expiresAt: Math.min(payload.exp * 1000, Date.now() + 5 * 60_000) }
}

export async function resolveSelection(token, { key, issuer, audience, getPlan }) {
  const { userId, expiresAt } = await verifyAccessToken(token, { key, issuer, audience })
  const plan = await getPlan(userId)
  if (!plan) return null
  const tiles = await createRollout(plan, catalog.tiles).resolve(userId)
  if (!tiles) return null
  return {
    release: catalog.release,
    user: 's1',
    tiles,
    expiresAt,
  }
}
