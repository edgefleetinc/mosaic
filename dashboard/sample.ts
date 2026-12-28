import { createManager, workspace } from './engine.ts'
import { Problem } from './model.ts'
import type { Draft, Edit, RecordEntry, Store } from './model.ts'
import subjects from '../examples/rollouts/subjects.json' with { type: 'json' }
import catalog from '../examples/rollouts/catalog.json' with { type: 'json' }

export const sample = workspace({
  ...catalog, project: 'Editor', environment: 'Sandbox', alias: 's1', subjects, sample: true,
})

export async function sampleSignal(issue: string, event: string) {
  if (issue !== 'EDITOR-42' || event !== 'demo-event-17') throw new Problem('This sample occurrence was not found.', 404)
  return { issue, event, tile: 't_17', revision: 'r_1', phase: 'invoke', outcome: 'failed' }
}

export function memoryStore(seed: RecordEntry[] = []): Store {
  const entries = [...seed]
  const initial = crypto.randomUUID()
  const version = () => entries.at(-1)?.version ?? initial
  return {
    async read() { return { version: version(), entries: structuredClone(entries) } },
    async append(expected, entry) {
      if (expected !== version()) return false
      entries.push(structuredClone(entry))
      return true
    },
  }
}

// Run the same commands as a real operator. Every count and chart point is
// measured from the sample IDs. Times and activity are illustrative.
export async function seededEntries() {
  const store = memoryStore()
  const manager = createManager(sample, store, { actor: 'Demo operator', writable: true })
  const canary = (percent: number): Draft => ({
    name: 'Last file on startup', plan: { rule: { kind: 'canary', key: catalog.canaryKey, percent }, allowed: ['t_17'] },
  })
  const steps: [Edit, string][] = [
    [{ id: 'maya', action: 'publish', draft: {
      name: 'Recover Maya’s workspace', plan: { rule: { kind: 'user', subject: subjects[0] }, allowed: ['t_17'] },
    } }, 'Keep the damaged tab list intact while Maya recovers her files.'],
    [{ id: 'startup', action: 'publish', draft: canary(1) }, 'Pilot the faster restore path.'],
    [{ id: 'startup', action: 'publish', draft: canary(10) }, 'Expand the initial group to 10%.'],
    [{ id: 'startup', action: 'publish', draft: canary(25) }, 'Include a quarter of eligible accounts.'],
    [{ id: 'extensions', action: 'publish', draft: {
      name: 'Skip extension loading', plan: { rule: { kind: 'experiment', key: 'extensions-ab' }, allowed: ['t_18'] },
    } }, 'Compare startup without extensions against the normal launch.'],
    [{ id: 'startup', action: 'publish', draft: canary(10) }, 'Hold at 10% during the extension test.'],
    [{ id: 'minimal', action: 'save', draft: {
      name: 'Minimal startup', plan: { rule: { kind: 'canary', key: 'minimal-startup', percent: 5 }, allowed: ['t_17', 't_18'] },
    } }, 'Prepare a combined rollout for slower devices.'],
  ]
  for (const [edit, reason] of steps) {
    const { version } = await store.read()
    await manager.request({ kind: 'write', write: { expected: version, operation: crypto.randomUUID(), edit, reason } })
  }
  const now = Date.now()
  return (await store.read()).entries.map((row, i) => ({ ...row, at: now - (steps.length - i) * 3600_000 }))
}
