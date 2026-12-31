import { useEffect, useMemo, useState } from 'react'
import { Activity, ArrowRight, ArrowUpRight, ChevronLeft, ChevronRight, Play, RefreshCw } from 'lucide-react'
import { isRollout, Problem } from '../model.ts'
import type { Board, Client, Entry, Hours, Metrics, PerformanceReport, SampleRun, Tile } from '../model.ts'
import { accounts, Badge, count, guide, labels, message, sameWorkspace, Strategy, version, when } from './shared'

const windows = [[1, '1h'], [24, '24h'], [168, '7d'], [720, '30d']] as const
const windowLabel = (hours: number) => hours === 1 ? 'Last hour' :
  'Last ' + (hours % 24 === 0 && hours > 24 ? hours / 24 + ' days' : hours + ' hours')
const precision = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
const number = (n: number) => n > 0 && n < 0.01 ? '<0.01' : precision.format(n)
const ms = (n: number) => number(n) + ' ms'
const rate = (m: Metrics) => 100 * m.errors / m.calls
const calls = (m: Metrics) => count(m.calls) + (m.calls === 1 ? ' call' : ' calls')
const sourceName = { sample: 'Sample data', local: 'Local run', recent: 'Recent sample', indexed: 'Indexed' }
const perPage = 4

// Share requests between the list and the chart, scoped to this signed-in
// view. Refresh connected data while visible. Sample results represent
// fixed publications or an explicit run and never invent new observations.
function useReader(board: Board, client: Client, hours: Hours, refresh = 0, local?: SampleRun) {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (board.signal !== 'connected') return
    const update = () => { if (!document.hidden) setTick(n => n + 1) }
    const timer = setInterval(update, 30_000)
    document.addEventListener('visibilitychange', update)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', update)
    }
  }, [board, hours, refresh])
  return useMemo(() => {
    const cache = new Map<string, Promise<PerformanceReport>>()
    function get(revision: number, tile: string) {
      const key = revision + '/' + tile
      const response = cache.get(key) ?? (local ? Promise.resolve(local(revision, tile))
        : client.request({ kind: 'performance', expected: board.version, revision, tile, hours }))
      cache.set(key, response)
      return response
    }
    return { get, board, hours, local }
  }, [board, client, hours, refresh, local, tick])
}
type Reader = ReturnType<typeof useReader>
type Reading = { read: Reader, entry: Entry, tile: Tile, report?: PerformanceReport, error?: string }

// Keep a reading across workspace updates only while the same signed-in
// viewer can still see that publication in the current history.
function inScope(result: Reading, read: Reader, entry: Entry) {
  if (result.entry.rollout.id !== entry.rollout.id || result.read.local !== read.local) return false
  const previous = result.read.board
  const { board } = read
  return previous === board || (sameWorkspace(previous, board) &&
    board.history.some(e => isRollout(e) && e.rollout.id === result.entry.rollout.id &&
      e.revision === result.entry.revision && e.at === result.entry.at))
}

function sameMeasurement(previous: Reading, read: Reader, entry: Entry, tile: Tile) {
  return previous.read.hours === read.hours &&
    previous.entry.revision === entry.revision && previous.entry.at === entry.at &&
    previous.tile.id === tile.id && previous.tile.revision === tile.revision
}

function useReport(read: Reader, entry: Entry, tile: Tile) {
  const [result, setResult] = useState<Reading>()
  useEffect(() => {
    let active = true
    read.get(entry.revision, tile.id).then(
      report => { if (active) setResult({ read, entry, tile, report }) },
      error => {
        if (!active) return
        // A concurrent publish can race a scheduled read. Keep the last
        // reading until workspace sync catches up, as for network outages
        // and rate limits. Drop it on denied access or invalid data.
        const transient = !(error instanceof Problem) || error.status === 409 || error.status === 503
        setResult(previous => ({
          read, entry, tile, error: message(error),
          report: transient && previous && inScope(previous, read, entry) && sameMeasurement(previous, read, entry, tile)
            ? previous.report : undefined,
        }))
      },
    )
    return () => { active = false }
  }, [read, entry, tile])
  if (!result || !inScope(result, read, entry)) return
  const pending = result.read !== read || result.entry !== entry || result.tile !== tile
  return { ...result, pending, changing: !sameMeasurement(result, read, entry, tile) }
}

