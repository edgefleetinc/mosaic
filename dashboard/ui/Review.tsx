import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowRight, Check, TriangleAlert } from 'lucide-react'
import { Problem } from '../model.ts'
import type { AudiencePreview, Board, Client, Edit, Plan, Preview, Rollout, Write } from '../model.ts'
import { accounts, Badge, count, Delta, Details, message, Modal, verbs } from './shared'
import { AccountLookup } from './Account'

function usePreview(client: Client, board: Board, edit: Edit) {
  const [result, setResult] = useState<{ edit: Edit, version: string, data?: Preview, error?: string }>()
  useEffect(() => {
    let current = true
    const expected = board.version
    client.request({ kind: 'preview', edit, expected }).then(data => {
      if (current) setResult({ edit, version: expected, data })
    }, error => {
      if (current) setResult({ edit, version: expected, error: message(error) })
    })
    return () => { current = false }
  }, [client, board.version, edit])
  return result?.edit === edit && result?.version === board.version ? result : undefined
}

export function ControlWarning({ preview }: { preview: Pick<Preview, 'experiments'> }) {
  return preview.experiments.map(({ name, affected, previous }, i) =>
    <p className="warn" key={i}><TriangleAlert />{name} · {accounts(affected)} in group A would receive tested code through another rollout
      {previous !== affected ? ' (previously ' + count(previous) + ')' : ''}. This affects the comparison.</p>)
}

export function PlanDetail({ board, plan }: { board: Board, plan: Plan }) {
  const functions = board.catalog.tiles.filter(t => plan.allowed.includes(t.id)).map(t =>
    <code key={t.id}>{t.name}() · {t.id} / {t.revision}</code>)
  return <div className="plan-detail">
    <span><Details plan={plan} /></span>
    {plan.rule.kind !== 'user' && <code>{plan.rule.key}</code>}
    {functions.length > 6 ? <details>
      <summary>{functions.length} functions</summary>{functions}
    </details> : functions}
  </div>
}

function Compare({ label, row, board }: { label: string, row?: Rollout, board: Board }) {
  return <div className="comparison">
    <span className="caption">{label}</span>
    {row ? <>
      <strong>{row.name}</strong>
      <Badge status={row.status} />
      <PlanDetail board={board} plan={row.plan} />
    </> : <p>New rollout</p>}
  </div>
}

type ReviewProps = {
  board: Board, client: Client, close: () => void, applied: (next: Board) => void, reload: () => void
}

function Approval({ board, client, edit, close, applied, reload, initialReason = '', title, action, failure, children }: ReviewProps & {
  edit?: Write['edit'], initialReason?: string, title: string, action: string, failure?: string, children: ReactNode
}) {
  const [reason, setReason] = useState(initialReason)
  const [operation] = useState(() => crypto.randomUUID())
  const [pending, setPending] = useState<Write>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [stale, setStale] = useState(false)
  // Background refresh can end the operator session during a write.
  const active = useRef(false)
  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  async function submit() {
    if (!edit || busy || !reason.trim() || stale) return
    const write = pending ?? { edit, reason, operation, expected: board.version }
    setError('')
    setBusy(true)
    setPending(write)
    try {
      const next = await client.request({ kind: 'write', write })
      if (active.current) applied(next)
    } catch (e) {
      if (e instanceof Problem && e.status < 500) {
        setStale(e.status === 409)
        setError(e.message)
      } else {
        setError('The service did not confirm this change. Retry the same request or reload to check activity.')
      }
      setBusy(false)
    }
  }
  return <Modal title={title} close={close} busy={busy}>
    <div className="scope">{board.catalog.project} / {board.catalog.environment} / {board.catalog.release}</div>
    {failure ? <p role="alert" className="error">{failure}</p> : children}
    {edit && <>
      <label className="label">Reason for this change (required)
        <input className="field" placeholder="Add context for the activity log" value={reason} maxLength={240} required
          onChange={e => setReason(e.target.value)} disabled={!!pending} />
      </label>
      {board.coverage.samples && <small>Sandbox only. Use synthetic data. No external app will change.</small>}
    </>}
    {error && <p className="error" role="alert">{error}</p>}
    <div className="actions">
      <button className="btn" onClick={close} disabled={busy}>{edit ? 'Cancel' : 'Done'}</button>
      {stale || failure ? <button className="btn" onClick={reload}>Reload workspace</button> :
        edit && <button className="btn primary" onClick={submit} disabled={!reason.trim() || busy}>
          <Check />{busy ? 'Applying…' : pending ? 'Retry change' : action}
        </button>}
    </div>
  </Modal>
}

