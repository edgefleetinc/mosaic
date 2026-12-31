import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { get } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { dashboardFixture } from './dashboard-fixture.mjs'
import { createRollout } from '@edgecode/mosaic/rollout'
import { readSelection } from '@edgecode/mosaic/bundled'
import { createManager, prepareSamplePreview, workspace } from '../dashboard/engine.ts'
import { memoryStore, sample, seededEntries, sampleSignal } from '../dashboard/sample.ts'
import { openLog } from '../dashboard/server/log.ts'
import { start } from '../dashboard/server/main.ts'
import { signalReader } from '../dashboard/server/signal.ts'

const operator = { actor: 'Lena', writable: true }
const [maya, leo] = sample.subjects
const hotfix = { id: 'repair', action: 'publish', draft: {
  name: 'Skip the damaged file', plan: { rule: { kind: 'user', subject: maya }, allowed: ['t_17'] },
} }
const canary = (percent, ...allowed) => ({ id: 'pilot', action: 'publish', draft: {
  name: 'Early startup', plan: { rule: { kind: 'canary', key: 'restore-canary', percent }, allowed },
} })
const write = (state, edit, reason = 'Measure startup') => ({ kind: 'write', write: {
  expected: state.version, operation: crypto.randomUUID(), reason, edit,
} })
const preview = (state, edit) => ({ kind: 'preview', expected: state.version, edit })
const read = { kind: 'read' }

async function temp(t) {
  const path = await mkdtemp(join(tmpdir(), 'mosaic-board-'))
  t.after(() => rm(path, { recursive: true, force: true }))
  return path
}

test('instant sandbox projections agree with the reviewed assignments without writing a revision', async () => {
  const { request } = createManager(sample, memoryStore(await seededEntries()), operator)
  const board = await request(read)
  const before = structuredClone(board)
  const project = await prepareSamplePreview(board, 'restore-canary')
  for (const allowed of [['t_17'], ['t_18'], ['t_17', 't_18']]) {
    for (let percent = 0; percent <= 100; percent++) {
      const edit = { ...canary(percent, ...allowed), id: 'startup' }
      assert.deepEqual(project(edit), await request(preview(board, edit)))
    }
  }
  const experiment = { ...canary(1, 't_18'), id: 'experiment' }
  experiment.draft.plan.rule = { kind: 'experiment', key: 'new-test' }
  const testSplit = await prepareSamplePreview(board, 'new-test')
  assert.deepEqual(testSplit(experiment), await request(preview(board, experiment)))
  assert.throws(() => project(experiment), /Unexpected preview rule/)
  const fix = await prepareSamplePreview(board)
  assert.deepEqual(fix(hotfix), await request(preview(board, hotfix)))
  const unknown = structuredClone(hotfix)
  unknown.draft.plan.rule.subject = 'not-eligible'
  assert.throws(() => fix(unknown), /eligible/)
  assert.deepEqual(board, before)
  assert.deepEqual(await request(read), before)

  const privateManager = createManager({ ...sample, sample: false }, memoryStore(await seededEntries()), operator)
  const privateBoard = await privateManager.request(read)
  assert.ok(privateBoard.items.every(item => !('matches' in item)))
  assert.throws(() => prepareSamplePreview(privateBoard, 'restore-canary'), /synthetic/)
})

test('overlapping grants survive pause, rollback only changes its own rollout, and controls stay explainable', async () => {
  const { request, grants } = createManager(sample, memoryStore(), operator)
  let board = await request(read)
  const add = async edit => { board = await request(write(board, edit)) }
  await add(hotfix)
  await add(canary(10, 't_17'))
  assert.equal(board.coverage.reach, 10)
  assert.equal(board.coverage.multiple, 1)
  assert.deepEqual(board.history[0].impact, { added: 9, removed: 0, changed: 0 })
  const draft = canary(10, 't_17', 't_18')
  const change = await request(preview(board, draft))
  assert.deepEqual(change.impact, { added: 0, removed: 0, changed: 10 })
  assert.equal(change.changes.filter(c => c === 'changed').length, 10)
  assert.equal((await request(read)).version, board.version)
  const inspect = { kind: 'account', subject: maya, expected: board.version }
  assert.deepEqual((await request(inspect)).grants, [{ id: 't_17', sources: ['repair', 'pilot'] }])
  assert.equal((await request({ ...inspect, edit: draft })).grants.length, 2)
  await add(draft)
  await add({ action: 'pause', id: 'pilot' })
  assert.deepEqual(board.history[0].impact, { added: 0, removed: 9, changed: 1 })
  assert.deepEqual(await grants(maya), [{ id: 't_17', revision: 'r_1' }])
  assert.deepEqual(await grants(leo), [])
  await add({ action: 'resume', id: 'pilot' })
  await add({ action: 'restore', id: 'pilot', target: 2 })
  assert.equal(board.coverage.reach, 10)
  assert.equal(board.history[0].target, 2)
  assert.equal(board.history[0].actor, 'Lena')
  assert.equal(board.history[0].impact.changed, 10)
  await assert.rejects(request(write(board, { action: 'restore', id: 'pilot', target: 1 })), /earlier revision/)
  await add({ action: 'pause', id: 'pilot' })
  await add({ action: 'archive', id: 'pilot' })
  await add({ action: 'restore', id: 'pilot', target: 3 })
  assert.equal((await grants(leo)).length, 2)
  assert.equal(board.items.find(row => row.rollout.id === 'repair').rollout.status, 'live')
})

