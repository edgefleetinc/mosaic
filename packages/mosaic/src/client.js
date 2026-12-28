import { createElement } from 'react'
import { reportTileFailure } from './report.js'

const bindings = new WeakMap()

// An app can show two live sessions in one JS runtime without swapping a
// global user. Only a compiled public export can be rebound this way.
export function bindContext(fn, context) {
  const binding = bindings.get(fn)
  if (!binding) throw new Error('Expected a public Mosaic override')
  return binding.bind(context)
}

// Inspect the live dispatch decision without executing any user code.
// Never return an implementation, selector, argument or result.
export function inspectOverride(fn) {
  const tile = bindings.get(fn)?.selected()
  if (!tile) return null
  const { id, revision, scope } = tile
  return Object.freeze({ id, revision, scope })
}

// The application supplies the context. Never cache a principal at module scope.
export function dispatch(context, base, variants, component) {
  const users = new Map()
  const orgs = new Map()
  for (const tile of variants) {
    const registry = tile.scope === 'user' ? users : orgs
    registry.set(tile.key, tile)
  }

  function select(context) {
    const { user, org, tiles } = context.current()
    return eligible(users.get(user), tiles) ?? eligible(orgs.get(org), tiles)
  }
  function invoke(context, args) {
    const selected = select(context)
    const implementation = selected?.implementation ?? base
    if (component) return createElement(implementation, args[0])
    try {
      return implementation(...args)
    } catch (error) {
      if (selected) reportTileFailure(context.onFailure, selected, 'invoke', 'failed')
      throw error
    }
  }
  function bind(context) {
    const bound = function MosaicExport(...args) { return invoke(context, args) }
    bindings.set(bound, { bind, selected: () => select(context) })
    return bound
  }
  return bind(context)
}

// Plain public contexts select by alias. Session-bound contexts also require
// an exact grant for this tile, so a sibling sharing an alias stays inactive.
function eligible(tile, tiles) {
  if (!tile || tiles === undefined) return tile
  return tiles.some(t => t.id === tile.id && t.revision === tile.revision) ? tile : undefined
}
