import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { bindContext, inspectOverride } from '@edgecode/mosaic'
import type { RolloutPlan, RolloutPreview } from '@edgecode/mosaic/rollout'
import { context, control } from './context'
import { occurrence } from './diagnostics'
import { loadExtensions } from './extensions'
import { restoreTabs, workspaceTitle, type Workspace } from './restore'
import catalog from './catalog.json'

export const modes = { hotfix: 'Targeted hotfix', canary: 'Canary', ab: 'A/B test' }
export const stages = [0, 1, 10, 100]
export type Mode = keyof typeof modes
export type Canary = { percent: number, allowed: string[] }
export type Policy = 'off' | 'hotfix' | 'split' | Canary
export type Preview = RolloutPreview & { plan: RolloutPlan }
export type Profile = 'maya' | 'leo'
export interface DemoSessions {
  read(profile: Profile, signal: AbortSignal): Promise<unknown>
  setPolicy(name: Policy, signal: AbortSignal): Promise<void>
  preview(draft: Canary, signal: AbortSignal): Promise<Preview>
  signOut(): void | Promise<void>
}

// Each tab or app usually owns its own context. The side-by-side demo needs
// a second binding to run the control's ordinary import independently.
const restoreControl = bindContext(restoreTabs, control)
const controlExtensions = bindContext(loadExtensions, control)
const files = new Map([
  ['app.ts', 'start()'], ['index.css', 'body { margin: 0 }'], ['api.ts', 'export const version = 1'],
])
const normal = { lastFile: 'app.ts', savedTabs: JSON.stringify([...files.keys()]) }
const damaged = { ...normal, savedTabs: '["app.ts","ind' }

function open(workspace: Workspace, restore: typeof restoreTabs, load: typeof loadExtensions) {
  try {
    const tabs = restore(workspace).map(path => ({ path, contents: files.get(path) }))
    return { tabs, reads: tabs.length, extensions: load(['Git', 'Prettier']) }
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    return { error, reads: 0 }
  }
}

export function useRollout(sessions: DemoSessions, initialMode: Mode = 'hotfix', startWithFix = false) {
  const target = useSyncExternalStore(context.subscribe, context.getSnapshot)
  const other = useSyncExternalStore(control.subscribe, control.getSnapshot)
  const event = useSyncExternalStore(occurrence.subscribe, occurrence.current)
  const [mode, setMode] = useState<Mode>(initialMode)
  const [policy, setPolicy] = useState<Policy>('off')
  const [started, setStarted] = useState(false)
  const [draft, setDraft] = useState('')
  const [logins, setLogins] = useState(1)
  const operation = useRef<AbortController | null>(null)
  const loading = !started || target.status === 'loading' || other.status === 'loading'
  const expired = target.status === 'expired' || other.status === 'expired'
  const offline = expired || target.status === 'fallback' || other.status === 'fallback'

  function apply(next: Policy, nextMode = mode, renew = false) {
    const targetOnly = started && mode === 'hotfix' && nextMode === mode && !offline
    setPolicy(next)
    setMode(nextMode)
    setStarted(true)
    operation.current?.abort()
    const request = operation.current = new AbortController()
    const change = Promise.resolve().then(async () => {
      if (renew) await sessions.signOut()
      if (!request.signal.aborted) await sessions.setPolicy(next, request.signal)
    })
    // The fixture's operator writes the rule once. Each session then
    // refreshes with its own JWT. A targeted change leaves the control live.
    void context.refresh(async current => {
      current.addEventListener('abort', () => request.abort(), { once: true })
      await change
      return sessions.read('maya', current)
    })
    if (!targetOnly) void control.refresh(async current => {
      await change
      return sessions.read('leo', current)
    })
  }

  function startingPolicy(next: Mode): Policy {
    if (next === 'ab') return 'split'
    return next === 'hotfix' && startWithFix ? 'hotfix' : 'off'
  }

  useEffect(() => {
    apply(startingPolicy(initialMode), initialMode)
    return () => {
      operation.current?.abort()
      context.clear()
      control.clear()
    }
  }, [sessions, initialMode, startWithFix])

  const awaitingFix = startWithFix && mode === 'hotfix' && policy === 'hotfix' && !target.selection
  const maya = useMemo(() => started && target.status !== 'loading' && !awaitingFix
    ? open(mode === 'hotfix' ? damaged : normal, restoreTabs, loadExtensions) : null, [target, mode, started, awaitingFix])
  const leo = useMemo(() => started && other.status !== 'loading'
    ? open(normal, restoreControl, controlExtensions) : null, [other, started])

  // Only the host reports the original startup failure. Mosaic reports
  // failures in the selected replacement through its own Signal hook.
  useEffect(() => {
    if (maya?.error && !target.selection) occurrence.capture(maya.error)
  }, [maya, target])

  const views = [target, other].map((snapshot, i) => {
    const name = i ? 'Leo' : 'Maya'
    const result = i ? leo : maya
    const tile = inspectOverride(i ? restoreControl : restoreTabs)
    const extensions = inspectOverride(i ? controlExtensions : loadExtensions)
    const ids = [tile?.id, extensions?.id].filter(Boolean)
    const label = snapshot.status === 'loading' ? 'Checking…'
      : snapshot.status === 'fallback' || snapshot.status === 'expired' ? 'Base logic'
      : mode === 'ab' ? tile ? 'B · last file' : 'A · all tabs'
      : mode === 'canary' && ids.length ? 'Canary · ' + ids.join(' + ')
      : tile ? 'Hotfix · ' + tile.id + ' / ' + tile.revision : 'Base logic'
    return { name, title: workspaceTitle(name), result, active: !!tile, label }
  })
  const live = useMemo(() => typeof policy === 'object' ? policy
    : { percent: 0, allowed: [catalog.tiles[0].id] }, [policy])
  const canary = useCanary(sessions, live, mode === 'canary' && !loading && !offline)
  const description = mode === 'hotfix'
    ? 'Open just the last file for Maya while Leo keeps all his tabs.'
    : mode === 'canary'
    ? 'Pick your startup changes. Try 1% to reach Maya, then 10% to include Leo. Preview before applying.'
    : 'A opens every tab. B opens the last file. Compare file reads on identical workspaces, then sign in again.'
  return {
    views, mode, policy, description, event, loading, offline, draft, setDraft, logins, canary,
    note: expired ? 'Selection expired. Refresh the sessions to check the latest rule.'
      : offline ? 'Session unavailable. Running base logic for that session.'
      : mode === 'hotfix' ? 'The fix opens the last file and leaves the saved list intact. Leo’s draft stays in place.'
      : mode === 'canary' ? 'The two sessions above show the applied rule. Roll back to restore both defaults.'
      : 'Two test accounts show assignment stability. This sample can’t establish a winner.',
    choose(next: Mode, restart = false) {
      if (next === mode && !restart) return
      setLogins(1)
      apply(startingPolicy(next), next)
    },
    apply,
    rollBack() { apply({ percent: 0, allowed: live.allowed }) },
    signInAgain() { setLogins(count => count + 1); apply('split', 'ab', true) },
  }
}

