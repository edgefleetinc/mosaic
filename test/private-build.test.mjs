import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import test from 'node:test'
import { build, createServer } from 'vite'
import { mosaic } from '@edgecode/mosaic/vite'

const tile = { file: 'queue.user.hidden_selector.ts', id: 'hidden_id', revision: 'r1' }
const slot = { file: 'extra.org.hidden_org.append.tsx', id: 'hidden_slot', revision: 'r1', slot: 'actions' }
const options = { release: 'example@1', privateTiles: [tile, slot] }
const files = {
  'tsconfig.json': JSON.stringify({
    compilerOptions: {
      target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', strict: true,
      jsx: 'react-jsx', types: ['@edgecode/mosaic/virtual', 'vite/client'], skipLibCheck: true,
    },
  }),
  'main.ts': "export { first } from './queue'",
  'queue.ts': "export function first() { return 'base' }",
  [tile.file]: `import { label } from './helper'
    import { original } from 'mosaic:original'
    const lower = original<typeof import('./queue')>()
    export function first() { return label + lower.first() + 'PRIVATE_BODY' }`,
  'helper.ts': "export const label = 'PRIVATE_HELPER'",
  [slot.file]: "export default function Extra() { return <button>PRIVATE_BUTTON</button> }",
}

async function fixture(t, edits = {}, config = options) {
  const root = await mkdtemp(resolve('test', '.private-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(resolve(root, 'public'))
  for (const [file, source] of Object.entries({ ...files, ...edits })) {
    await writeFile(resolve(root, file), source)
  }
  return {
    root, configFile: false, logLevel: 'silent',
    resolve: { alias: { '@': root } },
    plugins: [mosaic(config)],
    build: {
      write: false, sourcemap: true,
      rolldownOptions: { input: resolve(root, 'main.ts'), external: ['react', 'react/jsx-runtime'] },
    },
  }
}

test('private Vite build keeps bodies, helper source, selectors and IDs out of client files and maps', async t => {
  const { output } = await build(await fixture(t, {
    'main.ts': "import { first } from '@/queue'; console.log(first())",
  }))
  assert.ok(output.some(file => file.fileName.endsWith('.map')))
  assert.match(output.find(file => file.type === 'chunk').code, /queue\.ts/)
  assert.doesNotMatch(JSON.stringify(output), /hidden_|PRIVATE_|helper\.ts|\.append\.tsx/)
})

for (const [name, code, reason] of [
  ['server catalog', "import { withMosaic } from 'mosaic:server'; console.log(withMosaic)", /server-only/],
  ['private glob', "console.log(import.meta.glob('./*.ts'))", /Direct tile import|Private module/],
  ['direct sibling', "import './queue.user.hidden_selector'", /Direct tile import|Private module/],
  ['private helper', "import '@/helper'", /Direct tile import|Private module/],
  ['raw source', "import text from './helper.ts?raw'; console.log(text)", /Direct tile import|Private module/],
  ['URL import', "import url from './helper.ts?url'; console.log(url)", /Direct tile import|Private module/],
  ['inline asset', "console.log(new URL('./helper.ts', import.meta.url))", /private Mosaic asset/],
  ['emitted asset', "console.log(new URL('./helper.ts?no-inline', import.meta.url))", /public asset/],
]) {
  test('rejects client access via ' + name, async t => {
    await assert.rejects(build(await fixture(t, { 'main.ts': code })), reason)
  })
}

test('rejects copied and symlinked private inputs in the public directory', async t => {
  const config = await fixture(t)
  await symlink(resolve(config.root, 'helper.ts'), resolve(config.root, 'public/index.txt'))
  await assert.rejects(build(config), /public asset/)
  const embedded = await fixture(t, {
    [tile.file]: "import { label } from './public/helper'; export function first() { return label }",
    'public/helper.ts': files['helper.ts'],
  })
  await assert.rejects(build(embedded), /public asset/)
})

for (const [name, edits, reason] of [
  ['dynamic local import', { 'helper.ts': "const path = './other'; void import(path); export const label = 'x'" }, /static imports/],
  ['self-import', { [tile.file]: "import { first as base } from './queue'; export function first() { return base() }" }, /mosaic:original/],
  ['importing a sibling', {
    [tile.file]: "import { first as base } from './queue.org.o2'; export function first() { return base() }",
    'queue.org.o2.ts': files['queue.ts'],
  }, /mosaic:original/],
  ['slot requiring props', { [slot.file]: 'export default (props: { label: string }) => <b>{props.label}</b>' }, /synchronous default component/],
  ['non-renderable slot', { [slot.file]: 'export default () => ({ unrenderable: true })' }, /synchronous default component/],
  ['asynchronous slot', { [slot.file]: 'export default async () => <b />' }, /synchronous default component/],
  ['invalid helper type', { 'helper.ts': 'export const label: number = "not a number"' }, /not assignable/],
]) {
  test('rejects ' + name, async t => {
    await assert.rejects(build(await fixture(t, edits)), reason)
  })
}

test('private mode requires an explicit release and unique IDs and paths', async t => {
  for (const [config, reason] of [
    [{ ...options, publicTiles: [] }, /either privateTiles or publicTiles/],
    [{ ...options, release: '' }, /Specify the Mosaic release/],
    [{ ...options, privateTiles: [{ ...tile, id: '../bad' }] }, /opaque/],
    [{ ...options, privateTiles: [tile, { ...slot, id: tile.id }] }, /Duplicate Mosaic tile/],
    [{ ...options, privateTiles: [tile, { ...tile, id: 't2' }] }, /Duplicate Mosaic tile/],
    [{ ...options, privateTiles: [{ ...slot, slot: '' }] }, /slot name/],
  ]) {
    await assert.rejects(build(await fixture(t, {}, config)), reason)
  }
})

test('private sources cannot be served through the Vite dev server', async t => {
  const config = await fixture(t)
  await assert.rejects(createServer({ ...config, server: { middlewareMode: true } }), /production build/)
})
