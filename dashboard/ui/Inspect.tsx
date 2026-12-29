import { useEffect, useRef, useState } from 'react'
import { Activity, ArrowRight, ArrowUpRight, Bandage, BookOpen, History, RotateCcw, Search, ShieldCheck, Users } from 'lucide-react'
import type { Board, Client, Occurrence } from '../model.ts'
import { isRollout, restorable } from '../model.ts'
import type { OpenReview } from './shared'
import { accounts, actions, Badge, Copy, Delta, guide, message, Modal, Strategy, version, when } from './shared'
import { PlanDetail } from './Review'

export function ActivityLog({ board, id, focus, select, review, clear }: {
  board: Board, id?: string, focus?: number, select: (id: string) => void, review: OpenReview, clear: () => void
}) {
  const rows = board.history.filter(entry => !id || (isRollout(entry) && entry.rollout.id === id))
  const plans = rows.filter(isRollout)
  const [details, setDetails] = useState(focus)
  const target = useRef<HTMLElement>(null)
  useEffect(() => {
    if (focus) {
      target.current?.focus({ preventScroll: true })
      target.current?.scrollIntoView({ block: 'center' })
    }
  }, [focus])
  const published = new Map(plans.filter(e => e.rollout.status === 'live').map(e => [e.rollout.id, e.rollout]))
  const current = new Map(board.items.map(({ rollout }) => [rollout.id, rollout]))
  return <div className="activity-wrap">
    <div className="row">
      <p>{id ? plans[0]?.rollout.name : 'All activity'} · {rows.length} {rows.length === 1 ? 'revision' : 'revisions'}</p>
      {id && <button className="link" onClick={clear}>Show all</button>}
    </div>
    {rows.length === 0 && <p className="empty box">Saved drafts and published changes will appear here.</p>}
    {rows.map(entry => {
      if (!isRollout(entry)) return <article className="log-entry box" key={entry.revision} tabIndex={-1}
        ref={entry.revision === focus ? target : undefined}>
        <div className="entry-main">
          <div className="entry-title">
            <span className="glyph"><Users /></span>
            <div><strong>Audience updated</strong>
              <small>{version(entry)} · {entry.actor} · {when(entry)}</small>
            </div>
          </div>
          <p>{entry.reason}</p>
          <p>{accounts(entry.total)} eligible · {entry.joined} joined · {entry.left} left</p>
          <div className="entry-impact"><b>{accounts(entry.reach)} with overrides</b><Delta impact={entry.impact} /></div>
        </div>
      </article>
      const row = entry.rollout
      const expanded = details === entry.revision
      const previous = expanded && plans.find(e => e.rollout.id === row.id && e.revision < entry.revision)
      const restore = board.writable && restorable(row, current.get(row.id)!, published.get(row.id))
      return <article className="log-entry box" key={entry.revision} tabIndex={-1}
        ref={entry.revision === focus ? target : undefined}>
        <div className="entry-main">
          <div className="entry-title">
            <Strategy plan={row.plan} />
            <div>
              <button className="name-link" onClick={() => select(row.id)}>{row.name} <ArrowUpRight /></button>
              <small>{version(entry)} · {actions[entry.action]}{entry.target ? ' to v' + entry.target : ''} by {entry.actor} · {when(entry)}</small>
            </div>
          </div>
          <p>{entry.reason}</p>
          <div className="entry-impact"><b>{accounts(entry.reach)} with overrides</b><Delta impact={entry.impact} /></div>
        </div>
        <div className="tools">
          <button className="btn" aria-expanded={expanded} onClick={() => setDetails(expanded ? undefined : entry.revision)}>
            {expanded ? 'Hide details' : 'Details'}
          </button>
          {restore && <button className="btn" onClick={() => review({ id: row.id, action: 'restore', target: entry.revision })}>
            <RotateCcw />Restore {version(entry)}
          </button>}
        </div>
        {expanded && <div className="entry-extra">
          {previous && <div><span className="caption">Before · {version(previous)}</span> <Badge status={previous.rollout.status} />
            <PlanDetail board={board} plan={previous.rollout.plan} /></div>}
          <div><span className="caption">After · {version(entry)}</span> <Badge status={row.status} />
            <PlanDetail board={board} plan={row.plan} /></div>
        </div>}
      </article>
    })}
  </div>
}

