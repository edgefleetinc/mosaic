import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { BrowserClient, Scope } from '@sentry/browser'
import { dispatch, inspectOverride } from '@edgecode/mosaic'
import { createBundledContext } from '@edgecode/mosaic/bundled'
import { signalReporter, signalPerformance } from '@edgecode/mosaic/signal'
import { createManager } from '../dashboard/engine.ts'
import { sample, memoryStore, seededEntries } from '../dashboard/sample.ts'
import { start } from '../dashboard/server/main.ts'
import { openLog } from '../dashboard/server/log.ts'
import { signalReader } from '../dashboard/server/signal.ts'
import { dashboardFixture } from './dashboard-fixture.mjs'

const { release, tiles } = sample
const [maya, leo] = sample.subjects
const tile = { id: 't_17', revision: 'r_1' }
const canary = (percent, allowed = [tile.id]) => ({
  id: 'pilot', action: 'publish', draft: {
    name: 'Pilot', plan: { rule: { kind: 'canary', percent, key: 'restore-canary' }, allowed },
  },
})
const write = (board, edit) => ({ kind: 'write', write: {
  expected: board.version, operation: crypto.randomUUID(), reason: 'Exercise Signal', edit,
} })
const performance = (board, revision, hours = 24) =>
  ({ kind: 'performance', expected: board.version, revision, hours, tile: tile.id })