function ImpactSummary({ board, data, children }: {
  board: Board, data: Preview | AudiencePreview, children?: ReactNode
}) {
  const deltas = board.catalog.tiles.flatMap((tile, i) => board.coverage.perTile[i] === data.coverage.perTile[i] ? [] :
    [<div key={tile.id} className="row"><code>{tile.name}()</code>
      <span>{count(board.coverage.perTile[i])} → {accounts(data.coverage.perTile[i])}</span>
    </div>])
  return <div className="review-impact">
    <strong>Workspace reach</strong><b>{count(board.coverage.reach)} <ArrowRight /> {accounts(data.coverage.reach)}</b>
    <Delta impact={data.impact} />
    {deltas.length > 6 ? <details><summary>Reach changes for {deltas.length} functions</summary>{deltas}</details> : deltas}
    <ControlWarning preview={data} />
    {children}
  </div>
}

export function AudienceDialog(props: ReviewProps) {
  const { board, client } = props
  const [data, setData] = useState<AudiencePreview>()
  const [error, setError] = useState('')
  useEffect(() => {
    let current = true
    client.request({ kind: 'audience', expected: board.version }).then(
      preview => { if (current) setData(preview) },
      e => { if (current) setError(message(e)) },
    )
    return () => { current = false }
  }, [client, board.version])
  const changed = data && (data.joined || data.left)
  return <Approval {...props} title="Review audience" action="Update audience" failure={error}
    edit={changed ? { action: 'audience', digest: data.digest } : undefined}>
    {!data ? <p role="status">Checking the audience file on the server…</p> : !changed ?
      <p>The server file matches all {accounts(data.total)} in the current audience.</p> : <>
        <div className="review-impact">
          <strong>Eligible accounts</strong><b>{count(board.coverage.total)} <ArrowRight /> {count(data.total)}</b>
          <span>{count(data.joined)} joining · {count(data.left)} leaving</span>
        </div>
        <ImpactSummary board={board} data={data} />
        {data.hotfixes.map(({ name, eligible }, i) => <p key={i} className="warn"><TriangleAlert />{name} · {eligible
          ? 'The account is returning. This live hotfix will apply again.'
          : 'The account is leaving. This hotfix will stay live and apply if the account returns.'}</p>)}
        <p>The server file replaces the eligible audience on the next selection refresh. Accounts that stay keep their assignments.</p>
      </>}
  </Approval>
}

export function ReviewDialog({ edit, ...props }: ReviewProps & { edit: Edit, initialReason: string }) {
  const { board, client } = props
  const [compare, setCompare] = useState(false)
  const result = usePreview(client, board, edit)
  const data = result?.data
  const current = board.items.find(r => r.rollout.id === edit.id)
  const text = verbs[edit.action] + (edit.action === 'restore' ? ' to v' + edit.target : '')
  return <Approval {...props} title={'Review · ' + text} failure={result?.error}
    action={edit.action === 'publish' ? 'Publish changes' : text} edit={data && edit}>
    {!data ? <p role="status">Checking current assignments…</p> : <>
      <div className="comparison-row">
        <Compare board={board} label="Current" row={current?.rollout} />
        <ArrowRight />
        <Compare board={board} label="Proposed" row={data.rollout} />
      </div>
      <ImpactSummary board={board} data={data}>
        <small>{edit.action === 'save' ? 'Saving a draft leaves assignments unchanged.' :
          !data.impact.added && !data.impact.changed && !data.impact.removed
            ? 'No account changes code. Other live rollouts can still grant the same functions.'
            : 'Includes other live rollouts. Existing sessions change on their next selection refresh.'}</small>
        {edit.action !== 'save' && edit.action !== 'archive' &&
          <button className="link" aria-expanded={compare} onClick={() => setCompare(!compare)}>
            {compare ? 'Hide account comparison' : 'Compare an account'} <ArrowRight />
          </button>}
      </ImpactSummary>
      {compare && <AccountLookup board={board} client={client} edit={edit}
        initial={data.rollout.plan.rule.kind === 'user' ? data.rollout.plan.rule.subject : ''} />}
    </>}
  </Approval>
}