test('all strategies use the SDK matcher, flag A/B contamination, and agree with exact per-account selection', async () => {
  const { request, grants } = createManager(sample, memoryStore(await seededEntries()), operator)
  let board = await request(read)
  const experiment = board.items.find(row => row.rollout.id === 'extensions')
  assert.equal(experiment.audience.controlOverrides, 0)
  const proposed = { ...canary(100, 't_18'), id: 'another' }
  const warning = await request(preview(board, proposed))
  board = await request(write(board, proposed))
  const split = board.items.find(row => row.rollout.id === 'extensions')
  const plan = createRollout(split.rollout.plan, sample.tiles)
  const arm = (await plan.preview(sample.subjects)).mask
  assert.equal(split.audience.controlOverrides, arm.filter(b => !b).length)
  assert.deepEqual(warning.experiments, [{ name: experiment.rollout.name, affected: split.audience.controlOverrides, previous: 0 }])
  const accounts = await Promise.all(sample.subjects.map(subject =>
    request({ kind: 'account', subject, expected: board.version })))
  for (const [i, account] of accounts.entries()) {
    assert.equal(account.experiments[0].arm, arm[i] ? 'B' : 'A')
    assert.deepEqual((await grants(account.subject)).map(t => t.id), account.grants.map(t => t.id))
    assert.equal(account.grants.filter(t => t.id === 't_18').length, 1)
  }
  assert.equal(accounts.filter(a => a.grants.length).length, board.coverage.reach)
  assert.deepEqual(await grants('unknown'), [])
  const { added, changed } = board.history[0].impact
  assert.ok(added + changed > 0)
  assert.deepEqual((await request(preview(board, { action: 'pause', id: 'another' }))).impact,
    { added: 0, removed: added, changed })
  board = await request(write(board, { action: 'pause', id: 'another' }))
  const [a, b] = sample.subjects.filter((_, i) => !arm[i])
  const override = subject => ({ ...hotfix, draft: {
    ...hotfix.draft, plan: { rule: { kind: 'user', subject }, allowed: ['t_18'] },
  } })
  board = await request(write(board, override(a)))
  assert.deepEqual((await request(preview(board, override(b)))).experiments,
    [{ name: experiment.rollout.name, affected: 1, previous: 1 }])
  assert.deepEqual((await request(preview(board, { action: 'pause', id: 'maya' }))).experiments, [])
})

test('restore only offers drafts compatible with the published assignment key', async () => {
  const { request } = createManager(sample, memoryStore(), operator)
  const old = await request(write(await request(read), { ...hotfix, action: 'save', id: 'pilot' }))
  const saved = await request(write(old, { ...canary(1, 't_17'), action: 'save' }))
  const live = await request(write(saved, canary(10, 't_17')))
  await assert.rejects(request(preview(live, { action: 'restore', id: 'pilot', target: 1 })), /compatible strategy/)
  const next = await request(write(live, { action: 'restore', id: 'pilot', target: 2 }))
  assert.equal(next.items[0].rollout.status, 'draft')
  assert.equal(next.coverage.reach, 0)
  assert.equal((await request(write(next, canary(5, 't_17')))).items[0].rollout.status, 'live')
})

