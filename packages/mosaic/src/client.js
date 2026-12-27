import { createElement } from 'react'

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
      // Preserve application control flow even if a diagnostic sink fails.
      if (selected && context.onFailure) {
        try {
          const result = context.onFailure({
            'mosaic.tile': selected.id,
            'mosaic.revision': selected.revision,
            'mosaic.operation': 'replace',
            'mosaic.phase': 'invoke',
            'mosaic.outcome': 'failed',
          })
          Promise.resolve(result).catch(() => {})
        } catch {}
      }
      throw error
    }
  }
}