export function Signal({ board, client, inspect, select, create }: {
  board: Board, client: Client, inspect: () => void, select: (id: string) => void, create: (occurrence: Occurrence) => void
}) {
  const sample = board.signal === 'sample'
  const [issue, setIssue] = useState(sample ? 'EDITOR-42' : '')
  const [event, setEvent] = useState(sample ? 'demo-event-17' : '')
  const [pending, setPending] = useState(false)
  const [result, setResult] = useState<Occurrence>()
  const [error, setError] = useState('')
  async function lookup() {
    setResult(undefined)
    setError('')
    setPending(true)
    try { setResult(await client.request({ kind: 'signal', issue, event })) }
    catch (e) { setError(message(e)) }
    finally { setPending(false) }
  }
  const tile = board.catalog.tiles.find(t => t.id === result?.tile)
  const rows = board.items.filter(item => item.rollout.plan.allowed.includes(result?.tile ?? '') && item.rollout.status === 'live')
  return <div className="signal-grid">
    <section className="box signal-card">
      <Activity className="pulse" />
      <h2>{board.signal === 'off' ? 'Measure rollout performance' : 'Find an occurrence'}</h2>
      {board.signal === 'off' ? <>
        <p>Connect a Signal project with performance read access and enable execution sampling in your app.
          Compare failure rates and latency for each rollout. Issue read access also enables exact occurrence lookup.</p>
        <a href={guide + '#signal'}>Configure Signal <ArrowUpRight /></a>
      </> : <>
        <p>{sample ? 'Try a synthetic failure in restoreTabs(). This lookup stays in the sandbox.'
          : 'Use both IDs from Signal to check the event against this environment, release and tile revision.'}</p>
        <form onSubmit={e => { e.preventDefault(); void lookup() }}>
          <label className="label">Issue ID
            <input className="field" value={issue} required disabled={pending} autoComplete="off" maxLength={100}
              onChange={e => { setIssue(e.target.value); setResult(undefined) }} />
          </label>
          <label className="label">Event ID
            <input className="field" value={event} required disabled={pending} autoComplete="off" maxLength={64}
              onChange={e => { setEvent(e.target.value); setResult(undefined) }} />
          </label>
          <button className="btn primary" disabled={pending}><Search />{pending ? 'Looking up…' : 'Find occurrence'}</button>
        </form>
        {error && <p className="error" role="alert">{error}</p>}
      </>}
    </section>
    <section className="box signal-card">
      {result && tile ? <>
        <span className="row left"><ShieldCheck /> {sample ? 'Sample' : 'Matched'} occurrence · {result.issue}</span>
        <h2>{tile.name}()</h2>
        <code>{tile.id} / {tile.revision} · {board.catalog.release}</code>
        <p>{[result.phase, result.outcome].filter(Boolean).join(' · ')}</p>
        <h3>Current rollouts with this function</h3>
        {rows.length ? rows.map(({ rollout: r }) => <button className="signal-row" key={r.id} onClick={() => select(r.id)}>
          <Strategy plan={r.plan} /><strong>{r.name}</strong><ArrowRight />
        </button>) : <p>No live rollouts use this function.</p>}
        <p>An event doesn’t identify the affected account. Confirm the subject independently before changing its assignment.</p>
        <div className="tools">
          <button className="btn" onClick={inspect}>Inspect account</button>
          {board.writable && <button className="btn" onClick={() => create(result)}><Bandage />Draft hotfix</button>}
        </div>
      </> : <>
        <History className="pulse" /><h2>Trace a change</h2>
        <ol>
          <li>Find the exact event from the crash report.</li>
          <li>Check which live rollouts use the reported function and revision.</li>
          <li>Confirm the account. Review the impact before you apply a fix or restore an earlier rule.</li>
        </ol>
        <a href="https://signal.edgecode.dev" target="_blank" rel="noreferrer">Open Signal <ArrowUpRight /></a>
      </>}
    </section>
  </div>
}

export function Setup({ board, close }: { board: Board, close: () => void }) {
  const commands = 'git clone https://github.com/edgefleetinc/mosaic.git\ncd mosaic\nnpm ci\nnpm run dashboard'
  const measured = board.signal === 'connected'
  const request = ['POST /selection', 'Authorization: Bearer <access-token>', 'X-Mosaic-Release: ' + board.catalog.release]
  if (measured) request.push('X-Mosaic-Performance: 1')
  return <Modal title="Connect an app" close={close}>
    {board.coverage.samples ? <>
      <p>This sandbox only changes synthetic assignments. Run the dashboard locally with Node.js 24 to try the SQLite registry.</p>
      <p>Set <code>MOSAIC_LOCAL_TOKEN</code> in your environment to a random URL-safe token of 32–256 characters. Enter the same token at local sign-in.</p>
      <pre>{commands}</pre>
      <div><Copy value={commands} label="Copy commands" /></div>
      <p>For your own app, configure a release catalog, eligible subjects, JWT verification and operator tokens on your server.</p>
    </> : <>
      <p>Your registry is bound to <strong>{board.catalog.project}</strong> in <strong>{board.catalog.environment}</strong>.</p>
      <pre>{request.join('\n')}</pre>
      <p>Call this from your authenticated server after checking membership. Refresh the client selection when assignments change.</p>
      {measured && <>
        <p>The optional performance header includes keys for eligible base and override calls. To sample 10% of calls,
          pass your configured Signal SDK to the bundled context hook.</p>
        <pre>{'onExecution: signalPerformance(Sentry, { sampleRate: 0.1 })'}</pre>
      </>}
    </>}
    <a href={guide + '#signal'} target="_blank" rel="noreferrer"><Activity /> Set up Signal measurement <ArrowUpRight /></a>
    <a href={guide} target="_blank" rel="noreferrer"><BookOpen /> Read the integration guide <ArrowUpRight /></a>
  </Modal>
}