test('the first and last of 64 tiles stay independent across all 64 live rules', async () => {
  const tiles = Array.from({ length: 64 }, (_, i) => ({ ...sample.tiles[0], name: 'function' + i, id: 'id_' + i }))
  const config = workspace({ ...sample, subjects: [maya, leo], tiles, sample: false })
  const { request, grants } = createManager(config, memoryStore(), operator)
  let board = await request(read)
  for (const tile of tiles) {
    const edit = { ...hotfix, id: tile.id, draft: { name: tile.name, plan: {
      rule: { kind: 'user', subject: maya }, allowed: [tile.id],
    } } }
    board = await request(write(board, edit))
  }
  assert.deepEqual(board.coverage, { total: 2, reach: 1, multiple: 1, perTile: tiles.map(() => 1) })
  assert.deepEqual((await grants(maya)).map(t => t.id), tiles.map(t => t.id))
  assert.deepEqual(await grants(leo), [])
  await assert.rejects(request(preview(board, canary(1, tiles[0].id))), /64 open rollouts/)
  board = await request(write(board, { action: 'pause', id: tiles.at(-1).id }))
  assert.equal(board.history[0].impact.changed, 1)
  assert.equal(board.coverage.perTile[0], 1)
  assert.equal(board.coverage.perTile.at(-1), 0)
  assert.equal((await grants(maya)).length, 63)
  assert.throws(() => workspace({ ...config, tiles: [...tiles, sample.tiles[0]] }), /64 catalog tiles/)
})

test('drafts grant nothing, invalid writes fail closed, published assignment keys stay fixed, and viewer cannot write', async () => {
  const store = memoryStore()
  const { request, grants } = createManager(sample, store, operator)
  const viewer = createManager(sample, store, { actor: 'Alex', writable: false })
  const blank = await request(read)
  const saved = await request(write(blank, { ...canary(5, 't_17'), action: 'save' }))
  assert.deepEqual(await grants(maya), [])
  const board = await request(write(saved, canary(5, 't_17')))
  assert.equal((await viewer.request(read)).writable, false)
  await assert.rejects(viewer.request(write(board, hotfix)), { status: 403 })
  await assert.rejects(request(preview(blank, hotfix)), { status: 409 })
  await assert.rejects(request(write(board, hotfix, ' ')), /Reason/)
  await assert.rejects(request({ kind: 'account', expected: board.version, subject: 'unknown' }), /eligible/)
  for (const bad of [
    { id: 'absent', action: 'pause' }, { id: 'pilot', action: 'archive' }, null,
    { ...canary(10, 't_17'), action: 'save' }, { ...hotfix, id: 'pilot' },
    { ...canary(10, 't_17'), draft: { name: 'Renamed', plan: { rule: { kind: 'canary', key: 'different', percent: 5 }, allowed: ['t_17'] } } },
    { ...hotfix, draft: { name: 'Typos', plan: { rule: { kind: 'user', subject: 'unknown' }, allowed: ['t_18'] } } },
    canary(101, 't_17'), canary(1), canary(2, 'unknown'), canary(3, 't_17', 't_17'),
  ]) await assert.rejects(request(write(board, bad)))
  assert.equal((await request(read)).version, board.version)
  assert.throws(() => workspace({ ...sample, tiles: [...sample.tiles, sample.tiles[0]] }), /Duplicate/)
  assert.equal(workspace({ ...sample, subjects: [maya, leo, maya] }).subjects.length, 2)
})

test('two SQLite connections enforce one compare-and-swap, idempotent retry and release binding across restarts', async t => {
  const path = join(await temp(t), 'scope.sqlite')
  const first = openLog(path, sample, 'editor')
  const second = openLog(path, sample, 'editor')
  const one = createManager(sample, first.store, operator).request
  const two = createManager(sample, second.store, operator).request
  const base = await one(read)
  const changes = [write(base, canary(100, 't_17')), write(base, hotfix)]
  const results = await Promise.allSettled([one(changes[0]), two(changes[1])])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  assert.equal(results.find(r => r.status === 'rejected').reason.status, 409)
  const win = changes[results.findIndex(r => r.status === 'fulfilled')]
  const retried = await one(win)
  assert.equal(retried.history.length, 1)
  await assert.rejects(two({ kind: 'write', write: { ...win.write, reason: 'Different reason' } }), { status: 409 })
  const { grants } = createManager(sample, second.store, operator)
  assert.deepEqual(await grants(maya), [{ id: 't_17', revision: 'r_1' }])
  const paused = await one(write(retried, { id: win.write.edit.id, action: 'pause' }))
  assert.deepEqual(await grants(maya), [])
  const resumed = await one(write(paused, { id: win.write.edit.id, action: 'resume' }))
  assert.deepEqual(await grants(maya), [{ id: 't_17', revision: 'r_1' }])
  first.close()
  second.close()
  assert.throws(() => openLog(path, { ...sample, release: 'editor@2' }, 'editor'), /different release/)
  assert.throws(() => openLog(path, sample, 'other issuer'), /different release/)
  const next = openLog(path, sample, 'editor')
  const board = await createManager(sample, next.store, operator).request(read)
  assert.deepEqual(board, resumed)
  next.close()
  // A partial backup must never silently enroll a new audience.
  const partial = new DatabaseSync(path)
  partial.exec('DELETE FROM audience')
  partial.close()
  assert.throws(() => openLog(path, sample, 'editor'), /Missing approved audience/)
})

