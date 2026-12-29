import { createElement } from 'react'
import { report, reportTileFailure } from './report.js'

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

  function select({ user, org, tiles }) {
    return eligible(users.get(user), tiles) ?? eligible(orgs.get(org), tiles)
  }
  function invoke(context, args) {
    const current = context.current()
    const selected = select(current)
    const implementation = selected?.implementation ?? base
    if (component) return createElement(implementation, args[0])
    // Snapshot attribution before calling user code. A nested refresh can
    // switch accounts. Do not time React element creation as a render.
    const finish = context.onExecution && current.measurements
      ? measure(context.onExecution, current, selected, variants) : undefined
    let failed = false
    try {
      return implementation(...args)
    } catch (error) {
      failed = true
      throw error
    } finally {
      finish?.(failed)
      if (failed && selected) reportTileFailure(context.onFailure, selected, 'invoke', 'failed')
    }
  }
  function bind(context) {
    const bound = function MosaicExport(...args) { return invoke(context, args) }
    bindings.set(bound, { bind, selected: () => select(context.current()) })
    return bound
  }
  return bind(context)
}

function now() {
  try { return globalThis.performance?.now?.() ?? Date.now() } catch { return NaN }
}

function measure(observer, { measurements, tiles }, selected, variants) {
  // Plain host contexts may bypass readSelection. Malformed observations or
  // an unavailable timing API cannot interrupt or retry the actual call.
  try {
    const routes = []
    for (const item of measurements) {
      const same = tile => tile.id === item.id && tile.revision === item.revision
      // A mismatched build or alias must not turn an intended override into
      // a control. Only a matching compiled variant can supply a baseline.
      if (selected ? same(selected) : variants.some(same) && !tiles?.some(t => t.id === item.id)) {
        routes.push(...item.routes)
      }
    }
    if (!routes.length) return
    const started = now()
    return failed => {
      const durationMs = now() - started
      if (Number.isFinite(durationMs) && durationMs >= 0) {
        report(observer, { routes, arm: selected ? 'override' : 'base', durationMs, failed })
      }
    }
  } catch {}
}

// Plain public contexts select by alias. Session-bound contexts also require
// an exact grant for this tile, so a sibling sharing an alias stays inactive.
function eligible(tile, tiles) {
  if (!tile || tiles === undefined) return tile
  return tiles.some(t => t.id === tile.id && t.revision === tile.revision) ? tile : undefined
}
