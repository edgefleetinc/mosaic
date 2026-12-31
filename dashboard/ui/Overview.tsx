import { useState } from 'react'
import type { KeyboardEvent } from 'react'
import { ArrowUpRight, Layers, Plus, Search, Users } from 'lucide-react'
import type { Board, Coverage, Edit, History } from '../model.ts'
import { accounts, count, Details, matchesTile, Strategy, version, when } from './shared'
import type { Projection } from './useProjection'

function useGridKeys() {
  const [focus, setFocus] = useState(0)
  return (index: number) => ({
    tabIndex: index === focus ? 0 : -1,
    onFocus: () => setFocus(index),
    onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
      const move = { ArrowUp: -20, ArrowDown: 20, ArrowLeft: -1, ArrowRight: 1 }[event.key]
      if (!move) return
      event.preventDefault()
      const buttons = event.currentTarget.parentElement!.querySelectorAll('button')
      buttons[Math.max(0, Math.min(index + move, buttons.length - 1))].focus()
    },
  })
}

function Squares({ coverage, select, preview }: {
  coverage: Coverage, select?: (id: string) => void, preview: boolean
}) {
  const keys = useGridKeys()
  const [hover, setHover] = useState<number>()
  const { samples } = coverage
  // Real workspaces expose only totals. Allocate the 100 squares by cumulative
  // percentage, never by identity, so the visual cannot reveal membership.
  if (!samples) return <div className="squares" aria-hidden="true">
    {Array.from({ length: 100 }, (_, i) =>
      <span key={i} className={i < Math.round(100 * coverage.multiple / coverage.total) ? 'many'
        : i < Math.round(100 * coverage.reach / coverage.total) ? 'one' : ''} />)}
  </div>
  const label = (i: number) => {
    const { subject, count } = samples[i]
    return subject + ' · ' + (count ? count + (count === 1 ? ' rollout' : ' rollouts') : 'Base')
  }
  return <div className="squares" role="group" aria-label="Sample accounts. Use the arrow keys to explore, Enter to inspect.">
    {samples.map(({ subject, count }, i) =>
      <button className={count > 1 ? 'many' : count ? 'one' : ''} key={subject}
        {...keys(i)} aria-label={(preview ? 'Compare ' : 'Inspect ') + label(i)} aria-disabled={!select}
        onFocusCapture={() => setHover(i)} onBlur={() => setHover(undefined)}
        onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(undefined)}
        onClick={() => select?.(subject)} />)}
    {hover !== undefined && <output className="tooltip">{label(hover)}</output>}
  </div>
}

function Trend({ history, total, preview, open }: {
  history: History[], total: number, preview?: number, open: (revision?: number) => void
}) {
  const entries = history.slice(0, 24).reverse()
  const [point, focus] = useState<number>()
  const active = entries.find(e => e.revision === point)
  const first = entries[0]
  const last = entries.at(-1)
  const start = first ? first.reach - first.impact.added + first.impact.removed : 0
  // Leave a fixed space after the latest revision. Moving the slider must
  // never move historical points or create a clickable, unsaved revision.
  const x = (i: number) => i * 250 / Math.max(entries.length, 1)
  const maximum = Math.max(total, start, ...entries.map(e => e.reach))
  const y = (v: number) => 64 - 60 * v / maximum
  const path = 'M0 ' + y(start) + entries.map((e, i) => ' H' + x(i + 1) + ' V' + y(e.reach)).join('')
  const live = last?.reach ?? 0
  return <section className="trend" aria-label="Assigned accounts by workspace revision">
    <div className="row"><strong>Reach by revision</strong>
      <button onClick={() => open()} className="link">Activity <ArrowUpRight /></button>
    </div>
    <div className="plot">
      <svg viewBox="0 0 300 66" preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id="fade" x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="#4ce7cf" stopOpacity=".38" /><stop offset="1" stopColor="#4ce7cf" stopOpacity=".02" />
        </linearGradient></defs>
        {[4, 34, 64].map(h => <path key={h} d={'M0 ' + h + ' H300'} stroke="#415070" strokeDasharray="3 4" />)}
        <path d={path + ' H250 V65 H0 Z'} fill="url(#fade)" />
        <path d={path + ' H250'} fill="none" stroke="#52e4cc" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
        <path className="projection-line" d={'M250 ' + y(live) + ' L300 ' + y(preview ?? live)}
          stroke={preview === undefined ? '#52e4cc' : 'currentColor'} strokeDasharray={preview === undefined ? undefined : '4 3'}
          strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
      {entries.map((entry, i) =>
        <button key={entry.revision} aria-label={version(entry) + ', ' + accounts(entry.reach) + ', ' +
          (entry.action === 'audience' ? 'Audience updated' : entry.rollout.name)}
          style={{ left: x(i + 1) / 3 + '%', top: y(entry.reach) * 100 / 66 + '%' }}
          onFocus={() => focus(entry.revision)} onBlur={() => focus(undefined)}
          onPointerEnter={() => focus(entry.revision)} onPointerLeave={() => focus(undefined)}
          onClick={() => open(entry.revision)} />)}
      <span className={preview === undefined ? 'endpoint' : 'endpoint projected'} aria-hidden="true"
        style={{ top: y(preview ?? live) * 100 / 66 + '%' }} />
      {active && <output className="tooltip">{version(active)} · {accounts(active.reach)} · {when(active)}</output>}
    </div>
    <div className="axis">
      <span>v{first ? first.revision - 1 : 0}</span>
      <span>{last && version(last)}</span>
      <span className={preview === undefined ? '' : 'projected'}>{preview === undefined ? 'Now' : 'Preview'}</span>
    </div>
  </section>
}