test('Signal pins issue, event, environment, release and exact tile, and never returns raw telemetry', async () => {
  const event = { eventId: 'event-17', environment: sample.environment, release: sample.release,
    tags: { component: 'mosaic.t_17.r_1.', service: 'mosaic.render.fallback', other: 'sensitive' },
    message: 'sensitive' }
  let data = { issue: { id: 'WEB-7', occurrence: event } }
  const signal = signalReader(sample, 'example', 'web', 'fixture', async (url, opts) => {
    assert.equal(url, 'https://signal.edgecode.dev/api/cli/example/web/issues/WEB-7?eventId=event-17')
    assert.equal(opts.redirect, 'error')
    assert.equal(opts.headers.Authorization, 'Bearer fixture')
    return Response.json({ project: 'web', ...data })
  })
  const request = createManager(sample, memoryStore(), { ...operator, signal }).request
  const query = { kind: 'signal', issue: 'WEB-7', event: 'event-17' }
  assert.deepEqual(await request(query), { tile: 't_17', revision: 'r_1', phase: 'render', outcome: 'fallback', issue: query.issue, event: query.event })
  for (const project of [undefined, 'another']) {
    data = { project, issue: { id: query.issue, occurrence: event } }
    await assert.rejects(request(query), { status: 502 })
  }
  for (const mismatch of [{ release: 'other' }, { eventId: 'latest' }, { environment: 'other' },
    { tags: { ...event.tags, component: 'mosaic.t_17.stale.' } }, { tags: {} }]) {
    data = { issue: { id: query.issue, occurrence: { ...event, ...mismatch } } }
    await assert.rejects(request(query), { status: 422 })
  }
  data = { issue: { id: query.issue, latest: event } }
  await assert.rejects(request(query), { status: 422 })
  await assert.rejects(request({ ...query, event: '' }))
  assert.equal((await sampleSignal.lookup('EDITOR-42', 'demo-event-17')).tile, 't_17')
})

