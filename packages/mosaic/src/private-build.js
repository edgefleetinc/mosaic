import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, relative, resolve } from 'node:path'
import { build } from 'esbuild'
import { normalizePath } from 'vite'
import { sibling } from './protocol.js'

// Vite copies publicDir outside the module graph. Check the tree before the
// copy, including symlinks and transitive helpers with ordinary filenames.
export function guardPrivateFiles(root, publicDir, privateFiles) {
  const paths = new Set([...privateFiles].map(file => normalizePath(realpathSync(file))))
  function check(file) {
    if (file.startsWith('\0')) return
    const path = resolve(root, file.split(/[?#]/)[0])
    if (!existsSync(path)) return
    const resolved = normalizePath(realpathSync(path))
    if (sibling.test(path) || sibling.test(resolved) || paths.has(resolved)) {
      throw new Error(`Private Mosaic source cannot be a public asset: ${path}`)
    }
  }
  const visited = new Set()
  function scan(dir) {
    const path = realpathSync(dir)
    if (visited.has(path)) return
    visited.add(path)
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const file = resolve(path, entry.name)
      if (entry.isDirectory() || (entry.isSymbolicLink() && statSync(file).isDirectory())) scan(file)
      else check(file)
    }
  }
  if (publicDir && existsSync(publicDir)) scan(publicDir)
  // Vite can inline new URL('./helper.ts', import.meta.url) directly into
  // JS or CSS, without any resolveId or load call for the file.
  const encoded = new Set([...paths].map(file => readFileSync(file, 'base64')))
  return bundle => {
    for (const output of Object.values(bundle)) {
      const asset = output.type === 'asset'
      for (const file of asset ? output.originalFileNames : output.moduleIds) check(file)
      const text = asset ? output.source : output.code
      if (typeof text !== 'string') continue
      for (const [, bytes] of text.matchAll(/;base64,([A-Za-z0-9+/]+=*)/g)) {
        if (encoded.has(bytes)) throw new Error(`Inlined private Mosaic asset in ${output.fileName}`)
      }
    }
  }
}

// Keep each browser module self-contained. The two runtime dependencies
// come from the host, so a hook in a private tile uses the app's React.
async function bundle(root, entry, entries, privateFiles, checkPrivateInput) {
  let wraps = false
  const result = await build({
    absWorkingDir: root,
    entryPoints: [entry],
    bundle: true,
    write: false,
    metafile: true,
    format: 'cjs',
    platform: 'browser',
    target: 'es2022',
    jsx: 'automatic',
    minify: true,
    legalComments: 'none',
    logLevel: 'silent',
    plugins: [{
      name: 'mosaic-isolate',
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, args => {
          if (args.kind === 'entry-point') return
          if (args.kind !== 'import-statement') {
            throw new Error(`Use only static imports in Mosaic tiles and helpers: ${args.path}`)
          }
          if (args.path === 'mosaic:original') wraps = true
          if (['react', 'react/jsx-runtime', 'mosaic:original'].includes(args.path)) {
            return { external: true }
          }
          if (!args.path.startsWith('.')) {
            throw new Error(`Use static relative imports in Mosaic tiles: ${args.path}`)
          }
        })
      },
    }],
  })
  const inputs = Object.keys(result.metafile.inputs).map(file => normalizePath(resolve(root, file)))
  for (const file of inputs) {
    if (file !== entry && (sibling.test(file) || entries.has(file))) {
      throw new Error('Use mosaic:original instead of importing a base module or another tile')
    }
    if (!privateFiles.has(file)) checkPrivateInput(file)
    privateFiles.add(file)
  }
  if (result.outputFiles.length !== 1 || result.warnings.length) {
    throw new Error(`Expected one self-contained module for ${entry}: ${result.warnings[0]?.text ?? 'extra assets'}`)
  }
  const source = `export default function instantiate(react,jsx,original){
    const module={exports:{}};
    const require=id=>{
      if(id==="react")return react;
      if(id==="react/jsx-runtime")return jsx;
      if(id==="mosaic:original")return {original};
      throw new Error("Unsupported tile import");
    };
    ${result.outputFiles[0].text}
    return module.exports;
  }`
  return { source, wraps, hash: createHash('sha256').update(source).digest('hex') }
}

const quote = JSON.stringify

export async function privateBuild(root, options, entries, { check, checkPrivateInput }) {
  if (!options.release || typeof options.release !== 'string') throw new Error('Specify the Mosaic release')
  const privateFiles = new Set()
  const tiles = []
  const modules = new Map()
  const registry = []
  for (const [base, group] of entries) {
    const target = normalizePath(relative(root, base))
    if (isAbsolute(target) || target.startsWith('../')) throw new Error('Mosaic targets must be inside the project')
    const names = new Set()
    for (const { tile, metadata, slot } of group) {
      const overrides = check(slot ? null : base, tile)
      for (const name of overrides) names.add(name)
      const { source, wraps, hash } = await bundle(root, tile, entries, privateFiles, checkPrivateInput)
      if (slot && wraps) throw new Error('Append tiles cannot use mosaic:original')
      const operation = slot ? 'append' : wraps ? 'wrap' : 'replace'
      const descriptor = { ...metadata, target, slot, operation, hash, exports: overrides }
      const index = tiles.length
      modules.set('\0mosaic:factory/' + index, source)
      registry.push(`import f${index} from ${quote('\0mosaic:factory/' + index)}`)
      tiles.push({ descriptor, code: `{...${quote(descriptor)},factory:f${index},source:${quote(source)}}` })
    }
    if (!names.size) continue
    const lines = [
      'import { bind } from "@edgecode/mosaic/runtime"',
      'import { current } from "mosaic:runtime"',
      `import * as base from ${quote(base)}`,
      `export * from ${quote(base)}`,
    ]
    for (const name of names) {
      const local = 'implementation' + lines.length
      lines.push(`const ${local}=bind(current,${quote(target)},base,${quote(name)})`)
      lines.push(`export { ${local} as ${name} }`)
    }
    modules.set('\0mosaic:' + base, lines.join('\n'))
  }
  // Build from base to most specific layer, with a stable ordering for slots.
  tiles.sort(({ descriptor: a }, { descriptor: b }) =>
    a.scope !== b.scope ? (a.scope === 'org' ? -1 : 1) : a.id < b.id ? -1 : 1)
  registry.push(
    'import { withMosaic as wrap } from "@edgecode/mosaic/node"',
    `const catalog={ release:${quote(options.release)}, tiles:[${tiles.map(t => t.code).join(',')}] }`,
    'export const withMosaic = (handler,options) => wrap(handler,{...options,catalog})',
  )
  modules.set('\0mosaic:server', registry.join('\n'))
  modules.set('\0mosaic:client', [
    'import { hydrateMosaic as hydrate } from "@edgecode/mosaic/browser"',
    'export { discardMosaic, mosaicFetch } from "@edgecode/mosaic/browser"',
    `export const hydrateMosaic = (mount, options) => hydrate(mount, { ...options, release: ${quote(options.release)} })`,
  ].join('\n'))
  return { modules, privateFiles }
}

export function runtimeSource(server) {
  return [
    'import { components } from "@edgecode/mosaic/runtime"',
    `import { current } from "@edgecode/mosaic/${server ? 'node' : 'browser'}"`,
    'export { current }',
    'export const getMosaicTiles = () => current().tiles',
    'export const { MosaicHead, MosaicSlot } = components(current)',
  ].join('\n')
}
