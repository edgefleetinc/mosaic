import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { build, createServer } from 'vite'
import { mosaic } from '@edgecode/mosaic/vite'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'

const org = 'format.org.o2.tsx'
const user = 'format.user.u7.tsx'
const fixture = {
  'tsconfig.json': JSON.stringify({
    compilerOptions: {
      target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler',
      jsx: 'react-jsx', strict: true, skipLibCheck: true,
    },
  }),
  'main.ts': `
    export { name, stable } from './format'
    export { name as aliasName, Badge } from '@/format'
    export { select, failures } from './context'
  `,
  'context.ts': `
    let selected = {}
    export const failures: unknown[] = []
    export function select(value: object) { selected = value }
    export const context = {
      current: () => selected,
      onFailure(tags: unknown) { failures.push(tags); throw Error('offline') },
    }
  `,
  'format.tsx': `
    export interface Person { id: string }
    export function name(first: string) { return 'base:' + first }
    export const stable = () => 'original'
    export function Badge() { return <b>Base</b> }
  `,
  [org]: `
    export function name(first: string) { return 'org:' + first }
    export function Badge() { return <b>Team</b> }
  `,
  [user]: `
    export function name(first: string) {
      if (!first) throw Error('synthetic failure')
      return 'user:' + first
    }
  `,
  'format.user.private.tsx': "export function name() { return 'PRIVATE_SENTINEL' }",
}

async function config(t, edits = {}) {
  const root = await mkdtemp(resolve('test', '.fixture-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await Promise.all(Object.entries({ ...fixture, ...edits }).map(([file, code]) =>
    writeFile(resolve(root, file), code)))
  return {
    root, configFile: false, logLevel: 'silent',
    resolve: { alias: { '@': root } },
    plugins: [mosaic({
      context: 'context.ts',
      publicTiles: [
        { file: org, id: 't_1', revision: 'r_1' },
        { file: user, id: 't_2', revision: 'r_3' },
      ],
    })],
    build: {
      lib: { entry: resolve(root, 'main.ts'), formats: ['es'], fileName: () => 'entry.mjs' },
      rolldownOptions: { external: ['react', 'react/jsx-runtime'] },
    },
  }
}

async function compile(t, edits) {
  const { root, ...options } = await config(t, edits)
  const result = await build({ root, ...options })
  for (const { output } of [result].flat()) {
    for (const chunk of output) assert.doesNotMatch(chunk.code ?? String(chunk.source), /PRIVATE_SENTINEL/)
  }
  return import(pathToFileURL(resolve(root, 'dist/entry.mjs')).href)
}

test('one Vite production build dispatches by export across relative and alias imports', async t => {
  const app = await compile(t)
  for (const [who, prefix, badge] of [
    [{}, 'base', 'Base'],
    [{ org: 'o2' }, 'org', 'Team'],
    [{ org: 'o2', user: 'u7' }, 'user', 'Team'],
    [{ user: 'u7' }, 'user', 'Base'],
    [{ user: '__proto__' }, 'base', 'Base'],
  ]) {
    app.select(who)
    assert.equal(app.name('Ada'), prefix + ':Ada')
    assert.equal(app.aliasName('Ada'), prefix + ':Ada')
    assert.equal(app.stable(), 'original')
    assert.equal(renderToStaticMarkup(createElement(app.Badge)), '<b>' + badge + '</b>')
  }

  app.select({ user: 'u7' })
  assert.throws(() => app.name(''), /synthetic failure/)
  assert.deepEqual(app.failures, [{
    'mosaic.tile': 't_2', 'mosaic.revision': 'r_3', 'mosaic.operation': 'replace',
    'mosaic.phase': 'invoke', 'mosaic.outcome': 'failed',
  }])
})

for (const [reason, code] of [
  ['Incompatible override', 'export const name = (arg: number) => String(arg)'],
  ['No matching base export', 'export const who = () => "unknown"'],
  ['Use named exports', 'export default function name() { return "unknown" }'],
  ['Expected a synchronous function', 'export async function name() { return "Ada" }'],
]) {
  test('rejects ' + reason, async t => {
    await assert.rejects(compile(t, { [user]: code }), new RegExp(reason))
  })
}

test('rejects direct imports of unlisted siblings', async t => {
  await assert.rejects(compile(t, { 'main.ts': "export * from './format.user.private'" }), /Direct tile import/)
})

test('rejects a glob that includes unlisted siblings', async t => {
  await assert.rejects(compile(t, { 'main.ts': "export const files = import.meta.glob('./*.tsx')" }), /Direct tile import/)
})

test('dev server updates the virtual export list after adding an override', async t => {
  const options = await config(t)
  const server = await createServer({
    ...options,
    server: { middlewareMode: true, watch: null, hmr: false },
    optimizeDeps: { noDiscovery: true },
  })
  try {
    const env = server.environments.client
    const target = await env.pluginContainer.resolveId('./format', resolve(options.root, 'main.ts'))
    const read = async () => (await env.transformRequest(target.id)).code
    assert.doesNotMatch(await read(), /original\["stable"\]/)
    const file = resolve(options.root, user)
    await writeFile(file, fixture[user] + '\nexport const stable = () => "new"')
    options.plugins[0].handleHotUpdate({ file, server })
    assert.match(await read(), /original\["stable"\]/)
  } finally {
    await server.close()
  }
})
