import assert from 'node:assert/strict'
import test from 'node:test'
import { bindContext, dispatch, inspectOverride } from '@edgecode/mosaic'
import { createBundledContext, readSelection } from '@edgecode/mosaic/bundled'
import { handleMosaicSelection } from '@edgecode/mosaic/electron'

const release = 'fixture@7'
const user = { id: 't_user', revision: 'r1' }
const org = { id: 't_org', revision: 'r2' }
const grant = (changes = {}) => ({
  user: 'u7', org: 'o2', release, expiresAt: Date.now() + 60000, tiles: [user, org], ...changes,
})
function setup(t, options = {}) {
  const context = createBundledContext({ release, ...options })
  t.after(() => context.clear())
  const read = dispatch(context, () => 'base', [
    { ...user, scope: 'user', key: 'u7', implementation: () => 'user' },
    { ...org, scope: 'org', key: 'o2', implementation: () => 'org' },
  ])
  return { context, read }
}

test('session grants narrow an alias to exact tile IDs and revisions', async t => {
  const { context, read } = setup(t)
  assert.equal(read(), 'base')
  const sibling = dispatch(context, () => 'stable', [
    { ...user, id: 't_other', scope: 'user', key: 'u7', implementation: () => 'unexpected' },
  ])
  for (const [selection, result] of [
    [grant(), 'user'],
    [grant({ user: 'u8' }), 'org'],
    [grant({ tiles: [org] }), 'org'],
    [grant({ tiles: [{ ...user, revision: 'r0' }] }), 'base'],
    [grant({ user: 'u8', org: 'o3' }), 'base'],
    [null, 'base'],
  ]) {
    await context.refresh(() => selection)
    assert.equal(read(), result)
    assert.equal(sibling(), 'stable')
  }
})

test('two views of the same compiled export use independent, live contexts', async t => {
  const { context, read } = setup(t)
  const other = setup(t).context
  const control = bindContext(read, other)
  assert.throws(() => bindContext(() => {}, other), /public Mosaic/)
  await Promise.all([context.refresh(() => grant()), other.refresh(() => grant({ tiles: [org] }))])
  assert.deepEqual([read(), control(), read()], ['user', 'org', 'user'])
  assert.deepEqual(inspectOverride(read), { ...user, scope: 'user' })
  assert.deepEqual(inspectOverride(control), { ...org, scope: 'org' })
  assert.ok(Object.isFrozen(inspectOverride(control)))
  assert.equal(inspectOverride(() => { throw Error('should stay idle') }), null)
  context.clear()
  assert.deepEqual([read(), control()], ['base', 'org'])
  assert.equal(inspectOverride(read), null)
  assert.deepEqual(inspectOverride(control), { ...org, scope: 'org' })
})

test('login, logout and account switches clear immediately and discard stale responses', async t => {
  const { context, read } = setup(t)
  const states = []
  const unsubscribe = context.subscribe(() => states.push([context.getSnapshot().status, read()]))
  await context.refresh(() => grant())
  let signal, finish
  const slow = context.refresh(s => {
    signal = s
    return new Promise(resolve => { finish = resolve })
  })
  assert.equal(read(), 'base')
  await context.refresh(() => grant({ tiles: [org] }))
  assert.ok(signal.aborted)
  await slow
  finish(grant())
  await Promise.resolve()
  assert.equal(read(), 'org')
  const pending = context.refresh(() => Promise.resolve(grant()))
  context.clear()
  await pending
  assert.equal(read(), 'base')
  unsubscribe()
  await context.refresh(() => null)
  assert.deepEqual(states, [
    ['loading', 'base'], ['ready', 'user'], ['loading', 'base'], ['loading', 'base'],
    ['ready', 'org'], ['loading', 'base'], ['base', 'base'],
  ])
})

test('offline, malformed, expired, missing and stale grants fall back with bounded Signal tags', async t => {
  const events = []
  const { context, read } = setup(t, {
    available: [user, org], onFailure(tags) { events.push(tags); throw Error('telemetry offline') },
  })
  const failures = [
    () => { throw Error('secret server details') },
    async () => { throw Error('offline') },
    () => ({}),
    () => grant({ release: 'other' }),
    () => grant({ expiresAt: Date.now() - 1 }),
    () => grant({ expiresAt: 'never' }),
    () => grant({ user: 7 }),
    () => grant({ user: undefined, org: undefined }),
    () => grant({ tiles: [user, user] }),
    () => grant({ tiles: [user, { ...org, revision: 'old' }] }),
    () => grant({ tiles: [{ ...user, id: 'invalid id' }] }),
    () => grant({ tiles: [] }),
  ]
  for (const bad of failures) {
    await context.refresh(() => grant())
    await context.refresh(bad)
    assert.equal(context.getSnapshot().status, 'fallback')
    assert.equal(read(), 'base')
  }
  assert.deepEqual(events, failures.map(() => ({ 'mosaic.phase': 'resolve', 'mosaic.outcome': 'fallback' })))
})

