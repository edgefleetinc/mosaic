import { useEffect, useState } from 'react'
import {
  Archive, ArrowRight, Bandage, Braces, Check, ChevronRight, Download, FlaskConical,
  History, Pause, Pencil, Play, Rocket, RotateCcw, Save, Search, SlidersHorizontal, Upload,
} from 'lucide-react'
import type { Board, Client, Draft, Edit, Plan, Status, Tile } from '../model.ts'
import { isRollout, restorable } from '../model.ts'
import { parsePlan } from '../engine.ts'
import { accounts, Badge, Copy, count, Delta, Details, labels, matchesTile, message, Modal, Strategy, version } from './shared'
import type { OpenReview } from './shared'
import { ReachPreview } from './Overview'
import { SignalSummary } from './Performance'
import { ControlWarning } from './Review'
import type { Projection } from './useProjection'

export const blank = (type: Plan['rule']['kind'], tile: string): Draft => ({
  name: '', plan: {
    rule: type === 'user' ? { kind: 'user', subject: '' } : type === 'canary'
      ? { kind: 'canary', key: 'canary-' + crypto.randomUUID().slice(0, 12), percent: 10 }
      : { kind: 'experiment', key: 'experiment-' + crypto.randomUUID().slice(0, 12) },
    allowed: [tile],
  },
})

export function RolloutList({ board, selected, draft, select, filter, setFilter, search, setSearch }: {
  board: Board, selected?: string, draft?: Draft, select: (id: string) => void,
  filter: Status | 'all', setFilter: (value: Status | 'all') => void, search: string, setSearch: (value: string) => void
}) {
  const needle = search.trim().toLowerCase()
  const rule = draft?.plan.rule
  const items = board.items.filter(({ rollout: row }) => {
    if (filter === 'all' ? row.status === 'archived' : row.status !== filter) return false
    const functions = board.catalog.tiles.filter(t => row.plan.allowed.includes(t.id))
    const { rule } = row.plan
    return [row.name, labels[rule.kind], rule.kind === 'user' ? rule.subject : rule.key,
      ...functions.flatMap(t => [t.name, t.id])].some(v => v.toLowerCase().includes(needle))
  })
  return <aside className="list box" aria-label="Rollout list">
    <div className="filters">
      <label className="search">
        <Search /><input type="search" aria-label="Search rollouts" value={search}
          placeholder="Search rollouts" onChange={e => setSearch(e.target.value)} />
      </label>
      <label className="status-filter"><SlidersHorizontal />
        <select aria-label="Filter by status" value={filter} onChange={e => setFilter(e.target.value as Status | 'all')}>
          <option value="all">All</option><option value="live">Live</option><option value="paused">Paused</option>
          <option value="draft">Draft</option><option value="archived">Archived</option>
        </select>
      </label>
    </div>
    <div className="choices">
      {items.map(({ rollout: row }) => <button key={row.id} aria-pressed={row.id === selected}
        className="choice" onClick={() => select(row.id)}>
        <Strategy plan={row.plan} />
        <span className="choice-title">
          <strong>{row.name}</strong><small><Details plan={row.plan} />
            {row.id === selected && row.plan.rule.kind === 'canary' && rule?.kind === 'canary' &&
              rule.percent !== row.plan.rule.percent && <b className="draft-target"> → {rule.percent}%</b>}
          </small>
        </span>
        <Badge status={row.status} />
      </button>)}
      {!items.length && <p className="nothing">No matching rollouts.</p>}
    </div>
  </aside>
}

