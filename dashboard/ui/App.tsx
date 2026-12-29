import { useEffect, useRef, useState } from 'react'
import {
  Activity, ArrowUpRight, Box, Check, CircleAlert, Clock3, CodeXml, Database, LayoutGrid,
  Monitor, Plus, RefreshCw, UserRoundSearch, Users, X,
} from 'lucide-react'
import { Problem } from '../model.ts'
import type { Board, Client, Draft, Edit, Occurrence, Status } from '../model.ts'
import { blank, Editor, RolloutList } from './Editor'
import { ActivityLog, Setup, Signal } from './Inspect'
import { Inspect } from './Account'
import { Functions, Overview } from './Overview'
import { Performance } from './Performance'
import { AudienceDialog, ReviewDialog } from './Review'
import { Session } from './Session'
import { actions, message, version } from './shared'
import logo from '../../assets/mosaic.svg'
import '@fontsource-variable/hanken-grotesk'
import './dashboard.css'
import './performance.css'

type Page = keyof typeof pages
type Overlay = { kind: 'account', subject: string, edit?: Edit } | { kind: 'review', edit: Edit } | { kind: 'setup' | 'audience' }
type Editing = { id: string, draft: Draft, reason?: string }
const pages = { Rollouts: LayoutGrid, Functions: CodeXml, Activity: Clock3, Signal: Activity }