test('expiry and timeout remove the selection even when a loader ignores cancellation', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  const { context, read } = setup(t, { timeout: 10 })
  await context.refresh(() => grant({ expiresAt: Date.now() + 30 }))
  assert.equal(read(), 'user')
  t.mock.timers.tick(30)
  assert.equal(context.getSnapshot().status, 'expired')
  assert.equal(read(), 'base')
  let signal
  const pending = context.refresh(s => { signal = s; return new Promise(() => {}) })
  t.mock.timers.tick(10)
  await pending
  assert.ok(signal.aborted)
  assert.equal(context.getSnapshot().status, 'fallback')
  assert.equal(read(), 'base')
})

test('renderer receives a frozen allowlisted copy and cannot supply identity', async () => {
  const original = grant({ secret: 'not-serialized', tiles: [{ ...user, subject: 'not-serialized' }] })
  const copy = readSelection(original, release)
  original.tiles[0].revision = 'changed'
  assert.equal(copy.tiles[0].revision, 'r1')
  assert.ok(Object.isFrozen(copy) && Object.isFrozen(copy.tiles) && Object.isFrozen(copy.tiles[0]))
  assert.doesNotMatch(JSON.stringify(copy), /not-serialized/)
  const url = 'file:///example/index.html'
  const handlers = new Map()
  const mainFrame = { url }
  const contents = {
    mainFrame, isDestroyed: () => false,
    ipc: {
      handle: (key, handler) => handlers.set(key, handler),
      removeHandler: key => handlers.delete(key),
    },
  }
  let requests = 0
  const dispose = handleMosaicSelection(contents, {
    url, release,
    resolve: () => { requests++; return copy },
  })
  const invoke = handlers.get('mosaic:selection')
  const event = { sender: contents, senderFrame: mainFrame }
  await assert.rejects(invoke(event, 'u7'), /denied/)
  await assert.rejects(invoke({ ...event, senderFrame: { url } }), /denied/)
  await assert.rejects(invoke({ ...event, senderFrame: null }), /denied/)
  await assert.rejects(invoke({ ...event, sender: {} }), /denied/)
  assert.equal(requests, 0)
  assert.deepEqual(await invoke(event), copy)
  const moved = invoke(event)
  mainFrame.url = 'file:///example/other.html'
  await assert.rejects(moved, /unavailable/)
  await assert.rejects(invoke(event), /denied/)
  dispose()
  assert.equal(handlers.size, 0)
  mainFrame.url = url
  handleMosaicSelection(contents, {
    url, release, resolve() { throw new Error('private server details') },
  })
  await assert.rejects(handlers.get('mosaic:selection')(event), { message: 'Mosaic selection unavailable' })
})

test('measurement hints are bounded, copied and independent of grants, logout and expiry', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  const key = 'a'.repeat(32)
  const hint = { ...user, routes: [key], subject: 'private' }
  const measurements = [hint]
  const copy = readSelection(grant({ measurements }), release)
  assert.deepEqual(copy.measurements, [{ ...user, routes: [key] }])
  assert.ok(Object.isFrozen(copy.measurements[0].routes))
  assert.ok(Object.isFrozen(copy.measurements[0]))
  assert.ok(Object.isFrozen(copy.measurements))
  for (const hints of [[null], [{ ...hint, routes: ['bad'] }], [{ ...hint, routes: [] }], [hint, hint],
    [{ ...hint, routes: [key, key] }], Array(65).fill(hint)]) {
    const valid = readSelection(grant({ measurements: hints }), release)
    assert.deepEqual(valid.tiles, [user, org])
    assert.equal(valid.measurements, undefined)
  }
  const events = []
  const { context, read } = setup(t, {
    onExecution(e) { events.push(e); throw Error('offline') },
  })
  const base = { release, expiresAt: Date.now() + 100, tiles: [], measurements }
  assert.throws(() => readSelection({ ...base, user: 'u7' }, release), /Invalid/)
  await context.refresh(() => base)
  assert.equal(read(), 'base')
  assert.equal(events[0].arm, 'base')
  t.mock.timers.tick(100)
  assert.equal(read(), 'base')
  assert.equal(events.length, 1)
  await context.refresh(() => grant({ measurements, user: 'typo' }))
  assert.equal(read(), 'org')
  await context.refresh(() => grant({ measurements, user: 'typo', org: undefined }))
  assert.equal(read(), 'base')
  await context.refresh(() => grant({ measurements: [{ ...hint, revision: 'r0' }] }))
  assert.equal(read(), 'user')
  assert.equal(events.length, 1, 'An alias or revision mismatch never becomes an attributed baseline')
  await context.refresh(() => grant({ measurements }))
  const component = dispatch(context, () => null, [{ ...user, scope: 'user', key: 'u7', implementation: () => null }], true)
  component({})
  inspectOverride(read)
  assert.equal(events.length, 1)
  const swap = dispatch(context, () => 'base', [{
    ...user, scope: 'user', key: 'u7', implementation() { context.clear(); return 7 },
  }])
  assert.equal(swap(), 7)
  assert.equal(events[1].arm, 'override')
  assert.deepEqual(events[1].routes, [key])
  assert.equal(read(), 'base')
  assert.equal(events.length, 2)
})
