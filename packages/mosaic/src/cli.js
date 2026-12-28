#!/usr/bin/env node
import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { createRollout } from './rollout.js'

const usage = 'mosaic preview <catalog.json> <subjects.json> <plan.json> [--previous live.json] [--json]'

async function read(path, kind) {
  try { return JSON.parse(await readFile(path, 'utf8')) }
  catch { throw new Error('Cannot read ' + kind + ' as JSON') }
}

async function run() {
  let args
  try {
    args = parseArgs({ allowPositionals: true, options: {
      previous: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean' },
    } })
  } catch { throw new Error(usage) }
  const { positionals, values } = args
  if (values.help) return console.log(usage)
  const [command, catalogFile, subjectsFile, planFile] = positionals
  if (command !== 'preview' || positionals.length !== 4) throw new Error(usage)
  const catalog = await read(catalogFile, 'catalog')
  const subjects = await read(subjectsFile, 'subjects')
  if (!Array.isArray(catalog?.tiles) || !Array.isArray(subjects) || !subjects.length) {
    throw new Error('Expected a tile catalog and a nonempty JSON array of subjects')
  }
  async function load(path) {
    const plan = await read(path, 'plan')
    try { return createRollout(plan, catalog.tiles) }
    catch { throw new Error('Invalid catalog, rollout rule or tile list') }
  }
  const draft = await load(planFile)
  const live = values.previous === undefined ? null : await load(values.previous)
  const { total, affected, added, changed, removed } = await draft.preview(subjects, live)
  const tiles = catalog.tiles.map(({ id, revision, name }) => ({
    id, revision,
    name: typeof name === 'string' && /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(name) ? name : undefined,
    before: live?.tiles.some(tile => tile.id === id) ? affected - added + removed : 0,
    after: draft.tiles.some(tile => tile.id === id) ? affected : 0,
  }))
  // Only report aggregates and public tile metadata. No IDs from the
  // audience, per-subject mask, filenames, plan contents or raw parse errors.
  if (values.json) return console.log(JSON.stringify({ total, affected, added, changed, removed, tiles }))
  console.log('Preview only · ' + affected + ' of ' + total + ' accounts')
  console.log(added + ' added · ' + changed + ' changed · ' + removed + ' back to base')
  for (const { id, revision, name, before, after } of tiles) {
    const n = Math.round(24 * after / total)
    console.log('[' + '#'.repeat(n) + '-'.repeat(24 - n) + '] ' + before + ' → ' + after +
      '  ' + id + ' / ' + revision + (name ? '  ' + name + '()' : ''))
  }
}

run().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