export function Overview({ board, projection, inspect, history }: {
  board: Board, projection: Projection, inspect: (id: string, edit?: Edit) => void, history: (revision?: number) => void
}) {
  const { changed, data, pending, edit, ready } = projection
  const preview = changed ? data : undefined
  const coverage = preview?.coverage ?? board.coverage
  const { reach, total, multiple } = coverage
  const live = board.items.filter(r => r.rollout.status === 'live').length
  const difference = reach - board.coverage.reach
  return <section className="overview" aria-label={preview ? 'Workspace preview' : 'Current workspace'}>
    <div className="reach">
      <strong><Users />{preview ? <span className="projected">Preview · {difference > 0 ? '+' : difference < 0 ? '−' : ''}{accounts(Math.abs(difference))}</span>
        : 'Accounts with overrides'}</strong>
      <div><b>{count(reach)}</b> <span>of {count(total)}</span></div>
      <p><Layers />{preview ? count(board.coverage.reach) + ' live · ' + (pending ? 'Updating…' : ready ? 'Unpublished' : 'Last preview')
        : live + ' live ' + (live === 1 ? 'rollout' : 'rollouts') + ' · ' + board.catalog.tiles.length +
          ' catalog ' + (board.catalog.tiles.length === 1 ? 'function' : 'functions')}</p>
    </div>
    <div className="matrix">
      <Squares coverage={coverage} preview={!!preview}
        select={preview && !ready ? undefined : subject => inspect(subject, preview ? edit : undefined)} />
      <div className="legend">
        <span><i className="dot one" />Single <b>{count(reach - multiple)}</b></span>
        <span><i className="dot many" />Overlap <b>{count(multiple)}</b></span>
        <span><i className="dot" />Base <b>{count(total - reach)}</b></span>
      </div>
    </div>
    <Trend history={board.history} total={total} preview={preview?.coverage.reach} open={history} />
  </section>
}

export function ReachPreview({ board, projection, inspect }: {
  board: Board, projection: Projection, inspect: (subject: string) => void
}) {
  const keys = useGridKeys()
  const { data, row, proposed, ready } = projection
  const unavailable = !data && !!projection.error
  const { matched, overlap } = data?.audience ?? row?.audience ?? { matched: 0, overlap: 0 }
  const { total, samples } = board.coverage
  const mask = data?.matches ?? row?.matches
  return <div className="prospect">
    <span className="caption">Rollout reach</span>
    <div className="value"><b>{unavailable ? '—' : count(matched)}</b> of {count(total)}</div>
    <div className="squares" role="group" aria-label="Preview distribution">
      {Array.from({ length: 100 }, (_, i) => {
        const hit = mask?.[i] ?? (i < Math.round(100 * matched / total))
        const sample = samples?.[i]
        const change = data?.changes?.[i]
        const color = unavailable ? '' : change && change !== 'same' ? change : hit ? 'one' : ''
        const label = sample && sample.subject + ' · ' + (change && change !== 'same' ? change : hit ? 'Matched' : 'Outside rollout')
        return sample
          ? <button key={i} {...keys(i)} title={label} aria-disabled={!ready}
              aria-label={(proposed ? 'Compare ' : 'Inspect ') + label} className={color}
              onClick={() => { if (ready) inspect(sample.subject) }} />
          : <span key={i} className={color} />
      })}
    </div>
    <small>{unavailable ? 'Preview unavailable' : count(overlap) + ' in other rollouts'}</small>
  </div>
}

export function Functions({ board, select, create }: {
  board: Board, select: (id: string) => void, create: (tile: string) => void
}) {
  const [search, setSearch] = useState('')
  const needle = search.toLowerCase().trim()
  const { total, perTile } = board.coverage
  const tiles = board.catalog.tiles.map((tile, i) => ({
    ...tile, reach: perTile[i], sources: board.items.filter(({ rollout: row }) =>
      row.status === 'live' && row.plan.allowed.includes(tile.id)),
  })).filter(tile => matchesTile(tile, needle))
  return <div className="catalog">
    <div className="row">
      <p>Each account counts once per function, even when several rollouts grant the same override.</p>
      <label className="search">
        <Search /><input type="search" aria-label="Search functions" placeholder="Search by function or tile"
          value={search} onChange={event => setSearch(event.target.value)} />
      </label>
    </div>
    {tiles.length === 0 && <p className="box nothing">No matching functions.</p>}
    {tiles.map(tile => <section className="box function" aria-label={tile.name + '()'} key={tile.id}>
      <div className="distribution">
        <div className="row">
          <h2>{tile.name}()</h2>
          <code>{tile.id} / {tile.revision}</code>
        </div>
        <p>{tile.effect}</p>
        <div className="bar-chart" aria-hidden="true">
          <span style={{ width: tile.reach * 100 / total + '%' }} />
        </div>
        <div className="row"><strong>{accounts(tile.reach)} with override</strong><span>{count(total - tile.reach)} on base</span></div>
      </div>
      <div className="contributors">
        <div className="row">
          <h3>Live rollouts</h3>
          {board.writable && <button className="link" onClick={() => create(tile.id)}>
            <Plus />Create rollout
          </button>}
        </div>
        {!tile.sources.length && <p>No live rollouts grant this function.</p>}
        {tile.sources.map(({ rollout, audience }) =>
          <button className="source-row" key={rollout.id} onClick={() => select(rollout.id)}>
            <Strategy plan={rollout.plan} />
            <span><strong>{rollout.name}</strong><small><Details plan={rollout.plan} /></small></span>
            <span>{accounts(audience.matched)}</span><ArrowUpRight />
          </button>)}
      </div>
    </section>)}
  </div>
}
