import { createElement } from 'react'
import { reportTileFailure } from './report.js'

// The application supplies the context. Never cache a principal at module scope.
export function dispatch(context, base, variants, component) {
  const users = new Map()
  const orgs = new Map()
  for (const tile of variants) {
    const registry = tile.scope === 'user' ? users : orgs
    registry.set(tile.key, tile)
  }

  return function MosaicExport(...args) {
    const { user, org } = context.current()
    const selected = users.get(user) ?? orgs.get(org)
    const implementation = selected?.implementation ?? base
    if (component) return createElement(implementation, args[0])
    try {
      return implementation(...args)
    } catch (error) {
      if (selected) reportTileFailure(context.onFailure, selected, 'invoke', 'failed')
      throw error
    }
  }
}