function Summary({ read, entry, tile }: { read: Reader, entry: Entry, tile: Tile }) {
  const result = useReport(read, entry, tile)
  if (!result) return <>Reading Signal…</>
  if (!result.report) return <>Signal unavailable</>
  const { override, hours, source, ignoredOperations } = result.report
  return <>{result.changing && <>Showing {version(result.entry)} · {result.tile.name}() · </>}
    {override ? <>{calls(override)} · {number(rate(override))}% failed · {ms(override.p95)} p95</>
    : 'No override calls recorded'}{source === 'recent' ? ' · Recent sample' : null}
    {source !== 'local' && ' · ' + windowLabel(hours)}{ignoredOperations && ' · Partial report'}
    {result.error && ' · Refresh failed'}</>
}

export function SignalSummary({ board, client, entry, open }: {
  board: Board, client: Client, entry: Entry, open: () => void
}) {
  const read = useReader(board, client, 24)
  const tile = board.catalog.tiles.find(t => t.id === entry.rollout.plan.allowed[0])!
  return <button className="signal-summary" onClick={open}>
    <Activity />
    <span>
      <strong>Signal{board.signal === 'sample' && ' · Sample data'} · {tile.name}() · Published {version(entry)}</strong>
      <small><Summary read={read} entry={entry} tile={tile} /></small>
    </span>
    <span className="link">View performance <ArrowRight /></span>
  </button>
}

function Difference({ value, unit }: { value: number, unit: string }) {
  const sign = value > 0 ? '+' : value < 0 ? '−' : ''
  if (value !== 0 && Math.abs(value) < .01) return <>≈0{unit}</>
  return <span className={value > 0 ? 'higher' : value < 0 ? 'lower' : ''}>
    {sign}{number(Math.abs(value))}{unit}
  </span>
}

function Comparison({ report, entry }: { report: PerformanceReport, entry: Entry }) {
  const { base, override } = report
  const kind = entry.rollout.plan.rule.kind
  const single = kind === 'user'
  const left = kind === 'experiment' ? 'A · Base' : 'Base'
  const right = kind === 'experiment' ? 'B · Override' : labels[kind]
  const groups = [
    ...(!single ? [{ name: left, stats: base, arm: 'base' }] : []),
    { name: right, stats: override, arm: 'override' },
  ]
  const metrics: [string, (m: Metrics) => number, string][] = [
    ['Failure rate', rate, '%'], ['Median', m => m.p50, ' ms'], ['p95 latency', m => m.p95, ' ms'], ['p99 latency', m => m.p99, ' ms'],
  ]
  const latencyMax = Math.max(base?.p99 ?? 0, override?.p99 ?? 0)
  const small = groups.filter(g => g.stats && g.stats.calls < 100).map(g => g.name)
  return <>
    <div className="comparison-table">
      <table aria-label="Observed function calls">
        <thead><tr>
          <th scope="col">Observed</th>
          {groups.map(g => <th key={g.arm} scope="col"><i className={'dot ' + g.arm} />{g.name}</th>)}
          {!single && <th scope="col">vs. base</th>}
        </tr></thead>
        <tbody>
          <tr><th scope="row">Calls</th>{groups.map(g =>
            <td key={g.arm}>{g.stats ? count(g.stats.calls) : '—'}</td>)}{!single && <td />}</tr>
          <tr><th scope="row">Failures</th>{groups.map(g =>
            <td key={g.arm}>{g.stats ? count(g.stats.errors) : '—'}</td>)}{!single && <td />}</tr>
          {metrics.map(([label, value, unit]) => {
            const max = unit === '%' ? Math.max(...groups.map(g => g.stats ? value(g.stats) : 0)) : latencyMax
            return <tr key={label}>
              <th scope="row">{label}</th>
              {groups.map(({ arm, stats }) => <td key={arm}>
                {stats ? <>{number(value(stats))}{unit}<span className="metric-bar" aria-hidden="true">
                  <i className={arm} style={{ width: (max ? 100 * value(stats) / max : 0) + '%' }} />
                </span></> : '—'}
              </td>)}
              {!single && <td>{base && override ? <Difference value={value(override) - value(base)}
                unit={unit === '%' ? ' pp' : unit} /> : '—'}</td>}
            </tr>
          })}
        </tbody>
      </table>
    </div>
    {!single && (!base || !override) && <small>No {base ? 'override' : 'base'} calls recorded. A comparison needs both groups.</small>}
    {single ? <small>A targeted fix has no control group. Check the failure count and confirm recovery with the affected account.</small>
      : <small>Differences show {right} minus {left}. Failure rates differ by percentage points (pp). Calls may repeat per account.</small>}
    {!!small.length && <small className="small-sample">Fewer than 100 calls for {small.join(' and ')}.
      One slow call can shift p99.</small>}
    {groups.some(g => g.stats?.url) && <div className="report-links">
      {groups.map(({ name, arm, stats }) => stats?.url && <span key={arm}>
        <a href={stats.url} target="_blank" rel="noreferrer">{name} in Signal <ArrowUpRight /></a>
        {stats.trace && <a href={stats.trace} aria-label={'Recent trace for ' + name} target="_blank" rel="noreferrer">Recent trace <ArrowUpRight /></a>}
      </span>)}
    </div>}
  </>
}

