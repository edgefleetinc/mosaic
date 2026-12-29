import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, ChevronDown, LogOut, RotateCcw } from 'lucide-react'
import type { Board, Client } from '../model.ts'

export function Session({ board, client, waiting, setup, reset, signOut }: {
  board: Board, client: Client, waiting: boolean, setup: () => void, reset?: () => void, signOut: () => void
}) {
  const [open, setOpen] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const { mode, profile } = client
  const name = profile?.name ?? board.actor
  const role = profile ? 'Sandbox' : board.writable ? 'Operator' : 'Viewer'

  useEffect(() => {
    if (!open) return
    function outside(event: Event) {
      if (!container.current?.contains(event.target as Node)) setOpen(false)
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false)
        trigger.current?.focus()
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  function run(action: () => void) {
    setOpen(false)
    trigger.current?.focus()
    action()
  }

  return <div className="session" ref={container}>
    <button className="session-trigger" ref={trigger} aria-expanded={open} aria-controls="session-details"
      onClick={() => setOpen(!open)}>
      <span className="session-avatar" aria-hidden="true">{Array.from(name.trim())[0]}</span>
      <span><strong>{name}</strong><small>{role}</small></span>
      <ChevronDown />
    </button>
    <section className="session-panel" id="session-details" aria-label="Dashboard session" hidden={!open}>
      <strong>Signed in as {name}</strong>
      {profile && profile.email !== name && <small>{profile.email}</small>}
      {board.coverage.samples ? <>
        <p>Only sample accounts are affected. {mode === 'demo' ? 'Changes stay in this browser.'
          : mode === 'memory' ? 'Browser storage is unavailable. Reloading clears your changes.'
          : 'Changes stay in the local SQLite database.'}</p>
      </> : <>
        <p>{role} · {board.catalog.project} / {board.catalog.environment}</p>
        <p>{board.writable ? 'You can publish and roll back changes.' : 'You have view-only access.'}</p>
      </>}
      {mode === 'server' && <p>Reloading signs you out.</p>}
      <div className="session-actions">
        <button disabled={waiting} onClick={() => run(setup)}><ArrowUpRight />{board.coverage.samples ? 'Connect an app' : 'Integration'}</button>
        {reset && <button disabled={waiting} onClick={() => run(reset)}><RotateCcw />Reset sandbox</button>}
        <button onClick={() => run(signOut)}><LogOut />Sign out</button>
      </div>
    </section>
  </div>
}
