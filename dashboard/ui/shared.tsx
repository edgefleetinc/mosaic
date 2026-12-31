import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Bandage, Check, Copy as CopyIcon, FlaskConical, Rocket, X } from 'lucide-react'
import type { Board, Edit, History, Impact, Plan, Status, Tile } from '../model.ts'
import { Problem } from '../model.ts'

export const guide = 'https://github.com/edgefleetinc/mosaic/tree/main/dashboard'
export const labels = { canary: 'Canary', user: 'Hotfix', experiment: 'A/B test' }
export const verbs = { save: 'Save draft', publish: 'Publish', pause: 'Pause', resume: 'Resume', archive: 'Archive', restore: 'Roll back' }
export const actions = { save: 'Draft saved', publish: 'Published', pause: 'Paused', resume: 'Resumed', archive: 'Archived', restore: 'Rolled back' }
export const count = (n: number) => n.toLocaleString('en-US')
export const accounts = (n: number) => count(n) + (n === 1 ? ' account' : ' accounts')
export const version = (entry?: History) => 'v' + (entry?.revision ?? 0)
export const when = (entry: History) => new Date(entry.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
export const message = (error: unknown) => error instanceof Problem ? error.message : 'Couldn’t reach this workspace. Try again.'
export const sameWorkspace = (a: Board, b: Board) => a === b || (
  a.actor === b.actor && a.writable === b.writable && a.signal === b.signal &&
  !!a.coverage.samples === !!b.coverage.samples && a.catalog.project === b.catalog.project &&
  a.catalog.environment === b.catalog.environment && a.catalog.release === b.catalog.release
)
export const matchesTile = (tile: Tile, needle: string) =>
  [tile.name, tile.id, tile.revision, tile.effect].some(value => value.toLowerCase().includes(needle))
export function target(plan: Plan) {
  const { rule } = plan
  return rule.kind === 'user' ? rule.subject : rule.kind === 'canary' ? rule.percent + '%' : '50 / 50'
}

export function Strategy({ plan }: { plan: Plan }) {
  const Icon = { canary: Rocket, user: Bandage, experiment: FlaskConical }[plan.rule.kind]
  return <span className={'glyph ' + plan.rule.kind}><Icon /></span>
}

export function Badge({ status }: { status: Status }) {
  return <span className={'badge ' + status}><i />{status}</span>
}

export function Details({ plan }: { plan: Plan }) {
  return <>{labels[plan.rule.kind]}<span className="sep">·</span>{target(plan)}</>
}

export function Delta({ impact }: { impact: Impact }) {
  return <div className="delta">
    <span><i className="dot added" />{count(impact.added)} added</span>
    <span><i className="dot changed" />{count(impact.changed)} changed</span>
    <span><i className="dot removed" />{count(impact.removed)} back to base</span>
  </div>
}

export function Copy({ value, label = 'Copy' }: { value: string, label?: string }) {
  const [state, set] = useState<'idle' | 'copied' | 'select'>('idle')
  useEffect(() => { set('idle') }, [value])
  return <>
    <button className="btn light" onClick={async () => {
      try { await navigator.clipboard.writeText(value); set('copied') }
      catch { set('select') }
    }}>{state === 'copied' ? <><Check />Copied</> : <><CopyIcon />{label}</>}</button>
    {state === 'select' && <textarea className="field" aria-label="Select to copy" readOnly value={value}
      onFocus={e => e.currentTarget.select()} rows={5} />}
  </>
}

export function Modal({ title, close, children, busy = false }: {
  title: string, close: () => void, children: ReactNode, busy?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return <dialog ref={ref} aria-label={title} onCancel={e => { e.preventDefault(); if (!busy) close() }}>
    <div className="modal-head">
      <h2>{title}</h2>
      <button className="icon" aria-label="Close" onClick={close} disabled={busy}><X /></button>
    </div>
    <div className="modal-body">{children}</div>
  </dialog>
}

export type OpenReview = (edit: Edit) => void

export function StartupFailure() {
  return <main className="gate">
    <h1>Workspace unavailable</h1><p>Check the connection and try reloading Mosaic.</p>
    <button className="btn primary" onClick={() => location.reload()}>Reload dashboard</button>
  </main>
}
