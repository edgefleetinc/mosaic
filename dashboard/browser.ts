import { createManager } from './engine.ts'
import { memoryStore, sample, sampleSignal, seededEntries } from './sample.ts'
import { stale } from './model.ts'
import type { Client, Store, RecordEntry, SampleRun } from './model.ts'

function database(name: string, seed: RecordEntry[]): Promise<Store & { reset: (expected: string) => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(name, 1)
    open.onupgradeneeded = () => {
      const db = open.result
      const log = db.createObjectStore('log', { keyPath: 'revision' })
      for (const entry of seed) log.add(entry)
    }
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      db.onversionchange = () => db.close()
      function change(expected: string, write: (log: IDBObjectStore) => void) {
        return new Promise<boolean>((done, fail) => {
          const tx = db.transaction('log', 'readwrite')
          const log = tx.objectStore('log')
          const last = log.openCursor(null, 'prev')
          let accepted = false
          last.onsuccess = () => {
            if (last.result?.value.version === expected) {
              write(log)
              accepted = true
            }
          }
          tx.oncomplete = () => done(accepted)
          tx.onabort = () => fail(tx.error)
        })
      }
      resolve({
        read: () => new Promise((done, fail) => {
          const req = db.transaction('log').objectStore('log').getAll()
          req.onerror = () => fail(req.error)
          req.onsuccess = () => {
            const entries: RecordEntry[] = req.result
            done({ entries, version: entries.at(-1)!.version })
          }
        }),
        append: (expected, entry) => change(expected, log => log.add(entry)),
        async reset(expected) {
          const fresh = await seededEntries()
          if (!await change(expected, log => {
            log.clear()
            for (const entry of fresh) log.add(entry)
          })) throw stale()
        },
      })
    }
  })
}

export async function browserClient(run: (entries: RecordEntry[]) => Promise<SampleRun>, session: {
  workspace: string, profile: { name: string, email: string }, check: () => Promise<void>, logout: () => void
}): Promise<Client> {
  const name = 'mosaic-editor-sample-v2-' + session.workspace
  const seed = await seededEntries()
  const persistent = await database(name, seed).catch(() => null)
  const store = persistent ?? memoryStore(seed)
  const channel = persistent && typeof BroadcastChannel === 'function' ? new BroadcastChannel(name) : null
  const manager = createManager(sample, store, { actor: 'You', writable: true, signal: sampleSignal })
  return {
    mode: persistent ? 'demo' : 'memory',
    profile: session.profile,
    logout: session.logout,
    async runSample(expected) {
      await session.check()
      const { version, entries } = await store.read()
      if (version !== expected) throw stale()
      return run(entries)
    },
    resetSample: persistent ? async expected => {
      await session.check()
      await persistent.reset(expected)
      channel?.postMessage('updated')
    } : undefined,
    subscribe(listener) {
      channel?.addEventListener('message', listener)
      return () => channel?.removeEventListener('message', listener)
    },
    async request(query) {
      if (query.kind === 'write' || query.kind === 'read') await session.check()
      const result = await manager.request(query)
      if (query.kind === 'write') channel?.postMessage('updated')
      return result
    },
  }
}
