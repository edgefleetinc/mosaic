import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { browserClient } from '../../dashboard/browser.ts'
import { parsePlan } from '../../dashboard/engine.ts'
import catalog from '../../examples/rollouts/catalog.json'
import { App } from '../../dashboard/ui/App'
import { StartupFailure } from '../../dashboard/ui/shared'
import { runSample, simulate } from './simulate'
import { canaryLink } from '../dashboardLink'
import { auth, finishSignIn, sessionChannel, type Profile } from '../auth'

// The homepage can prefill an unsaved canary. Only accept a sample percentage
// and public tile IDs. The URL never carries an account, key or write action.
function homepagePlan() {
  const hash = location.hash
  if (!hash) return
  history.replaceState(null, '', location.pathname + location.search)
  const match = canaryLink(hash)
  if (!match) return
  const rule = { kind: 'canary' as const, key: catalog.canaryKey, percent: Number(match[1]) }
  try {
    const plan = parsePlan({ rule, allowed: match[2].split(',') }, catalog.tiles)
    return { name: 'Startup canary from playground', plan }
  } catch { return }
}

const root = createRoot(document.getElementById('root')!)

async function start() {
  const viewer = await auth<Profile | null>('session')
  if (!viewer) return location.reload()
  finishSignIn()
  const { workspace, name, email, expiresAt } = viewer
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(sessionChannel) : null
  // Also wake sign-in tabs after the full-page return from Google.
  channel?.postMessage('signed-in')
  const reconnect = document.querySelector<HTMLDialogElement>('#reconnect')!
  // Older browsers may force-close a dialog on repeated Escape presses.
  let blocked = false
  reconnect.oncancel = e => e.preventDefault()
  reconnect.onclose = () => { if (blocked && !reconnect.open) reconnect.showModal() }
  document.getElementById('retry')!.onclick = recheck
  document.getElementById('leave')!.onclick = logout
  let active = true
  function lock() {
    active = false
    blocked = false
    reconnect.close()
    clearInterval(refresh)
    clearTimeout(expiry)
    window.removeEventListener('focus', recheck)
    window.removeEventListener('pageshow', recheck)
    document.removeEventListener('visibilitychange', recheck)
    // Remove the workspace and its unsaved-change prompt before reloading
    // when this session ends in another tab.
    flushSync(() => root.render(<main className="gate">Checking sign-in…</main>))
  }
  async function logout() {
    lock()
    try {
      const { revoked } = await auth<{ revoked: boolean }>('sign-out')
      channel?.postMessage('signed-out')
      if (revoked) return location.reload()
      root.render(<main className="gate">
        <p role="status">Signed out of Mosaic on this browser. Edgecode couldn’t confirm that the session was revoked.</p>
        <button className="btn" onClick={() => location.reload()}>Return to sign-in</button>
      </main>)
    } catch {
      root.render(<main className="gate">
        <p role="alert">Couldn’t sign out. Check your connection and retry.</p>
        <button className="btn" onClick={logout}>Retry sign-out</button>
      </main>)
    }
  }
  async function check() {
    if (!active) throw new Error('Session ended')
    const current = await auth<Profile | null>('session').catch(() => undefined)
    if (!active) throw new Error('Session ended')
    // A temporary outage must block access without unmounting the draft.
    if (current === undefined) {
      blocked = true
      if (!reconnect.open) reconnect.showModal()
      throw new Error('Session unavailable')
    }
    if (!current || current.workspace !== workspace || current.expiresAt !== expiresAt) {
      lock()
      location.reload()
      throw new Error('Session changed')
    }
    blocked = false
    reconnect.close()
  }
  function recheck() {
    if (active && !document.hidden) void check().catch(() => {})
  }
  const refresh = setInterval(recheck, 60_000)
  const expiry = setTimeout(recheck, Math.max(0, expiresAt - Date.now()))
  window.addEventListener('focus', recheck)
  window.addEventListener('pageshow', recheck)
  document.addEventListener('visibilitychange', recheck)
  channel?.addEventListener('message', () => { if (active) void check().catch(() => {}) })

  const client = await browserClient(runSample, { workspace, profile: { name, email }, check, logout })
  if (!active) return
  const showSignal = location.hash === '#signal'
  const initial = homepagePlan()
  root.render(<App client={{ ...client, simulate }} initial={initial} showSignal={showSignal} />)
}

start().catch(() => root.render(<StartupFailure />))