test('verified selections → SDK transactions → scoped reports for operators and viewers', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mosaic-performance-'))
  const { file, config, env, issue } = await dashboardFixture(dir)
  config.signal = { org: 'example', project: 'editor' }
  await writeFile(file, JSON.stringify(config))
  await assert.rejects(start(file, 0, env), /read token/)
  const key = crypto.randomUUID()
  const observed = []
  const sdk = new BrowserClient({
    dsn: 'https://example@localhost/1', environment: 'test', release, integrations: [],
    transport: () => ({
      async send(envelope) { observed.push(...envelope[1].map(([, item]) => item)); return { statusCode: 200 } },
      async flush() { return true },
    }),
  })
  const scope = new Scope()
  scope.setClient(sdk)
  const queries = []
  const server = await start(file, 0, { ...env, SIGNAL_AUTH_TOKEN: key }, async (url, opts) => {
    const { origin, pathname, searchParams } = new URL(url)
    queries.push(url)
    assert.equal(origin + pathname, 'https://signal.edgecode.dev/api/cli/example/editor/routes')
    assert.equal(opts.headers.Authorization, 'Bearer ' + key)
    assert.equal(opts.redirect, 'error')
    assert.equal(searchParams.get('environment'), 'test')
    assert.equal(searchParams.get('release'), release)
    const route = searchParams.get('route')
    const events = observed.filter(e => e.type === 'transaction' && e.transaction === route)
    const routes = ['mosaic.base', 'mosaic.override'].flatMap(op => {
      const group = events.filter(e => e.contexts.trace.op === op)
      return group.length ? [{
        route, op, requests: group.length, errors: group.filter(e => e.contexts.trace.status === 'internal_error').length,
        p50Ms: 3, p95Ms: 10, p99Ms: 25, recentTraceId: group[0].contexts.trace.trace_id, private: 'private-note',
      }] : []
    })
    return Response.json({ project: 'editor', source: 'indexed', hours: +searchParams.get('hours'), routes })
  })
  const session = createBundledContext({
    release, available: tiles, onExecution: signalPerformance(scope, { sampleRate: 1 }), onFailure: signalReporter(scope),
  })
  t.after(async () => {
    session.clear()
    await sdk.close(2000)
    await server.close()
    await rm(dir, { recursive: true, force: true })
  })
  const send = (path, token, body, headers) => fetch(server.url + path, {
    method: 'POST', headers: {
      'Content-Type': 'application/json', 'X-Mosaic-Client': 'dashboard', Authorization: 'Bearer ' + token, ...headers,
    }, body: JSON.stringify(body),
  })
  const admin = async (body, token = env.MOSAIC_ADMIN) => {
    const res = await send('/operator', token, body)
    const data = await res.json()
    assert.equal(res.status, 200, JSON.stringify(data))
    return data
  }
  const select = async (sub, measured = true) => {
    const res = await send('/selection', await issue(sub), {}, {
      'X-Mosaic-Release': release, ...(measured && { 'X-Mosaic-Performance': '1' }),
    })
    assert.equal(res.status, 200)
    return res.json()
  }
  const first = await admin(write(await admin({ kind: 'read' }), canary(1)))
  assert.equal(first.signal, 'connected')
  assert.equal(await select(leo, false), null)
  assert.equal((await select(maya, false)).measurements, undefined)
  assert.equal(await select('outside'), null)
  const override = await select(maya)
  const control = await select(leo)
  assert.deepEqual(override.tiles, [tile])
  assert.deepEqual(control.tiles, [])
  assert.equal(control.user, undefined)
  assert.deepEqual(control.measurements, override.measurements)
  const [route] = control.measurements[0].routes
  assert.match(route, /^[a-f0-9]{32}$/)
  assert.doesNotMatch(JSON.stringify([override, control]), /user_290|user_118|restore-canary|pilot|subject|version|Bearer/)
  const original = Error('private-note')
  function restore(value) { if (!value) throw original; return [value] }
  const execute = dispatch(session, value => restore(value).concat('extra'), [
    { ...tile, scope: 'user', key: 's1', implementation: restore },
  ], false)
  await session.refresh(() => control)
  assert.equal(session.getSnapshot().status, 'base')
  assert.equal(inspectOverride(execute), null)
  assert.equal(observed.length, 0)
  assert.deepEqual(execute('private-input'), ['private-input', 'extra'])
  assert.throws(() => execute(), e => e === original)
  await session.refresh(() => override)
  assert.equal(session.getSnapshot().status, 'ready')
  assert.equal(inspectOverride(execute).id, tile.id)
  assert.deepEqual(execute('private-input'), ['private-input'])
  assert.throws(() => execute(), e => e === original)
  assert.deepEqual(execute('second'), ['second'])
  session.clear()
  execute('unattributed')
  await sdk.flush(2000)
  assert.equal(queries.length, 0, 'Selection and invocation never wait for a Signal read')
  const transactions = observed.filter(e => e.type === 'transaction')
  assert.equal(transactions.length, 5)
  assert.equal(new Set(transactions.map(e => e.contexts.trace.trace_id)).size, 5)
  assert.equal(observed.length, 6, 'Only the actual override failure also reports an issue')
  for (const event of transactions) {
    assert.equal(event.release, release)
    assert.equal(event.environment, 'test')
    assert.equal(event.transaction, 'mosaic/' + route)
    assert.ok(event.start_timestamp <= event.timestamp)
  }
  assert.doesNotMatch(JSON.stringify(observed), /private-input|private-note|user_290|user_118|restore-canary|pilot|unattributed/)
  const query = performance(first, 1, 168)
  assert.equal((await send('/operator', await issue(maya), query)).status, 401)
  assert.equal((await send('/operator', env.MOSAIC_ADMIN, { ...query, tile: 't_18' })).status, 400)
  assert.equal((await send('/operator', env.MOSAIC_ADMIN, { ...query, hours: 0 })).status, 400)
  assert.equal(queries.length, 0)
  const report = await admin(query, env.MOSAIC_VIEWER)
  assert.deepEqual([report.override.calls, report.override.errors, report.base.calls, report.base.errors], [3, 1, 2, 1])
  assert.equal(report.hours, 168)
  assert.equal(report.source, 'indexed')
  const link = new URL(report.override.trace)
  assert.equal(link.origin + link.pathname, 'https://signal.edgecode.dev/example/performance')
  assert.equal(link.searchParams.get('trace'), transactions[2].contexts.trace.trace_id)
  assert.equal(link.searchParams.get('op'), 'mosaic.override')
  assert.doesNotMatch(JSON.stringify([report, queries]), /private-note|user_290|user_118|restore-canary|pilot/)
  assert.ok(!JSON.stringify([report, first, queries]).includes(key))
  const second = await admin(write(first, canary(10, ['t_17', 't_18'])))
  assert.equal((await send('/operator', env.MOSAIC_ADMIN, query)).status, 409)
  const latest = await select(leo)
  const keys = latest.measurements.flatMap(m => m.routes)
  assert.equal(new Set(keys).size, 2)
  assert.ok(!keys.includes(route))
  const fresh = await admin(performance(second, 2))
  assert.equal(fresh.override, undefined)
  assert.equal(fresh.base, undefined)
  const paused = await admin(write(second, { id: 'pilot', action: 'pause' }))
  assert.equal(await select(maya), null)
  assert.equal((await admin(performance(paused, 1))).override.calls, 3)
  assert.equal((await send('/operator', env.MOSAIC_ADMIN, performance(paused, 3))).status, 400)
  const restored = await admin(write(paused, { id: 'pilot', action: 'restore', target: 1 }))
  assert.notEqual((await select(maya)).measurements[0].routes[0], route)
  assert.equal((await admin(performance(restored, 4))).override, undefined)
})

