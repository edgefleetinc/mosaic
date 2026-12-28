import { generateKeyPair, SignJWT } from 'jose'
import { createRollout } from '@edgecode/mosaic/rollout'
import { resolveSelection } from './selection.mjs'
import { planFor } from './policies.mjs'
import catalog from './catalog.json' with { type: 'json' }
import sample from './subjects.json' with { type: 'json' }

// Disposable synthetic identities. These fall into canary buckets 0 and 7
// and opposite experiment arms. No real accounts or credentials are used.
const subjects = new Map([['maya', sample[0]], ['leo', sample[1]]])
const issuer = 'https://issuer.example.test'
const audience = 'editor-demo'

export async function createDemo() {
  const { privateKey, publicKey } = await generateKeyPair('ES256')
  let plan = null
  return {
    setPolicy(input) {
      const next = planFor(input)
      createRollout(next, catalog.tiles)
      plan = next
    },
    async preview(input) {
      if (!input || typeof input !== 'object') throw new Error('Expected a canary draft')
      const draft = planFor(input)
      const previous = plan && createRollout(plan, catalog.tiles)
      const preview = await createRollout(draft, catalog.tiles).preview(sample, previous)
      return { ...preview, plan: draft }
    },
    login(profile) {
      const subject = subjects.get(profile)
      if (!subject) throw new Error('Unknown demo profile')
      return new SignJWT({})
        .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt' })
        .setIssuer(issuer).setAudience(audience).setSubject(subject)
        .setJti(crypto.randomUUID()).setIssuedAt().setExpirationTime('15m').sign(privateKey)
    },
    resolve(token) {
      return resolveSelection(token, {
        key: publicKey, issuer, audience, getPlan: () => plan,
      })
    },
  }
}

// Desktop main process or an isolated browser playground.
export async function createDemoSessions() {
  const demo = await createDemo()
  const tokens = new Map()
  return {
    async read(profile) {
      if (!tokens.has(profile)) tokens.set(profile, await demo.login(profile))
      try {
        return await demo.resolve(tokens.get(profile))
      } catch (error) {
        tokens.delete(profile)
        throw error
      }
    },
    async setPolicy(name) { demo.setPolicy(name) },
    preview: demo.preview,
    signOut() { tokens.clear() },
  }
}
