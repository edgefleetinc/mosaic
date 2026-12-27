import { resolve } from 'node:path'
import { normalizePath } from 'vite'
import { checkContracts } from './contracts.js'

const prefix = '\0mosaic:'
const sibling = /\.(user|org)\.([a-zA-Z0-9_-]+)(\.tsx?)$/
const quote = JSON.stringify

function compile(root, options) {
  const path = file => normalizePath(resolve(root, file))
  const entries = new Map()
  const ids = new Set()
  const files = new Set()
  for (const { file, id, revision } of options.publicTiles) {
    const tile = path(file)
    const match = tile.match(sibling)
    if (!match) throw new Error(`Expected a .user.KEY or .org.KEY sibling: ${tile}`)
    if (![id, revision].every(value => typeof value === 'string' && /^[\w-]+$/.test(value))) {
      throw new Error('Supply opaque tile IDs and revisions')
    }
    if (files.has(tile) || ids.has(id)) throw new Error(`Duplicate Mosaic tile: ${tile}`)
    ids.add(id)
    const [, scope, key, extension] = match
    const base = tile.slice(0, -match[0].length) + extension
    const group = entries.get(base) ?? []
    group.push({ tile, metadata: { scope, key, id, revision } })
    entries.set(base, group)
    files.add(base)
    files.add(tile)
  }

  const check = checkContracts(root, files)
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
      for (const name of check(base, tile)) {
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
  return output
}

export function mosaic(options) {
  let root
  let modules
  return {
    name: 'edgecode-mosaic',
    enforce: 'pre',
    configResolved(config) { root = config.root },
    buildStart() { modules = compile(root, options) },
    async resolveId(source, importer, options) {
      if (!importer || importer.startsWith(prefix) || source.startsWith('\0')) return
      const result = await this.resolve(source, importer, { ...options, skipSelf: true })
      if (!result || result.external) return
      const [file] = result.id.split(/[?#]/)
      if (sibling.test(file)) this.error(`Direct tile import is forbidden: ${file}`)
      if (modules.has(prefix + file)) {
        if (file !== result.id) this.error(`Unsupported Mosaic import: ${source}`)
        return prefix + file
      }
    },
    load(id) { return modules.get(id) },
    handleHotUpdate(ctx) {
      // Changes to the shape of any export can affect the virtual module.
      if (/\.tsx?$/.test(ctx.file)) {
        modules = compile(root, options)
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