test('overlapping grants share attribution while contaminated controls and unrelated users stay out', async () => {
  const store = memoryStore()
  const signal = signalReader(sample, 'demo', 'editor', 'fixture', () => assert.fail('Unexpected telemetry'))
  const { request, selection } = createManager(sample, store, { actor: 'Test', writable: true, signal })
  let board = await request({ kind: 'read' })
  const publish = async edit => { board = await request(write(board, edit)) }
  await publish({ id: 'fix', action: 'publish', draft: {
    name: 'Recovery', plan: { rule: { kind: 'user', subject: maya }, allowed: ['t_17'] },
  } })
  const fixed = await selection(maya, true)
  assert.deepEqual((await selection(leo, true)).measurements, [])
  await publish(canary(0, ['t_17', 't_18']))
  assert.deepEqual(await selection(maya, true), fixed)
  assert.equal((await selection(leo, true)).measurements.length, 2)
  await publish(canary(100, ['t_17', 't_18']))
  const shared = await selection(maya, true)
  assert.equal(shared.tiles.length, 2)
  assert.equal(shared.measurements[0].routes.length, 2)
  assert.deepEqual(shared.measurements[0].routes, [
    ...fixed.measurements[0].routes, ...(await selection(leo, true)).measurements[0].routes,
  ])
  assert.equal(shared.measurements[1].routes.length, 1)
  assert.deepEqual((await selection(maya)).tiles, shared.tiles)
  const plain = createManager(sample, store, { actor: 'Test', writable: false })
  assert.equal((await plain.selection(maya, true)).measurements, undefined)
  await assert.rejects(plain.request(performance(board, 1)), /not configured/)
  await publish({ id: 'pilot', action: 'pause' })
  await publish({ id: 'split', action: 'publish', draft: {
    name: 'A/B', plan: { rule: { kind: 'experiment', key: 'extension-test' }, allowed: ['t_17'] },
  } })
  const sessions = await Promise.all(sample.subjects.map(s => selection(s, true)))
  assert.ok(sessions.slice(1).some(s => s.tiles.length === 0))
  assert.ok(sessions.slice(1).some(s => s.tiles.length === 1))
  assert.equal(new Set(sessions.slice(1).map(s => s.measurements[0].routes[0])).size, 1)
})

test('measurement identity survives audience changes and restarts but rotates on resume', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mosaic-attribution-'))
  const path = join(dir, 'rollouts.sqlite')
  const workspace = { ...sample, sample: false, subjects: [maya, leo] }
  const signal = signalReader(workspace, 'demo', 'editor', 'fixture', () => assert.fail('Unexpected Signal read'))
  const access = { actor: 'Test', writable: true, signal, readAudience: async () => [leo] }
  const first = openLog(path, workspace, 'editor')
  const second = openLog(path, workspace, 'editor')
  t.after(async () => {
    first.close()
    second.close()
    await rm(dir, { recursive: true, force: true })
  })
  const { request } = createManager(workspace, first.store, access)
  const { selection } = createManager(workspace, second.store, access)
  const start = await request(write(await request({ kind: 'read' }), canary(1)))
  const original = await selection(leo, true)
  assert.deepEqual(original.tiles, [])
  assert.deepEqual((await selection(maya, true)).measurements, original.measurements)
  const { digest } = await request({ kind: 'audience', expected: start.version })
  const updated = await request(write(start, { action: 'audience', digest }))
  assert.deepEqual(await selection(maya, true), { tiles: [] })
  assert.deepEqual(await selection(leo, true), original)
  const paused = await request(write(updated, { action: 'pause', id: 'pilot' }))
  assert.deepEqual(await selection(leo, true), { tiles: [], measurements: [] })
  await request(write(paused, { action: 'resume', id: 'pilot' }))
  const resumed = await selection(leo, true)
  assert.notDeepEqual(resumed.measurements, original.measurements)
  const reopened = openLog(path, workspace, 'editor')
  try {
    const manager = createManager(workspace, reopened.store, access)
    assert.deepEqual(await manager.selection(leo, true), resumed)
    assert.deepEqual(await manager.selection(maya, true), { tiles: [] })
  } finally { reopened.close() }
})

