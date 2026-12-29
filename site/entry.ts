import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers'
import { issueGoogleLogin, sessionSeconds } from './worker'
export { default } from './worker'

// Only the Edgecode site's named service binding can submit a verified identity.
// There is no corresponding public HTTP route.
export class MosaicLogin extends WorkerEntrypoint<Env> {
  fetch(request: Request) {
    return issueGoogleLogin(request, this.env)
  }
}

type Grant = { challenge: string, sealed: string, expiresAt: number }

// One object per random code digest. The short-lived encrypted handoff is
// replaced by an expiry alone so signing out can invalidate the session.
export class GoogleLogin extends DurableObject<Env> {
  async grant(challenge: string, sealed: string) {
    const expiresAt = Date.now() + 60_000
    this.ctx.storage.kv.put('grant', { challenge, sealed, expiresAt })
    await this.ctx.storage.setAlarm(expiresAt)
  }

  async redeem(challenge: string) {
    const { kv } = this.ctx.storage
    const grant = kv.get<Grant>('grant')
    if (!grant || grant.expiresAt <= Date.now() || grant.challenge !== challenge) return null
    // Synchronous SQLite-backed operations make the single-use transition atomic.
    kv.delete('grant')
    const expiresAt = Date.now() + sessionSeconds * 1000
    kv.put('active', expiresAt)
    await this.ctx.storage.setAlarm(expiresAt)
    return grant.sealed
  }

  active() {
    return (this.ctx.storage.kv.get<number>('active') ?? 0) > Date.now()
  }

  async revoke() {
    await this.ctx.storage.deleteAll()
  }

  async alarm() {
    await this.ctx.storage.deleteAll()
  }
}
