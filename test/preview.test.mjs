import { spawnSync } from 'node:child_process'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import test from 'node:test'
import { createDemoSessions } from '../examples/rollouts/demo.mjs'
import canary from '../examples/rollouts/canary.json' with { type: 'json' }

const example = 'examples/rollouts/'
const cli = (subjects, plan, ...args) => spawnSync(process.execPath, [
  'packages/mosaic/src/cli.js', 'preview', example + 'catalog.json', subjects, plan, ...args,
], { encoding: 'utf8' })

test('CLI and the operator preview agree without changing the current selection', async () => {
  const demo = await createDemoSessions()
  const draft = { allowed: canary.allowed, percent: canary.rule.percent }
  const preview = await demo.preview(draft)
  assert.equal(await demo.read('maya'), null)
  assert.deepEqual(preview.plan, canary)
  const result = cli(example + 'subjects.json', example + 'canary.json')
  assert.equal(result.status, 0)
  assert.equal(result.stderr, '')
  assert.match(result.stdout, /10 of 100 accounts/)
  assert.match(result.stdout, /0 → 10  t_17 \/ r_1  restoreTabs\(\)/)
  assert.match(result.stdout, /0 → 10  t_18 \/ r_1  loadExtensions\(\)/)
  assert.doesNotMatch(result.stdout, /sample-|user_290|user_118|mask|\.ts/)
  assert.equal(preview.affected, 10)
  await demo.setPolicy(draft)
  for (const [i, profile] of ['maya', 'leo'].entries()) {
    assert.equal(!!await demo.read(profile), preview.mask[i])
  }
})

test('CLI deduplicates across batches, compares tile coverage and suppresses sensitive inputs on error', async t => {
  const root = await mkdtemp(join(tmpdir(), 'mosaic-preview-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const subjects = join(root, 'subjects.json')
  const plan = join(root, 'draft.json')
  const previous = join(root, 'previous.json')
  const audience = Array.from({ length: 560 }, (_, i) => 'private-' + i)
  const rule = { ...canary.rule, percent: 100 }
  await writeFile(subjects, JSON.stringify([...audience, ...audience]))
  await writeFile(previous, JSON.stringify({ rule, allowed: ['t_18'] }))
  await writeFile(plan, JSON.stringify({ rule: { kind: 'user', subject: audience[2] }, allowed: ['t_17'] }))
  const result = cli(subjects, plan, '--previous', previous, '--json')
  assert.equal(result.status, 0)
  assert.deepEqual(JSON.parse(result.stdout), {
    total: 560, affected: 1, added: 0, removed: 559, changed: 1,
    tiles: [
      { id: 't_17', revision: 'r_1', name: 'restoreTabs', before: 0, after: 1 },
      { id: 't_18', revision: 'r_1', name: 'loadExtensions', before: 560, after: 0 },
    ],
  })
  for (const bad of ['private-123', '{"rule":null,"allowed":["private-123"]}', 'null']) {
    await writeFile(plan, bad)
    const failure = cli(subjects, plan)
    assert.equal(failure.status, 1)
    assert.equal(failure.stdout, '')
    assert.doesNotMatch(failure.stderr, /private-|subjects.json|\.ts|\.js/)
  }
})