function useCanary(sessions: DemoSessions, live: Canary, enabled: boolean) {
  const [edit, setEdit] = useState<{ live: Canary, draft: Canary }>()
  const [result, setResult] = useState<{ draft: Canary, data: Preview | null }>()
  const draft = enabled && edit?.live === live ? edit.draft : live
  const changed = draft.percent !== live.percent || draft.allowed.length !== live.allowed.length ||
    draft.allowed.some(id => !live.allowed.includes(id))
  const preview = enabled && result?.draft === draft ? result.data : undefined
  useEffect(() => {
    if (!enabled) {
      setEdit(undefined)
      setResult(undefined)
      return
    }
    const request = new AbortController()
    const timer = setTimeout(() => {
      request.abort()
      setResult({ draft, data: null })
    }, 5000)
    void sessions.preview(draft, request.signal).then(data => {
      if (!request.signal.aborted) setResult({ draft, data })
    }, () => {
      if (!request.signal.aborted) setResult({ draft, data: null })
    }).finally(() => clearTimeout(timer))
    return () => { clearTimeout(timer); request.abort() }
  }, [sessions, draft, enabled])

  const liveTiles = catalog.tiles.filter(tile => live.allowed.includes(tile.id))
  const active = live.percent > 0 && liveTiles.length > 0
  return {
    preview, draft, changed, active,
    summary: !enabled ? 'Checking sessions…' : active
      ? live.percent + '% live · ' + liveTiles.map(tile => tile.name + '()').join(' + ')
      : 'Live · base for everyone',
    delta: preview && (preview.added + ' added · ' + preview.changed + ' changed · ' + preview.removed + ' back to base'),
    setPercent(percent: number) { setEdit({ live, draft: { ...draft, percent } }) },
    toggle(id: string) {
      const allowed = draft.allowed.includes(id)
        ? draft.allowed.filter(tile => tile !== id) : [...draft.allowed, id]
      setEdit({ live, draft: { ...draft, allowed } })
    },
    reset() { setEdit({ live, draft: { ...live } }) },
  }
}
