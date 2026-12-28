import { resolve, sep } from 'node:path'
import { checkContracts } from './contracts.js'
import { sibling, token } from './protocol.js'

const quote = JSON.stringify

export function tileInputs(root, options) {
  const path = file => resolve(root, file).split(sep).join('/')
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
  return { entries, contracts, context: options.privateTiles ? undefined : path(options.context) }
}

// Emit one public dispatcher per base. Bundlers supply their own module IDs.
export function publicModules({ entries, contracts, context }, specifier = file => file) {
  const output = new Map()
  for (const [base, group] of entries) {
    const lines = [
      'import { dispatch } from "@edgecode/mosaic"',
      `import { context } from ${quote(specifier(context))}`,
      `import * as original from ${quote(specifier(base))}`,
      `export * from ${quote(specifier(base))}`,
    ]
    const symbols = new Map()
    group.forEach(({ tile, metadata }, index) => {
      lines.push(`import * as t${index} from ${quote(specifier(tile))}`)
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
    output.set(base, lines.join('\n'))
  }
  return output
}