type Item = Board['items'][number] & { releases: Entry[] }

function Detail({ read, item, board, select, retry }: {
  read: Reader, item: Item, board: Board, select: () => void, retry: () => void
}) {
  const { releases, rollout, audience } = item
  const [revision, setRevision] = useState<number>()
  const [selected, setSelected] = useState<string>()
  const entry = releases.find(e => e.revision === revision) ?? releases[0]
  const allowed = entry.rollout.plan.allowed
  const tiles = allowed.map(id => board.catalog.tiles.find(t => t.id === id)!)
  const tile = tiles.find(t => t.id === selected) ?? tiles[0]
  const result = useReport(read, entry, tile)
  const report = result?.report
  const shown = result?.entry ?? entry
  const current = shown.revision === releases[0].revision && rollout.status === 'live'
  return <section className="signal-detail" aria-label="Performance details">
    <div className="row">
      <h3>{entry.rollout.name}</h3>
      <button className="link" onClick={select}>View rollout <ArrowUpRight /></button>
    </div>
    <div className="report-filters">
      <label className="status-filter">
        <select aria-label="Published revision" value={entry.revision} onChange={e => {
          setRevision(Number(e.target.value)); setSelected(undefined)
        }}>
          {releases.map(e => {
            const rule = e.rollout.plan.rule
            return <option key={e.revision} value={e.revision}>
              {version(e)} · {rule.kind === 'canary' ? rule.percent + '% canary' : labels[rule.kind]}
            </option>
          })}
        </select>
      </label>
      <label className="status-filter">
        <select aria-label="Measured function" value={tile.id} onChange={e => setSelected(e.target.value)}>
          {tiles.map(t => <option key={t.id} value={t.id}>{t.name}() · {t.id} / {t.revision}</option>)}
        </select>
      </label>
    </div>
    <small>{current ? 'Published' : 'Past revision published'} {when(shown)}{report && <>
      {' · '}{sourceName[report.source]}{report.source !== 'local' && ' · ' + windowLabel(report.hours)}
      {' · '}Read {new Date(report.readAt).toLocaleTimeString()}
    </>}{result?.changing && <span className="updating">
      Updating… Showing {version(shown)} · {result.tile.name}()
    </span>}</small>
    <div className="observations" aria-live="polite" aria-busy={!result || result.pending}>
      {result?.error && <div className="error" role="alert">{result.error}
        {report && ' Showing the last reading.'} <button className="link" onClick={retry}>Try again</button></div>}
      {!result ? <p>Reading Signal…</p> : report && <>
        {report.source === 'recent' && <p className="warn">Only recent samples are available. Indexed history may be delayed or unavailable.</p>}
        {report.ignoredOperations && <p className="warn">Unexpected operations were ignored. Some groups may be missing.
          Check the app’s Signal instrumentation.</p>}
        {report.base || report.override ? <Comparison report={report} entry={shown} /> :
          <div className="no-calls">
            <Activity /><h3>{report.ignoredOperations ? 'No matching calls' : 'No calls recorded'}</h3>
            <p>{report.source === 'local' ? 'This run covers only live revisions and functions reached during startup.'
              : board.signal === 'sample'
              ? 'Only the original publications have sample data. Try another revision or run the live rollouts in the browser sandbox.'
              : 'Check the time window, app instrumentation, release and environment. Assignments alone produce no calls.'}</p>
            <a href={guide + '#signal'} target="_blank" rel="noreferrer">Measurement guide <ArrowUpRight /></a>
          </div>}
        {current && audience.controlOverrides > 0 && <p className="warn">{accounts(audience.controlOverrides)} excluded
          from the current control group because another rollout grants the tested code.</p>}
      </>}
    </div>
  </section>
}

