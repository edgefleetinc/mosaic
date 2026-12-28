import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'

const { withMosaic } = createRequire(import.meta.url)('@edgecode/mosaic/metro')

async function fixture(t, implementation = 'export function value(x: string) { return x.trim() }') {
  const root = await mkdtemp(resolve('test', '.metro-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const sources = {
    'tsconfig.json': '{"compilerOptions":{"target":"ES2022","types":[],"skipLibCheck":true}}',
    'context.ts': 'export const context = { current: () => ({}) }',
    'value.ts': 'export function value(x: string) { return x }',
    'value.user.u7.ts': implementation,
  }
  for (const [path, text] of Object.entries(sources)) await writeFile(resolve(root, path), text)
  const options = {
    context: 'context.ts',
    publicTiles: [{ id: 't_1', revision: 'r_1', file: 'value.user.u7.ts' }],
  }
  return { root, options }
}

test('Metro delegates platform and alias resolution before wrapping exact base paths', async t => {
  const { root, options } = await fixture(t)
  const resolveRequest = (ctx, name, platform) => name === '@value'
    ? { type: 'sourceFile', filePath: resolve(root, platform === 'android' ? 'value.android.ts' : 'value.ts') }
    : ctx.resolveRequest(ctx, name, platform)
  const config = { projectRoot: root, resolver: { resolveRequest, platforms: ['ios', 'android'] } }
  const wrapped = withMosaic(config, options)
  const { resolver } = wrapped
  assert.equal(resolver.unstable_allowVirtualModules, true)
  assert.equal(config.resolver.resolveRequest, resolveRequest)
  assert.deepEqual(resolver.platforms, config.resolver.platforms)
  const ctx = {
    originModulePath: resolve(root, 'main.ts'),
    resolveRequest: (_, name) => name.endsWith('.png')
      ? { type: 'assetFiles', filePaths: [name] }
      : { type: 'sourceFile', filePath: resolve(root, name + '.ts') },
  }
  const read = (name, platform = 'ios') => resolver.resolveRequest(ctx, name, platform)
  const result = read('@value')
  assert.equal(result.type, 'virtualModule')
  assert.deepEqual(read('./value'), result)
  assert.doesNotMatch(result.source, /node:|esbuild|vite|typescript/)
  assert.match(result.source, /dispatch\(context, original\["value"\]/)
  assert.equal(read('@value', 'android').filePath, resolve(root, 'value.android.ts'))
  assert.equal(read('logo.png').type, 'assetFiles')
  assert.throws(() => read('./value.user.u7'), /Direct tile/)
  assert.throws(() => read('./value.org.unlisted'), /Direct tile/)
  const deps = [...result.source.matchAll(/"(mosaic:local\/\d+)"/g)].map(match => match[1])
  const origin = { ...ctx, originModulePath: result.virtualPath }
  const files = deps.map(name => resolver.resolveRequest(origin, name, 'ios').filePath)
  assert.deepEqual(files, ['context', 'value', 'value', 'value.user.u7'].map(f => resolve(root, f + '.ts')))
  assert.notEqual(read(deps.at(-1)).filePath, files.at(-1))
})

test('Metro rejects private inputs and incompatible public replacements during config evaluation', async t => {
  const { root, options } = await fixture(t, 'export function value(x: number) { return x }')
  const config = { projectRoot: root, resolver: {} }
  assert.throws(() => withMosaic(config, { privateTiles: [] }), /only prebundled/)
  assert.throws(() => withMosaic(config, options), /Incompatible override/)
})