test('real operator API and verified JWT refresh apply a one-user fix and revoke it on the original token', async t => {
  const dir = await temp(t)
  const { file, env, issue } = await dashboardFixture(dir)
  await assert.rejects(start(file, 0, {}), /operator token/)
  const server = await start(file, 0, env)
  t.after(() => server.close())
  const localhost = await new Promise((resolve, reject) => {
    get(server.url + '/dashboard/', { headers: { host: 'localhost:' + new URL(server.url).port } }, res => {
      let message = ''
      res.on('data', chunk => { message += chunk })
      res.on('end', () => resolve({ status: res.statusCode, message }))
    }).on('error', reject)
  })
  assert.equal(localhost.status, 403)
  assert.ok(localhost.message.includes(server.url + '/dashboard/'))
  const send = (path, token, body, headers = {}) => fetch(server.url + path, {
    method: 'POST', headers: {
      'Content-Type': 'application/json', Authorization: 'Bearer ' + token, 'X-Mosaic-Client': 'dashboard', ...headers,
    }, body: JSON.stringify(body),
  })
  const admin = (body, token = env.MOSAIC_ADMIN, headers) => send('/operator', token, body, headers)
  const select = (token, release = sample.release) => send('/selection', token, {}, { 'X-Mosaic-Release': release })
  const signed = await issue(maya)
  const control = await issue(leo)
  assert.equal((await admin(read, signed)).status, 401)
  assert.equal((await admin(read, env.MOSAIC_ADMIN, { Origin: 'https://other.example.test' })).status, 403)
  assert.equal((await select(env.MOSAIC_ADMIN)).status, 401)
  assert.equal((await select(signed, 'editor@2')).status, 409)
  assert.equal(await (await select(signed)).json(), null)
  const first = await (await admin(read)).json()
  assert.doesNotMatch(JSON.stringify(first), /user_290|user_118|subjects|samples|MOSAIC_ADMIN/)
  const repair = write(first, hotfix)
  assert.equal((await admin(repair, env.MOSAIC_VIEWER)).status, 403)
  const report = await (await admin(preview(first, hotfix))).json()
  assert.equal(report.coverage.reach, 1)
  assert.equal(report.matches, undefined)
  assert.equal(report.changes, undefined)
  const next = await (await admin(repair)).json()
  const response = await select(signed)
  assert.match(response.headers.get('cache-control'), /private, no-store/)
  const selection = readSelection(await response.json(), sample.release)
  assert.deepEqual(selection.tiles, [{ id: 't_17', revision: 'r_1' }])
  assert.doesNotMatch(JSON.stringify(selection), /user_290|user_118|reason|version|subject|scope/)
  assert.equal(await (await select(control)).json(), null)
  assert.equal(await (await select(await issue('other'))).json(), null)
  assert.equal((await admin(write(first, canary(100, 't_18')))).status, 409)
  const pause = write(next, { action: 'pause', id: hotfix.id })
  assert.equal((await admin(pause)).status, 200)
  assert.equal(await (await select(signed)).json(), null)
  assert.equal((await admin({ kind: 'read', padding: '0'.repeat(17000) })).status, 413)
})

test('audience changes require operator review and update selections atomically across connections', async t => {
  const dir = await temp(t)
  const { file, env, issue, config } = await dashboardFixture(dir)
  const path = join(dir, config.subjects)
  const audience = list => writeFile(path, JSON.stringify(list))
  const open = async () => {
    const server = await start(file, 0, env)
    t.after(() => server.close())
    return server.url
  }
  const one = await open()
  const post = (base, data, token = env.MOSAIC_ADMIN) => fetch(base + '/operator', {
    method: 'POST', body: JSON.stringify(data),
    headers: { 'Content-Type': 'application/json', 'X-Mosaic-Client': 'dashboard', Authorization: 'Bearer ' + token },
  })
  const admin = async (base, data) => {
    const res = await post(base, data)
    const board = await res.json()
    assert.equal(res.status, 200, board.error)
    return board
  }
  const selection = async (base, token) => {
    const res = await fetch(base + '/selection', {
      method: 'POST', headers: { 'X-Mosaic-Release': sample.release, Authorization: 'Bearer ' + token },
    })
    assert.equal(res.status, 200)
    return (await res.json())?.tiles.map(t => t.id) ?? []
  }
  const previewList = ({ version }) => ({ kind: 'audience', expected: version })
  const approve = (board, { digest }) => write(board, { action: 'audience', digest }, 'Approved enrollment change')
  const visitor = 'new-account'
  const [target, newcomer, control] = await Promise.all([maya, visitor, leo].map(issue))
  const pilot = await admin(one, write(await admin(one, read), canary(100, 't_18')))
  const board = await admin(one, write(pilot, hotfix))
  assert.equal(board.canUpdateAudience, true)
  assert.equal((await (await post(one, read, env.MOSAIC_VIEWER)).json()).canUpdateAudience, false)
  assert.equal((await post(one, previewList(board), env.MOSAIC_VIEWER)).status, 403)
  assert.deepEqual(await selection(one, target), ['t_17', 't_18'])
  assert.deepEqual(await selection(one, newcomer), [])
  await audience([leo, visitor, visitor])
  const two = await open()
  // A new process reopens the approved snapshot even if the file was replaced.
  assert.deepEqual(await admin(two, read), board)
  assert.deepEqual(await selection(two, target), ['t_17', 't_18'])
  assert.deepEqual(await selection(two, newcomer), [])
  const change = await admin(one, previewList(board))
  assert.deepEqual([change.joined, change.left, change.total], [1, 1, 2])
  assert.deepEqual(change.impact, { added: 1, removed: 1, changed: 0 })
  assert.deepEqual(change.coverage.perTile, [0, 2])
  assert.deepEqual(change.hotfixes, [{ name: hotfix.draft.name, eligible: false }])
  assert.doesNotMatch(JSON.stringify(change), /new-account|user_118|user_290/)
  const request = approve(board, change)
  assert.equal((await post(two, request, env.MOSAIC_VIEWER)).status, 403)
  await audience([leo, 'different-account'])
  assert.equal((await post(two, request)).status, 409)
  await writeFile(path, '[')
  const malformed = await post(one, previewList(board))
  assert.equal(malformed.status, 400)
  assert.match((await malformed.json()).error, /audience file/)
  await audience([])
  assert.equal((await post(one, previewList(board))).status, 400)
  assert.deepEqual(await admin(one, read), board)
  await audience([leo, visitor])
  const after = await admin(two, request)
  assert.equal(after.history.length, 3)
  const [event] = after.history
  assert.equal(event.action, 'audience')
  assert.equal(event.reach, 2)
  assert.deepEqual(event.impact, change.impact)
  assert.deepEqual([event.joined, event.left, event.total], [1, 1, 2])
  assert.doesNotMatch(JSON.stringify(after), /new-account|user_118/)
  assert.deepEqual(after.coverage, change.coverage)
  assert.deepEqual(await selection(one, target), [])
  assert.deepEqual(await selection(one, newcomer), ['t_18'])
  assert.deepEqual(await selection(one, control), ['t_18'])
  assert.equal((await post(one, previewList(board))).status, 409)
  assert.equal((await post(one, write(board, canary(0, 't_18')))).status, 409)
  await audience([visitor, leo])
  assert.deepEqual(await admin(one, request), after)
  const same = await admin(one, previewList(after))
  assert.deepEqual([same.joined, same.left], [0, 0])
  assert.equal((await post(one, approve(after, same))).status, 400)
  const paused = await admin(one, write(after, { action: 'pause', id: 'repair' }))
  assert.equal((await post(two, write(paused, { action: 'resume', id: 'repair' }))).status, 400)
  assert.equal((await post(two, write(paused, { action: 'restore', id: 'repair', target: 2 }))).status, 400)
  await audience([maya, leo, visitor])
  const updated = await admin(two, approve(paused, await admin(two, previewList(paused))))
  assert.deepEqual(await selection(one, target), ['t_18'])
  const restored = await admin(one, write(updated, { action: 'restore', id: 'repair', target: 2 }))
  assert.deepEqual(await selection(two, target), ['t_17', 't_18'])
  assert.deepEqual(await selection(two, control), ['t_18'])
  assert.equal(restored.history.length, 6)
  assert.deepEqual(restored.history[3], event)
})