export function Performance({ board, client, initial, select }: {
  board: Board, client: Client, initial?: string, select: (id: string) => void
}) {
  const [id, setId] = useState(initial)
  const [hours, setHours] = useState<Hours>(24)
  const [refresh, setRefresh] = useState(0)
  const [runResult, setRunResult] = useState<{ version: string, results: SampleRun }>()
  const local = runResult?.version === board.version ? runResult.results : undefined
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  const read = useReader(board, client, hours, refresh, local)
  const retry = () => setRefresh(n => n + 1)
  async function run() {
    if (!client.runSample || running) return
    setRunning(true)
    setError('')
    try {
      const results = await client.runSample(board.version)
      setRunResult({ version: board.version, results })
    } catch (e) { setError(message(e)) }
    finally { setRunning(false) }
  }
  const items = useMemo(() => {
    const published = new Map<string, Entry[]>()
    for (const entry of board.history) {
      if (!isRollout(entry) || entry.rollout.status !== 'live') continue
      const list = published.get(entry.rollout.id) ?? []
      list.push(entry)
      published.set(entry.rollout.id, list)
    }
    return board.items.flatMap(item => {
      const releases = published.get(item.rollout.id)
      return releases ? [{ ...item, releases }] : []
    }).sort((a, b) => Number(b.rollout.status === 'live') - Number(a.rollout.status === 'live') ||
      b.releases[0].revision - a.releases[0].revision)
  }, [board])
  const selected = items.find(item => item.rollout.id === id) ?? items[0]
  const start = Math.floor(items.indexOf(selected) / perPage) * perPage
  return <section className="performance box" aria-label="Rollout performance">
    <div className="row performance-head">
      <div className="tools"><h2>Rollout performance</h2>
        {board.signal === 'sample' && <span className="sample-label">{local ? 'Local run' : 'Sample data'}</span>}
        {board.signal === 'connected' && <span className="sample-label">Auto-refresh · 30s</span>}
      </div>
      {selected && <div className="tools">
        {client.runSample && <button className="btn run-sample" disabled={running} onClick={run}>
          <Play />{running ? 'Running…' : local ? 'Run again' : 'Run 100 startups'}
        </button>}
        {local ? <button className="link" onClick={() => setRunResult(undefined)}>Back to sample data</button> : <>
          <div className="time-window" role="group" aria-label="Time window">
            {windows.map(([n, label]) => <button key={n} aria-pressed={hours === n} onClick={() => setHours(n)}>{label}</button>)}
          </div>
          {board.signal !== 'sample' && <button className="icon bordered" aria-label="Refresh performance"
            title="Refresh performance" onClick={retry}><RefreshCw /></button>}
        </>}
      </div>}
    </div>
    {error && <p role="alert" className="error">{error}</p>}
    {local && <p className="local-note" role="status">Ran 100 synthetic startups with 1,000 saved files each and five damaged lists.
      A failed restore skips extension loading. Browser timings can round to zero. Results stay on this screen.</p>}
    {!selected ? <p className="nothing">Publish a rollout to compare calls, failures and latency in Signal.</p> : <>
      <div className="performance-body">
        <aside className="measure-list" aria-label="Published rollouts">
          <div className="row">
            <strong>Latest overrides</strong>
            {items.length > perPage && <div className="tools">
              <small>{start + 1}–{Math.min(items.length, start + perPage)} of {items.length}</small>
              <button className="icon" aria-label="Previous rollouts" disabled={!start}
                onClick={() => setId(items[start - perPage].rollout.id)}><ChevronLeft /></button>
              <button className="icon" aria-label="Next rollouts" disabled={start + perPage >= items.length}
                onClick={() => setId(items[start + perPage].rollout.id)}><ChevronRight /></button>
            </div>}
          </div>
          {items.slice(start, start + perPage).map(item => {
            const entry = item.releases[0]
            const tile = board.catalog.tiles.find(t => t.id === entry.rollout.plan.allowed[0])!
            return <button key={item.rollout.id} className="measure-item" aria-pressed={item === selected}
              onClick={() => setId(item.rollout.id)}>
              <span className="row"><Strategy plan={entry.rollout.plan} /><strong>{item.rollout.name}</strong>
                <Badge status={item.rollout.status} /></span>
              <small>{version(entry)} · {tile.name}(){entry.rollout.plan.allowed.length > 1 && ' · First of ' + entry.rollout.plan.allowed.length}</small>
              <small><Summary read={read} entry={entry} tile={tile} /></small>
            </button>
          })}
        </aside>
        <Detail key={selected.rollout.id} board={board} item={selected} read={read}
          select={() => select(selected.rollout.id)} retry={retry} />
      </div>
      <p className="performance-note">{!local && 'Counts reflect sampled function calls. '}An override shared by several rollouts appears in each.
        {board.signal === 'sample' && ' These examples stay in the sandbox.'}</p>
    </>}
  </section>
}