test('unexpected operations cannot suppress valid groups, and Signal links use valid presets after retention', async () => {
  const store = memoryStore()
  const signal = signalReader(sample, 'demo', 'editor', 'fixture', async url => {
    const route = new URL(url).searchParams.get('route')
    const row = { route, requests: 10, errors: 1, p50Ms: 1, p95Ms: 2, p99Ms: 3 }
    return Response.json({ project: 'editor', source: 'indexed', hours: 72, routes: [
      { route, op: 'unrelated-operation', requests: 99, private: 'private-note' },
      { ...row, op: 'mosaic.base' }, { ...row, op: 'mosaic.override', requests: 12 },
    ] })
  })
  const { request } = createManager(sample, store, { actor: 'Test', writable: true, signal })
  let board = await request({ kind: 'read' })
  for (const [edit, expected] of [
    [canary(1), [10, 12]], [canary(0), [10, undefined]], [canary(100), [undefined, 12]],
    [{ id: 'fix', action: 'publish', draft: { name: 'Fix', plan: {
      rule: { kind: 'user', subject: maya }, allowed: [tile.id],
    } } }, [undefined, 12]],
  ]) {
    board = await request(write(board, edit))
    const report = await request(performance(board, board.history[0].revision, 720))
    assert.equal(report.ignoredOperations, true)
    assert.equal(report.hours, 72)
    assert.equal(new URL((report.override ?? report.base).url).searchParams.get('hours'), '720')
    assert.deepEqual([report.base?.calls, report.override?.calls], expected)
    assert.doesNotMatch(JSON.stringify(report), /unrelated-operation|private-note/)
  }
})

test('reader pins the project, operation, route and actual window and distinguishes absent calls from errors', async () => {
  const store = memoryStore(await seededEntries())
  let reply = ({ route }) => Response.json({ project: 'editor', source: 'recent', hours: 1,
    routes: [{ route, op: 'mosaic.base', requests: 2, errors: 0, p50Ms: 0, p95Ms: 0, p99Ms: 1, recentTraceId: 'bad&trace' }] })
  const signal = signalReader(sample, 'demo', 'editor', 'fixture', async url =>
    reply(Object.fromEntries(new URL(url).searchParams)))
  const { request } = createManager(sample, store, { actor: 'Test', writable: false, signal })
  const query = performance(await request({ kind: 'read' }), 6, 720)
  const result = await request(query)
  assert.equal(result.override, undefined)
  assert.equal(result.hours, 1)
  assert.equal(result.base.errors, 0)
  assert.equal(result.base.trace, undefined)
  assert.equal(new URL(result.base.url).searchParams.get('hours'), 'live')
  for (const change of [
    { project: undefined }, { project: 'other' }, { hours: 0 }, { hours: 721 }, { source: 'unknown' }, { routes: {} },
    { row: { route: 'another' } }, { routes: Array(51).fill({}) }, { row: { requests: -4 } },
    { row: { errors: 11 } }, { row: { errors: null } }, { row: { p95Ms: 5 } },
    { row: { p50Ms: '0' } }, { row: { p50Ms: -1 } }, { duplicate: true },
  ]) {
    reply = ({ route }) => {
      const row = { route, op: 'mosaic.override', requests: 10, errors: 1, p50Ms: 1, p95Ms: 2, p99Ms: 3, ...change.row }
      return Response.json({ project: 'editor', source: 'indexed', hours: 24,
        routes: change.duplicate ? [row, row] : [row], ...change })
    }
    await assert.rejects(request(query), { status: 502 })
  }
  for (const [status, expected, message] of [
    [401, 502, /read permission/], [403, 502, /performance read access/],
    [429, 503, /rate limited/], [500, 503, /unavailable/], [504, 503, /unavailable/],
  ]) {
    reply = () => new Response('private-note', { status })
    await assert.rejects(request(query), e => e.status === expected && !e.message.includes('private-note') && message.test(e.message))
  }
  reply = () => new Response('invalid json')
  await assert.rejects(request(query), { status: 502 })
  reply = () => { throw new Error('private-note') }
  await assert.rejects(request(query), { status: 503, message: /unavailable/ })
  reply = () => { throw new DOMException('Timed out', 'TimeoutError') }
  await assert.rejects(request(query), { status: 503, message: /unavailable/ })
  assert.equal((await request({ kind: 'read' })).version, query.expected)
})
