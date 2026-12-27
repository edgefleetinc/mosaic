import { resolve } from 'node:path'
import { normalizePath } from 'vite'
import { checkContracts } from './contracts.js'
import { guardPrivateFiles, privateBuild, runtimeSource } from './private-build.js'
import { sibling, token } from './protocol.js'

const prefix = '\0mosaic:'
const quote = JSON.stringify

function compile(root, options) {
  const path = file => normalizePath(resolve(root, file))
  const entries = new Map()
  const ids = new Set()
  const files = new Set()
  const tiles = options.privateTiles ?? options.publicTiles
  if (!tiles || (options.privateTiles && options.publicTiles)) {
    throw new Error('Choose either privateTiles or publicTiles')
  }
  for (const { file, id, revision, slot } of tiles) {
    const tile = path(file)
    const match = tile.match(sibling)
    if (!match) throw new Error(`Expected a .user.KEY or .org.KEY sibling: ${tile}`)
    if (![id, revision].every(value => typeof value === 'string' && token.test(value))) {
      throw new Error('Supply opaque tile IDs and revisions')
    }
    if (files.has(tile) || ids.has(id)) throw new Error(`Duplicate Mosaic tile: ${tile}`)
    ids.add(id)
    const [, scope, key, append, extension] = match
    if (append && (!options.privateTiles || typeof slot !== 'string' || !slot)) {
      throw new Error('Append tiles need a private slot name')
    }
    if (!append && slot !== undefined) throw new Error('Only append tiles have slots')
    const base = tile.slice(0, -match[0].length) + extension
    const group = entries.get(base) ?? []
    group.push({ tile, slot, metadata: { scope, key, id, revision } })
    entries.set(base, group)
    if (!slot) files.add(base)
    files.add(tile)
  }

  const contracts = checkContracts(root, files)
  if (options.privateTiles) return privateBuild(root, options, entries, contracts)
  const output = new Map()
  for (const [base, group] of entries) {
    const lines = [
      'import { dispatch } from "@edgecode/mosaic"',
      `import { context } from ${quote(path(options.context))}`,
      `import * as original from ${quote(base)}`,
      `export * from ${quote(base)}`,
    ]
    const symbols = new Map()
    group.forEach(({ tile, metadata }, index) => {
      lines.push(`import * as t${index} from ${quote(tile)}`)
      for (const name of contracts.check(base, tile)) {
        const variants = symbols.get(name) ?? []
        variants.push(`{...${quote(metadata)},implementation:t${index}[${quote(name)}]}`)
        symbols.set(name, variants)
      }
    })
    for (const [name, variants] of symbols) {
      const local = 'override' + lines.length
      lines.push(`const ${local} = dispatch(context, original[${quote(name)}], [${variants.join(',')}], ${/^[A-Z]/.test(name)})`)
      lines.push(`export { ${local} as ${name} }`)
    }
    output.set(prefix + base, lines.join('\n'))
  }
  return { modules: output, privateFiles: new Set() }
}

export function mosaic(options) {
  let root, publicDir, checkBundle
  let modules = new Map()
  let privateFiles = new Set()
  const isPrivate = !!options.privateTiles
  return {
    name: 'edgecode-mosaic',
    enforce: 'pre',
    configResolved(config) {
      root = config.root
      publicDir = config.publicDir
      if (isPrivate && config.command === 'serve') {
        throw new Error('Private Mosaic tiles require a production build. Do not serve private source via Vite dev.')
      }
    },
    async buildStart() {
      const result = await compile(root, options)
      modules = result.modules
      privateFiles = result.privateFiles
      if (isPrivate) {
        checkBundle = guardPrivateFiles(root, publicDir, privateFiles)
        for (const file of privateFiles) this.addWatchFile(file)
      }
    },
    async resolveId(source, importer, options) {
      if (isPrivate && ['mosaic:runtime', 'mosaic:server', 'mosaic:client'].includes(source)) return '\0' + source
      if (source.startsWith(prefix) && importer === prefix + 'server') return source
      if (!importer || importer.startsWith(prefix) || source.startsWith('\0')) return
      const result = await this.resolve(source, importer, { ...options, skipSelf: true })
      if (!result || result.external) return
      const [file] = result.id.split(/[?#]/)
      if (sibling.test(file) || privateFiles.has(file)) this.error(`Direct tile import is forbidden: ${file}`)
      if (modules.has(prefix + file)) {
        if (file !== result.id) this.error(`Unsupported Mosaic import: ${source}`)
        return prefix + file
      }
    },
    load(id) {
      if (isPrivate) {
        const server = this.environment.config.consumer === 'server'
        if (id === prefix + 'runtime') return runtimeSource(server)
        if (server && id === prefix + 'client') this.error('Mosaic bootstrap is browser-only')
        if (!server && (id === prefix + 'server' || id.startsWith(prefix + 'factory/'))) {
          this.error('Mosaic catalog is server-only')
        }
        if (privateFiles.has(id.split(/[?#]/)[0])) this.error('Private module reached the host graph')
      }
      return modules.get(id)
    },
    generateBundle(_, bundle) {
      if (isPrivate) checkBundle(bundle)
    },
    handleHotUpdate(ctx) {
      // Changes to the shape of any export can affect the virtual module.
      if (/\.tsx?$/.test(ctx.file)) {
        modules = compile(root, options).modules
        for (const id of modules.keys()) {
          const mod = ctx.server.moduleGraph.getModuleById(id)
          if (mod) ctx.server.moduleGraph.invalidateModule(mod)
        }
        ctx.server.ws.send({ type: 'full-reload' })
        return []
      }
    },
  }
}