test('audience previews warn when affected controls change, including equal-count swaps', async t => {
  const plan = { rule: { kind: 'experiment', key: 'extension-test' }, allowed: ['t_18'] }
  const { mask } = await createRollout(plan, sample.tiles).preview(sample.subjects)
  const [a, otherA] = sample.subjects.filter((_, i) => !mask[i])
  const [b, otherB] = sample.subjects.filter((_, i) => mask[i])
  const config = workspace({ ...sample, sample: false, subjects: [a, b] })
  const log = openLog(join(await temp(t), 'audience.sqlite'), config, 'test')
  t.after(() => log.close())
  let candidates = [a, otherB]
  const { request } = createManager(config, log.store, { ...operator, readAudience: async () => candidates })
  const pilot = await request(write(await request(read), canary(100, 't_18')))
  const board = await request(write(pilot, { id: 'test', action: 'publish', draft: { name: 'Extension A/B', plan } }))
  const warnings = async () => (await request({ kind: 'audience', expected: board.version })).experiments
  assert.deepEqual(await warnings(), [])
  candidates = [otherA, b]
  assert.deepEqual(await warnings(), [{ name: 'Extension A/B', previous: 1, affected: 1 }])
  candidates = [a, b, otherA]
  assert.deepEqual(await warnings(), [{ name: 'Extension A/B', previous: 1, affected: 2 }])
  candidates = [b, otherB]
  assert.deepEqual(await warnings(), [])
  const change = await request({ kind: 'audience', expected: board.version })
  await request(write(board, { action: 'audience', digest: change.digest }))
  // A store without SQLite's live-selection optimization uses the same approved snapshot.
  const reader = createManager(config, { read: log.store.read, append: log.store.append }, operator)
  assert.deepEqual(await reader.grants(a), [])
  assert.deepEqual(await reader.grants(otherB), [{ id: 't_18', revision: 'r_1' }])
})
