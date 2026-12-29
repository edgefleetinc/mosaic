import { bindContext } from '@edgecode/mosaic'
import type { Execution, MosaicContext } from '@edgecode/mosaic'
import { readSelection } from '@edgecode/mosaic/bundled'
import { restoreTabs } from '../../examples/rollouts/restore'
import { loadExtensions } from '../../examples/rollouts/extensions'
import { memoryStore, sample, sampleSignal } from '../../dashboard/sample.ts'
import { createManager } from '../../dashboard/engine.ts'
import type { Account, Metrics, PerformanceReport, RecordEntry } from '../../dashboard/model.ts'

// Exercise the two actual Vite-compiled exports for synthetic accounts only.
// No downloaded code, telemetry, credentials or mutations of the host context.
export function simulate(account: Account) {
  const tiles = sample.tiles.filter(tile => account.grants.some(grant => grant.id === tile.id))
  const savedTabs = account.subject === 'user_290' ? '["app.ts","ind' : '["app.ts","index.css","api.ts"]'
  return startup(savedTabs, { current: () => ({ user: sample.alias, tiles }) })
}

function startup(savedTabs: string, context: MosaicContext) {
  try {
    const tabs = bindContext(restoreTabs, context)({ lastFile: 'app.ts', savedTabs })
    const extensions = bindContext(loadExtensions, context)(['Git', 'Prettier'])
    return tabs.length + (tabs.length === 1 ? ' tab' : ' tabs') + ' · ' + extensions.length + ' extensions'
  } catch (error) {
    if (error instanceof SyntaxError) return 'Startup failed · damaged tab list'
    throw error
  }
}

function summarize(observations: Execution[], arm: Execution['arm']): Metrics | undefined {
  const group = observations.filter(row => row.arm === arm)
  if (!group.length) return
  const durations = group.map(row => row.durationMs).sort((a, b) => a - b)
  function percentile(fraction: number) {
    const index = (durations.length - 1) * fraction
    const low = Math.floor(index)
    return durations[low] + (durations[Math.ceil(index)] - durations[low]) * (index - low)
  }
  return {
    calls: group.length, errors: group.filter(row => row.failed).length,
    p50: percentile(.5), p95: percentile(.95), p99: percentile(.99),
  }
}

// Freeze one browser-only snapshot for the run. Use the same selection,
// dispatch and measurement hooks as a configured app, with a local sink.
export async function runSample(entries: RecordEntry[]) {
  const revisions = new Map(entries.map(e => [e.version, e.revision]))
  const keys = new Map<string, string>()
  const observations = new Map<string, Execution[]>()
  const manager = createManager(sample, memoryStore(entries), {
    actor: 'Sandbox', writable: false, signal: {
      ...sampleSignal,
      routeKey(version, tile) {
        const id = revisions.get(version) + '/' + tile.id
        if (!keys.has(id)) keys.set(id, crypto.randomUUID().replaceAll('-', ''))
        return keys.get(id)!
      },
    },
  })
  const expiresAt = Date.now() + 300_000
  // A stress case independent of the rollout buckets. Four more interrupted
  // writes beyond Maya's make recovery observable outside the single hotfix.
  const files = JSON.stringify(Array.from({ length: 1000 }, (_, i) => 'project/src/module-' + i + '/index.ts'))
  const truncated = files.slice(0, -5)
  const damaged = new Set([sample.subjects[0], ...sample.subjects.slice(2, 6)])
  for (const subject of sample.subjects) {
    const { tiles, measurements } = await manager.selection(subject, true)
    const current = readSelection(tiles.length || measurements?.length ? {
      release: sample.release, expiresAt, tiles, measurements, user: tiles.length ? sample.alias : undefined,
    } : null, sample.release)
    startup(damaged.has(subject) ? truncated : files, {
      current: () => current ?? {},
      onExecution(row) {
        for (const route of row.routes) {
          const rows = observations.get(route) ?? []
          rows.push(row)
          observations.set(route, rows)
        }
      },
    })
  }
  const readAt = Date.now()
  return (revision: number, tile: string): PerformanceReport => {
    const records = observations.get(keys.get(revision + '/' + tile) ?? '') ?? []
    return { source: 'local', hours: 0, readAt, override: summarize(records, 'override'), base: summarize(records, 'base') }
  }
}