function PlanFile({ plan, close, load, board }: {
  plan: Plan, close: () => void, load?: (draft: Plan) => void, board: Board
}) {
  // Keep displayed, copied and downloaded JSON on one snapshot even
  // if a background update changes this rollout while Export is open.
  const [source, change] = useState(() => load ? '' : JSON.stringify(plan, null, 2) + '\n')
  const [error, fail] = useState('')
  function download() {
    const a = document.createElement('a')
    a.download = 'plan.json'
    a.href = URL.createObjectURL(new Blob([source], { type: 'application/json' }))
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  function parse() {
    try { load?.(parsePlan(JSON.parse(source), board.catalog.tiles)); close() }
    catch (e) { fail(e instanceof SyntaxError ? 'Paste a valid JSON plan.' : message(e)) }
  }
  return <Modal title={load ? 'Import a plan' : 'Export rollout plan'} close={close}>
    <p>{load ? 'Paste the JSON from the canary editor or a Mosaic plan. Review it here before publishing.'
      : 'This file contains one rule and its tile IDs. It excludes the rollout status and other rules.'}</p>
    <textarea aria-label="Plan JSON" spellCheck={false} className="field plan-json" rows={11} maxLength={16384}
      placeholder={'{"rule":{"kind":"canary","key":"restore-canary","percent":10},"allowed":["t_17"]}'}
      readOnly={!load} value={source} onChange={e => change(e.target.value)} />
    {error && <p className="error" role="alert">{error}</p>}
    <small>Hotfix plans contain account IDs. Keep exports private and use only sample IDs in a sandbox.</small>
    <div className="actions">{load
      ? <button className="btn primary" onClick={parse}><Upload />Use plan</button>
      : <><Copy value={source} label="Copy JSON" /><button className="btn primary" onClick={download}><Download />Download</button></>}
    </div>
  </Modal>
}

function AudienceForm({ plan, update, canChoose, disabled, sample }: {
  plan: Plan, update: (plan: Plan) => void, canChoose: boolean, disabled: boolean, sample: boolean
}) {
  const rule = plan.rule
  const setPercent = (percent: number) => {
    if (rule.kind === 'canary') update({ ...plan, rule: { ...rule, percent } })
  }
  return <fieldset className="audience" disabled={disabled}>
    <legend>Audience</legend>
    {canChoose && <div className="strategies" role="group" aria-label="Strategy">
      {(['canary', 'user', 'experiment'] as const).map(kind => {
        const Icon = { canary: Rocket, user: Bandage, experiment: FlaskConical }[kind]
        return <button key={kind} aria-pressed={rule.kind === kind} onClick={() => {
          if (rule.kind !== kind) update({ ...plan, rule: blank(kind, '').plan.rule })
        }}><Icon />{labels[kind]}</button>
      })}
    </div>}
    {rule.kind === 'canary' && <>
      <label className="row range-label" htmlFor="percent">
        Eligible accounts <b>{rule.percent}%</b>
      </label>
      <input id="percent" type="range" min={0} max={100} step={1} value={rule.percent}
        aria-valuetext={rule.percent + '%'} onChange={e => setPercent(e.target.valueAsNumber)} />
      <div className="presets">
        {[1, 10, 25, 50, 100].map(n => <button key={n} aria-pressed={n === rule.percent} onClick={() => setPercent(n)}>{n}%</button>)}
      </div>
    </>}
    {rule.kind === 'user' && <>
      <label className="label">Verified JWT subject
        <input className="field" value={rule.subject} autoComplete="off" spellCheck="false" maxLength={256}
          placeholder={sample ? 'user_290' : 'Exact sub claim'} onChange={e => update({ ...plan, rule: { ...rule, subject: e.target.value } })} />
      </label>
      <small>{sample ? 'Try user_290 (Maya) or user_118 (Leo).' : 'Use the exact ID from a confirmed support case.'}</small>
    </>}
    {rule.kind === 'experiment' && <>
      <div className="split"><span>A · 50%</span><span>B · 50%</span></div>
      <small>A keeps base for this rule. B gets the selected functions. The same subject stays in the same group.</small>
    </>}
    {canChoose && rule.kind !== 'user' && <label className="label">Assignment key
      <input className="field" maxLength={128} value={rule.key} spellCheck="false" autoComplete="off"
        onChange={e => update({ ...plan, rule: { ...rule, key: e.target.value } })} />
    </label>}
  </fieldset>
}

function Overrides({ tiles, plan, disabled, update, reach, projected }: {
  reach: number[], projected: boolean
  tiles: Tile[], plan: Plan, disabled: boolean, update: (plan: Plan) => void
}) {
  const [query, search] = useState('')
  const [selectedOnly, filter] = useState(false)
  const large = tiles.length > 6
  const needle = query.trim().toLowerCase()
  const visible = tiles.map((tile, i) => ({ ...tile, reach: reach[i] }))
    .filter(tile => (!selectedOnly || plan.allowed.includes(tile.id)) && matchesTile(tile, needle))
  return <fieldset>
    <legend>Function overrides</legend>
    {large && <div className="override-tools">
      <label className="search">
        <Search /><input type="search" aria-label="Search overrides" placeholder="Find a function"
          value={query} onChange={event => search(event.target.value)} />
      </label>
      <button className="link" aria-pressed={selectedOnly} onClick={() => filter(!selectedOnly)}>
        {selectedOnly ? 'Show all' : plan.allowed.length + ' selected'}
      </button>
    </div>}
    <div className={large ? 'override-list' : undefined}>
      {!visible.length && <small>No matching functions.</small>}
      {visible.map(tile => {
        const on = plan.allowed.includes(tile.id)
        return <label className="tile" key={tile.id}>
          <input type="checkbox" checked={on} disabled={disabled} aria-label={tile.name + '()'} onChange={() => update({ ...plan,
            allowed: tiles.filter(t => t.id === tile.id ? !on : plan.allowed.includes(t.id)).map(t => t.id) })} />
          <span className="check"><Check /></span>
          <span><code>{tile.name}()</code> <code className="tile-id">{tile.id}</code><small>{tile.effect}</small></span>
          <span className="tile-reach" title={tile.id + ' / ' + tile.revision}>
            <b>{count(tile.reach)}</b>{projected ? ' projected' : ' live'}
          </span>
        </label>
      })}
    </div>
  </fieldset>
}

export function Editor({ board, client, projection, id, editing, setDraft, discard, review, history, performance, inspect }: {
  board: Board, client: Client, projection: Projection, id: string, editing?: Draft,
  setDraft: (draft: Draft) => void, discard: () => void, review: OpenReview, history: () => void
  inspect: (subject: string, edit?: Edit) => void, performance: () => void
}) {
  const { row, changed, proposed, data, edit, pending, ready, error, retry } = projection
  const current = row?.rollout
  const [rename, setRename] = useState(false)
  const [file, setFile] = useState<'export' | 'import'>()
  useEffect(() => { if (!editing) setRename(false) }, [board.version])
  const draft = editing ?? current!
  const { name, plan } = draft
  const { rule } = plan
  const versions = board.history.filter(isRollout).filter(entry => entry.rollout.id === id)
  const publication = versions.find(e => e.rollout.status === 'live')
  const published = publication?.rollout
  const previous = current && versions.slice(1).find(entry => restorable(entry.rollout, current, published))
  const archived = current?.status === 'archived'
  const disabled = !board.writable || archived
  const canChoose = !published
  const audience = row?.audience
  const lookUp = (subject: string) => inspect(subject, proposed ? edit : undefined)
  const writable = !disabled && !!name.trim() && ready
  const update = (plan: Plan) => setDraft({ name, plan })
  const restore = previous && (() => review({ id, action: 'restore', target: previous.revision }))
  return <section className="editor box" aria-label="Rollout details">
    <div className="detail-head">
      <div className="title-block">
        <div className="strategy"><Strategy plan={plan} />{labels[rule.kind]} {current && <Badge status={current.status} />}</div>
        {!current || rename ?
          <label className="label">{!current ? 'New rollout' : 'Rollout name'}
            <input aria-label="Rollout name" className="field" maxLength={80} placeholder="Name this rollout"
              value={name} onChange={e => setDraft({ name: e.target.value, plan })} />
          </label> :
          <h2>{name} {!disabled && <button className="icon" aria-label="Rename rollout" onClick={() => setRename(true)}><Pencil /></button>}</h2>}
      </div>
      <div className="tools">
        {current && <button className="icon bordered" title="Rollout history" aria-label="Rollout history" onClick={history}><History /></button>}
        {!current && <button className="btn" onClick={() => setFile('import')}><Upload />Import</button>}
        {board.writable && <>
          {current?.status === 'live' && <button className="btn" disabled={changed} onClick={() => review({ id, action: 'pause' })}><Pause />Pause</button>}
          {current && ['draft', 'paused'].includes(current.status) &&
            <button className="btn" disabled={changed} onClick={() => review({ id, action: 'archive' })}><Archive />Archive</button>}
          {restore && <button className="btn" disabled={changed} onClick={restore}><RotateCcw />{archived ? 'Restore' : 'Roll back'}</button>}
        </>}
      </div>
    </div>
    <div className="settings">
      <AudienceForm plan={plan} update={update} disabled={disabled} canChoose={canChoose} sample={!!board.coverage.samples} />
      <Overrides tiles={board.catalog.tiles} plan={plan} disabled={disabled} update={update}
        reach={(data?.coverage ?? board.coverage).perTile} projected={!!data} />
    </div>
    {!archived && <div className="rollout-impact" aria-busy={pending}>
      <div className="pending-preview">
        <ReachPreview board={board} projection={projection} inspect={lookUp} />
        <div>
          <span className="caption">{data && error ? 'Last preview' :
            proposed && (!pending || data) ? 'If published' : 'Live assignments'}</span>
          {pending && <span className="updating">Updating…</span>}
          <div aria-live="polite">
            {data ? <>
              <strong>{count(data.coverage.reach - data.impact.added + data.impact.removed)} <ArrowRight /> {accounts(data.coverage.reach)} total</strong>
              <Delta impact={data.impact} />
            </> : error ? <p className="error">{error}</p> : <>
              <strong>{accounts(audience?.matched ?? 0)} {rule.kind === 'experiment' ? 'in B' : 'matched'}</strong>
              <div className="delta">{rule.kind === 'experiment' && current?.status === 'live' &&
                  <span>{count(board.coverage.total - (audience?.matched ?? 0))} in A</span>}
                <span>{accounts(board.coverage.reach)} across all rollouts</span>
              </div>
            </>}
          </div>
          <button className="link compare-link" disabled={!ready}
            onClick={() => lookUp(rule.kind === 'user' ? rule.subject : '')}>
            {proposed ? 'Compare an account' : 'Inspect an account'} <ArrowRight />
          </button>
        </div>
      </div>
      {retry && <p className="warn" role="alert">{data && error + ' '}
        <button className="link" onClick={retry}>Retry preview</button>
      </p>}
      {proposed && data && <ControlWarning preview={data} />}
      {!proposed && !!audience?.controlOverrides && <p className="warn">{accounts(audience.controlOverrides)} {rule.kind === 'experiment'
        ? 'in group A' : 'outside this canary'} receive tested code through another rollout.</p>}
      {!proposed && rule.kind === 'user' && !audience?.matched && <p className="warn">This account is outside the audience.
        The hotfix will apply again if it rejoins. Pause the rollout to prevent that.</p>}
    </div>}
    {publication && (board.signal === 'off'
      ? <button className="link connect-signal" onClick={performance}>Connect Signal to measure performance <ArrowRight /></button>
      : <SignalSummary board={board} client={client} entry={publication} open={performance} />)}
    <div className="detail-foot">
      <div className="meta">
        {current && <span className="caption">{version(versions[0])}</span>}
        {rule.kind !== 'user' && !canChoose && <code title="Assignment key">{rule.key}</code>}
        <button className="link" onClick={() => setFile('export')} disabled={(!archived && !ready) || !plan.allowed.length}>
          <Braces />Export plan
        </button>
      </div>
      {!disabled && <div className="actions">
        {(changed || rename) && <button className="btn quiet" onClick={() => { setRename(false); discard() }}>{current ? 'Discard' : 'Cancel'}</button>}
        {changed && (!current || current.status === 'draft') &&
          <button className="btn" disabled={!writable} onClick={() => review({ id, action: 'save', draft: { name, plan } })}><Save />Save draft</button>}
        {!changed && current?.status === 'paused'
          ? <button className="btn primary" disabled={!ready} onClick={() => review({ id, action: 'resume' })}><Play />Resume</button>
          : <button className="btn primary" disabled={!writable || (!changed && current?.status === 'live')}
              onClick={() => edit && review(edit)}>{changed && current?.status === 'paused' ? 'Review & resume' :
                current?.status === 'live' ? 'Review changes' : 'Review rollout'} <ChevronRight /></button>}
      </div>}
    </div>
    {file && <PlanFile plan={plan} board={board} close={() => setFile(undefined)} load={file === 'import' ? update : undefined} />}
  </section>
}
