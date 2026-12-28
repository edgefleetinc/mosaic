import { useEffect, useState } from 'react'
import { ArrowRight, Search } from 'lucide-react'
import type { Account, Board, Client, Edit } from '../model.ts'
import { isRollout } from '../model.ts'
import { message, Modal } from './shared'

type Lookup = {
  board: Board, client: Client, initial: string, edit?: Edit, select?: (id: string) => void
}

export function Inspect({ close, ...lookup }: Lookup & { close: () => void }) {
  return <Modal title={lookup.edit ? 'Compare an account' : 'Inspect account'} close={close}>
    <AccountLookup {...lookup} />
  </Modal>
}

export function AccountLookup({ board, client, initial, edit, select }: Lookup) {
  const [subject, setSubject] = useState(initial)
  const [account, setAccount] = useState<Account>()
  const [proposed, setProposed] = useState<Account>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function find(input: string) {
    if (busy) return
    setSubject(input)
    setAccount(undefined)
    setProposed(undefined)
    setError('')
    setBusy(true)
    try {
      const query = { kind: 'account' as const, subject: input, expected: board.version }
      const [live, next] = await Promise.all([client.request(query), edit && client.request({ ...query, edit })])
      setAccount(live)
      setProposed(next)
    }
    catch (e) { setError(message(e)) }
    finally { setBusy(false) }
  }
  const name = (id: string) => board.items.find(r => r.rollout.id === id)?.rollout.name
  useEffect(() => { if (initial) void find(initial) }, [initial])
  const proposedName = edit && ('draft' in edit ? edit.draft.name : edit.action === 'restore'
    ? board.history.filter(isRollout).find(e => e.revision === edit.target)?.rollout.name : name(edit.id))
  return <>
    <p>{edit ? 'Compare current assignments with the proposed change.'
      : 'Look up a verified subject to see its current assignment on the next refresh.'}</p>
    <form className="row lookup" onSubmit={e => { e.preventDefault(); void find(subject) }}>
      <input className="field" aria-label="Account ID" placeholder="Exact JWT subject" value={subject}
        autoComplete="off" spellCheck="false" disabled={busy} maxLength={256}
        onChange={e => { setSubject(e.target.value); setAccount(undefined); setError('') }} />
      <button className="btn primary" disabled={!subject.trim() || busy}><Search />Inspect</button>
    </form>
    {board.coverage.samples && <div className="tools">
      <button className="btn" disabled={busy} onClick={() => find('user_290')}>Maya · user_290</button>
      <button className="btn" disabled={busy} onClick={() => find('user_118')}>Leo · user_118</button>
    </div>}
    {error && <p className="error" role="alert">{error}</p>}
    {busy && <p role="status">Checking assignments…</p>}
    {account && <div className="inspection" aria-live="polite">
      <strong>{account.subject}</strong>
      <small>{board.catalog.release} · {account.grants.length ? 'Current grants' : 'Base only'}</small>
      {client.simulate && <div className="simulation">
        <span className="caption">Simulated startup</span>
        <div className="row"><b>Now</b><span>{client.simulate(account)}</span></div>
        {proposed && <div className="row"><b>Proposed</b><span>{client.simulate(proposed)}</span></div>}
      </div>}
      {board.catalog.tiles.map(tile => {
        const grant = account.grants.find(g => g.id === tile.id)
        const next = proposed?.grants.find(g => g.id === tile.id)
        return <div key={tile.id}>
          <div className="row"><code>{tile.name}()</code><code>{grant ? tile.id + ' / ' + tile.revision : 'Base'}
            {proposed && (' → ' + (next ? tile.id + ' / ' + tile.revision : 'Base'))}</code></div>
          {grant?.sources.map(id => select
            ? <button key={id} className="link" onClick={() => select(id)}>{name(id)} <ArrowRight /></button>
            : <small key={id}>{name(id)}</small>)}
          {proposed && next && <small>After change · {next.sources.map(id =>
            edit?.id === id ? proposedName : name(id)).join(', ')}</small>}
        </div>
      })}
      {account.experiments.map(e => <span key={e.id}>{name(e.id)} · Group {e.arm}</span>)}
      {proposed?.experiments.filter(e => e.id === edit?.id).map(e =>
        <span key={e.id}>After change · {proposedName} · Group {e.arm}</span>)}
      <small>Assignments show the rule decision. They don’t prove that the client ran the code.</small>
    </div>}
  </>
}