export function App({ client, initial, showSignal = false }: { client: Client, initial?: Draft, showSignal?: boolean }) {
  const [board, setBoard] = useState<Board>()
  const [login, setLogin] = useState(!!client.login)
  const [error, setError] = useState('')
  const [waiting, setWaiting] = useState(false)
  const [stale, setStale] = useState(false)
  const [page, setPage] = useState<Page>(showSignal ? 'Signal' : 'Rollouts')
  const [selected, setSelected] = useState<string>()
  const [status, setStatus] = useState<Status | 'all'>('all')
  const [filter, setFilter] = useState('')
  const [scope, setScope] = useState<string>()
  const [revision, setRevision] = useState<number>()
  const [editing, setEditing] = useState<Editing>()
  const [modal, setModal] = useState<Overlay>()
  const [notice, setNotice] = useState('')
  const detail = useRef<HTMLDivElement>(null)
  const mounted = useRef(false)
  const session = useRef(0)
  const currentId = selected ?? board?.items.find(r => r.rollout.status === 'live' && r.rollout.plan.rule.kind === 'canary')?.rollout.id
    ?? board?.items.find(r => r.rollout.status !== 'archived')?.rollout.id
  const id = editing?.id ?? currentId
  const item = board?.items.find(r => r.rollout.id === id)
  const dirty = editing && (!item || item.rollout.name !== editing.draft.name ||
    JSON.stringify(item.rollout.plan) !== JSON.stringify(editing.draft.plan))
  const confirmExit = () => !dirty || window.confirm('Discard the changes you haven’t applied?')

  async function reload(reset = false) {
    if (waiting) return
    const current = session.current
    setWaiting(true)
    setError('')
    try {
      if (reset && board && client.resetSample) {
        await client.resetSample(board.version)
        setSelected(undefined)
        setStatus('all')
        setFilter('')
        setNotice('Sample workspace restored')
      }
      const next = await client.request({ kind: 'read' })
      if (current !== session.current) return
      setBoard(next)
      if (!next.items.some(r => r.rollout.id === selected)) setSelected(undefined)
      setLogin(false)
      setModal(undefined)
      setStale(false)
      setEditing(undefined)
      if (!mounted.current && initial) {
        setEditing({ id: crypto.randomUUID(), draft: initial })
        showDetails()
      }
      mounted.current = true
    } catch (e) {
      if (current !== session.current) return
      if (e instanceof Problem && e.status === 401 && client.login) {
        signOut()
        if (login) setError(e.message)
      } else setError(message(e))
    } finally { if (current === session.current) setWaiting(false) }
  }

  function signOut() {
    session.current++
    client.logout()
    setWaiting(false)
    setBoard(undefined)
    setLogin(!!client.login)
    setSelected(undefined)
    setModal(undefined)
    setScope(undefined)
    setRevision(undefined)
    setFilter('')
    setStatus('all')
    setPage('Rollouts')
    setEditing(undefined)
    setNotice('')
    setError('')
    setStale(false)
  }

  useEffect(() => {
    if (!client.login) void reload()
    return client.subscribe?.(() => setStale(true))
  }, [client])
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 4500)
    return () => clearTimeout(timer)
  }, [notice])

  function navigate(next: Page, historyFor?: string, focus?: number) {
    if (!confirmExit()) return
    setPage(next)
    setScope(historyFor)
    setRevision(focus)
    setEditing(undefined)
    setModal(undefined)
    window.scrollTo({ top: 0 })
  }
  function showDetails() {
    requestAnimationFrame(() => {
      const node = detail.current
      if (!node) return
      if (node.getBoundingClientRect().top > innerHeight * 0.56 || matchMedia('(max-width: 850px)').matches) {
        node.scrollIntoView({ block: 'start' })
      }
      node.querySelector<HTMLInputElement>('[aria-label="Rollout name"]')?.focus({ preventScroll: true })
    })
  }
  function choose(next: string) {
    if (!confirmExit()) return
    if (page !== 'Rollouts') {
      setStatus(board?.items.find(item => item.rollout.id === next)?.rollout.status === 'archived' ? 'archived' : 'all')
      setFilter('')
    }
    setEditing(undefined)
    setSelected(next)
    setModal(undefined)
    setPage('Rollouts')
    showDetails()
  }
  function create(event?: Occurrence, tile?: string) {
    if (!board || !confirmExit()) return
    const draft = blank(event ? 'user' : 'canary', tile ?? board.catalog.tiles[0].id)
    if (event) {
      draft.name = ('Hotfix for ' + event.issue).slice(0, 80)
      // A failed tile is evidence, never a recommendation to grant it.
      draft.plan.allowed = []
    }
    setEditing({ id: crypto.randomUUID(), draft,
      reason: event ? 'Signal ' + event.issue + ' · event ' + event.event : undefined })
    setPage('Rollouts')
    setModal(undefined)
    showDetails()
  }
  const reloadSafely = () => { if (confirmExit()) void reload() }
  const setup = () => setModal({ kind: 'setup' })
  const reset = client.resetSample ? () => {
    if (window.confirm('Reset this browser’s sandbox? All your sample changes and drafts will be discarded.')) void reload(true)
  } : undefined
  const inspect = (subject = '', edit?: Edit) => setModal({ kind: 'account', subject, edit })
  const close = () => setModal(undefined)
  const review = (edit: Edit) => setModal({ kind: 'review', edit })
  const applied = (next: Board) => {
    if (modal?.kind === 'review') {
      const edit = modal.edit
      const updated = next.items.find(r => r.rollout.id === edit.id)!.rollout
      setNotice(actions[edit.action] + ' · ' + updated.name)
      setSelected(edit.id)
      setStatus(updated.status === 'archived' ? 'archived' : 'all')
      setFilter('')
    } else if (modal?.kind === 'audience') setNotice('Audience updated')
    else return
    setBoard(next)
    setEditing(undefined)
    setStale(false)
    setError('')
    close()
  }
  if (!board) return <main className="gate">
    <div className="wordmark"><img src={logo} width="31" alt="" />Mosaic</div>
    {login ? <form onSubmit={e => {
      e.preventDefault()
      const input = e.currentTarget.elements.namedItem('credential') as HTMLInputElement
      client.login?.(input.value)
      input.value = ''
      void reload()
    }}>
      <h1>Open dashboard</h1>
      <label className="label">Operator or viewer token
        <input className="field" name="credential" type="password" required autoComplete="off" />
      </label>
      <small>Your token stays in memory until you sign out or reload.</small>
      <button className="btn primary" disabled={waiting}>Sign in</button>
    </form> : waiting || !error ? <p>Loading rollouts…</p> : <button className="btn" onClick={() => reload()}>Retry</button>}
    {error && <p role="alert" className="error">{error}</p>}
  </main>

  const { catalog, coverage } = board
  return <>
    <header className="bar">
      <div className="shell">
        <div className="brand-block">
          <a className="wordmark" href={client.mode === 'server' ? '/dashboard/' : '/'}>
            <img src={logo} width="30" alt="" />Mosaic
          </a>
          <div className={coverage.samples ? 'project sample-project' : 'project'}><span>/</span><strong title={catalog.project}>{catalog.project}</strong>
            <span className="environment" title={catalog.environment}>{catalog.environment}</span>
          </div>
        </div>
        <nav aria-label="Workspace" inert={waiting}>
          {(Object.keys(pages) as Page[]).map(name => {
            const Icon = pages[name]
            return <button key={name} aria-current={page === name ? 'page' : undefined} onClick={() => navigate(name)}>
              <Icon />{name}
            </button>
          })}
        </nav>
        <div className="tools">
          <button className="link setup" disabled={waiting} onClick={setup}>
            {coverage.samples ? 'Connect an app' : 'Integration'} <ArrowUpRight />
          </button>
          <Session board={board} client={client} waiting={waiting} setup={setup} reset={reset}
            signOut={() => { if (confirmExit()) signOut() }} />
        </div>
      </div>
    </header>
    <main className="shell" inert={waiting} aria-busy={waiting}>
      <div className="heading">
        <div>
          <h1>{page}</h1>
          <div className="context">
            <span><Box />{catalog.release}</span>
            <span>{version(board.history[0])}</span>
            <span>{client.mode === 'server' ? <Database /> : <Monitor />}
              {client.mode === 'server' ? coverage.samples ? 'Saved in local SQLite' : board.writable ? 'Shared workspace' : 'View only' :
                client.mode === 'demo' ? 'Saved in this browser' : 'Temporary session'}</span>
            {board.canUpdateAudience && <button className="link" onClick={() => {
              if (!confirmExit()) return
              setEditing(undefined)
              setModal({ kind: 'audience' })
            }}><Users />Review audience</button>}
          </div>
        </div>
        <div className="tools">
          <button className="icon bordered" title="Refresh workspace" aria-label="Refresh workspace" disabled={waiting} onClick={reloadSafely}>
            <RefreshCw className={waiting ? 'spin' : ''} /></button>
          <button className="btn" onClick={() => inspect()}><UserRoundSearch />Inspect account</button>
          {board.writable && <button className="btn primary" onClick={() => create()}><Plus />New rollout</button>}
        </div>
      </div>
      {(error || stale) && <div role="alert" className="warn row">
        <CircleAlert />{error || 'Another tab changed this workspace. Reload before applying changes.'}
        <button className="btn" onClick={reloadSafely} disabled={waiting}>Reload</button>
      </div>}
      {page === 'Rollouts' ? <>
        <Overview board={board} inspect={inspect} history={v => navigate('Activity', undefined, v)} />
        <div className="workspace">
          <RolloutList board={board} selected={id} select={choose} search={filter} setSearch={setFilter}
            filter={status} setFilter={setStatus} />
          <div className="detail" ref={detail}>
            {id && (editing || item) ?
              <Editor key={id + board.version} board={board} client={client} id={id} row={item}
                editing={editing?.draft} setDraft={draft => setEditing({ id, draft, reason: editing?.reason })}
                discard={() => setEditing(undefined)} review={review} history={() => navigate('Activity', id)}
                performance={() => navigate('Signal')} inspect={inspect} /> :
              <div className="box empty"><LayoutGrid /><h2>No rollouts selected</h2>
                <p>{!board.items.length ? 'Every eligible account is on base.' : 'Select a rollout to see its assignments.'}</p>
                {board.writable && <button className="btn primary" onClick={() => create()}>Create rollout</button>}
              </div>}
          </div>
        </div>
        <footer>
          <span>{coverage.samples ? '100 synthetic accounts. Changes stay in the sandbox.' :
            'Each square represents about 1% of the eligible audience.'}
            {reset && <> <button className="link" disabled={waiting} onClick={reset}>Reset sandbox</button></>}
          </span>
          <span>Reach counts assigned accounts, independent of actual usage.</span>
        </footer>
      </> : page === 'Functions'
        ? <Functions board={board} select={choose} create={tile => create(undefined, tile)} />
        : page === 'Activity'
          ? <ActivityLog board={board} id={scope} focus={revision} select={choose} review={review} clear={() => setScope(undefined)} />
          : <>
            {board.signal !== 'off' && <Performance key={board.version} board={board} client={client} initial={currentId} select={choose} />}
            <Signal board={board} client={client} inspect={inspect} select={choose} create={create} />
          </>}
    </main>
    {modal?.kind === 'account' && <Inspect board={board} client={client} initial={modal.subject} edit={modal.edit} select={choose} close={close} />}
    {modal?.kind === 'setup' && <Setup board={board} close={close} />}
    {modal?.kind === 'audience' && <AudienceDialog board={board} client={client} close={close}
      applied={applied} reload={reloadSafely} />}
    {modal?.kind === 'review' && <ReviewDialog board={board} client={client} close={close} edit={modal.edit}
      applied={applied} reload={reloadSafely} initialReason={editing?.reason ?? ''} />}
    {notice && <div role="status" className="toast"><Check />{notice}
      <button className="icon" aria-label="Dismiss" onClick={() => setNotice('')}><X /></button>
    </div>}
  </>
}
