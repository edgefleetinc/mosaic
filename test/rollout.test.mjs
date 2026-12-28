import assert from 'node:assert/strict'
import test from 'node:test'
import { createRollout, matchesRollout, rolloutBucket } from '@edgecode/mosaic/rollout'
import { createDemoSessions } from '../examples/rollouts/demo.mjs'
import catalog from '../examples/rollouts/catalog.json' with { type: 'json' }

test('Node rollout buckets match Web Crypto for UTF-8 subjects and keys', async () => {
  for (const key of ['trial', '試験', 'new\nkey']) {
    for (const subject of ['user_290', '名', 'quoted"subject', '👩🏾‍💻', 'e\u0301', 'é', 'a'.repeat(256)]) {
      const bytes = new TextEncoder().encode(JSON.stringify([key, subject]))
      const digest = await crypto.subtle.digest('SHA-256', bytes)
      const expected = Math.floor(new DataView(digest).getUint32(0) * 100 / 2 ** 32)
      assert.equal(await rolloutBucket(key, subject), expected)
    }
  }
})

test('rollout bucketing is stable across sign-ins and promotion only adds users', async () => {
  const key = 'restore-canary'
  assert.equal(await rolloutBucket(key, 'user_290'), 0)
  assert.equal(await rolloutBucket(key, 'user_118'), 7)
  const observed = new Set()
  for (let i = 0; i < 600; i++) {
    const subject = 'test-' + i
    const bucket = await rolloutBucket(key, subject)
    observed.add(bucket)
    assert.ok(Number.isInteger(bucket) && bucket >= 0 && bucket < 100)
    for (const percent of [0, 1, 10, 50, 100]) {
      assert.equal(await matchesRollout(subject, { kind: 'canary', key, percent }), bucket < percent)
    }
  }
  assert.ok(observed.size > 95)
})

test('operator previews deduplicate subjects and use the same membership as signed sessions', async () => {
  const rule = { kind: 'canary', key: 'restore-canary', percent: 1 }
  const rollout = createRollout({ rule, allowed: ['t_18'] }, catalog.tiles)
  const result = await rollout.preview(['user_290', 'user_118', 'user_290'])
  assert.deepEqual(result, { total: 2, affected: 1, mask: [true, false], added: 1, removed: 0, changed: 0 })
  const sessions = await createDemoSessions()
  await sessions.setPolicy({ percent: 1, allowed: ['t_18'] })
  assert.deepEqual((await sessions.read('maya')).tiles, [{ id: 't_18', revision: 'r_1' }])
  assert.equal(await sessions.read('leo'), null)
  for (const bad of [[], null, { percent: 10, allowed: ['unknown'] },
    { percent: 10, allowed: ['t_17', 't_17'] }, { percent: 101, allowed: ['t_17'] }]) {
    await assert.rejects(sessions.setPolicy(bad), /Unknown policy|Invalid Mosaic rollout/)
  }
  assert.equal(await sessions.read('leo'), null)
  await sessions.setPolicy({ percent: 100, allowed: [] })
  assert.equal(await sessions.read('maya'), null)
})

test('operator compares plans by exact code, captures immutable inputs and detects empty selections', async () => {
  const audience = ['user_290', 'user_118']
  const rule = { kind: 'canary', key: catalog.canaryKey, percent: 100 }
  const plan = { rule, allowed: ['t_17', 't_18'] }
  const available = structuredClone(catalog.tiles)
  const live = createRollout(plan, available)
  const same = createRollout({ rule, allowed: ['t_18', 't_17'] }, available)
  available[0].revision = 'r_2'
  const upgrade = createRollout(plan, available)
  plan.allowed.pop()
  rule.percent = 1
  const reduced = createRollout(plan, available)
  const empty = createRollout({ rule, allowed: [] }, available)
  assert.deepEqual(await live.resolve('user_118'), [{ id: 't_17', revision: 'r_1' }, { id: 't_18', revision: 'r_1' }])
  assert.throws(() => { live.tiles[0].revision = 'r_2' })
  assert.equal((await same.preview(audience, live)).changed, 0)
  assert.equal((await upgrade.preview(audience, live)).changed, 2)
  assert.deepEqual(await reduced.preview(audience, live),
    { total: 2, affected: 1, mask: [true, false], changed: 1, added: 0, removed: 1 })
  assert.equal((await empty.preview(audience, live)).removed, 2)
  assert.equal(await empty.resolve('user_290'), null)
  assert.throws(() => createRollout({ rule, allowed: 't_17' }, available))
  assert.throws(() => createRollout({ rule, allowed: ['t_17', 'missing'] }, available))
  assert.throws(() => createRollout({ rule, allowed: new Array(1) }, available))
  assert.throws(() => createRollout(plan, [available[0], available[0]]))
  assert.throws(() => createRollout(plan, [{ id: 't_17', revision: 'bad revision' }]))
  await assert.rejects(live.resolve(''))
  await assert.rejects(live.preview(['  ']))
})

test('only exact subjects match a hotfix and invalid cohorts fail before selection', async () => {
  assert.ok(await matchesRollout('u1', { kind: 'user', subject: 'u1' }))
  assert.equal(await matchesRollout('U1', { kind: 'user', subject: 'u1' }), false)
  assert.equal(await matchesRollout('u1', null), false)
  await assert.rejects(rolloutBucket('', 'user'))
  await assert.rejects(matchesRollout('', { kind: 'user', subject: '' }))
  await assert.rejects(matchesRollout('user', { kind: 'experiment', key: '' }))
  await assert.rejects(matchesRollout('user', { kind: 'unknown', percent: 99 }))
  for (const percent of [-1, 0.2, 101, '10', undefined, NaN]) {
    await assert.rejects(matchesRollout('user', { kind: 'canary', key: 'release', percent }))
  }
})

test('two signed sessions progress through hotfix, canary, rollback and a fixed experiment', async () => {
  const demo = await createDemoSessions()
  const assigned = () => Promise.all(['maya', 'leo'].map(async role => !!await demo.read(role)))
  for (const [policy, expected] of [
    ['off', [false, false]], ['hotfix', [true, false]], ['off', [false, false]],
    [{ percent: 1, allowed: ['t_17'] }, [true, false]],
    [{ percent: 10, allowed: ['t_17'] }, [true, true]],
    [{ percent: 100, allowed: ['t_17'] }, [true, true]],
    ['off', [false, false]], ['split', [true, false]],
  ]) {
    await demo.setPolicy(policy)
    assert.deepEqual(await assigned(), expected)
  }
  await demo.signOut()
  assert.deepEqual(await assigned(), [true, false])
  await assert.rejects(demo.setPolicy('unknown'), /Unknown policy/)
  assert.deepEqual(await assigned(), [true, false])
})
