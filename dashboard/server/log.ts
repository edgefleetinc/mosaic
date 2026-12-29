import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Delivery, RecordEntry, Rollout, Store, Workspace } from '../model.ts'

// Pin each log to one release and identity scope. Keep the approved audience
// in SQLite so editing a file or restarting cannot silently change grants.
export function openLog(path: string, workspace: Workspace, binding: unknown, seed: RecordEntry[] = []) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(path)
  try {
    chmodSync(path, 0o600)
    const scope = workspace.sample ? workspace : { ...workspace, subjects: undefined }
    const signature = createHash('sha256').update(JSON.stringify(['mosaic-dashboard-v1', scope, binding])).digest('hex')
    db.exec(`
      PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS binding(id INTEGER PRIMARY KEY CHECK(id=1), signature TEXT NOT NULL, initial TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS audience(id INTEGER PRIMARY KEY CHECK(id=1), version TEXT NOT NULL, subjects TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS revisions(revision INTEGER PRIMARY KEY, version TEXT UNIQUE NOT NULL,
        operation TEXT UNIQUE NOT NULL, entry TEXT NOT NULL);
      BEGIN IMMEDIATE;
    `)
    const info = db.prepare('SELECT signature, initial FROM binding WHERE id=1').get()
    if (info && info.signature !== signature) {
      throw new Error('This database belongs to a different release, catalog or workspace configuration. Choose a new database.')
    }
    if (info && !db.prepare('SELECT id FROM audience WHERE id=1').get()) {
      throw new Error('Missing approved audience. Restore a complete backup before starting Mosaic.')
    }
    const initial = (info?.initial as string) ?? randomUUID()
    if (!info) {
      db.prepare('INSERT INTO binding VALUES(1, ?, ?)').run(signature, initial)
      db.prepare('INSERT INTO audience VALUES(1, ?, ?)').run(initial, JSON.stringify(workspace.subjects))
      const insert = db.prepare('INSERT INTO revisions VALUES(?, ?, ?, ?)')
      for (const entry of seed) insert.run(entry.revision, entry.version, entry.operation, JSON.stringify(entry))
    }
    db.exec('COMMIT')
    const population = db.prepare('SELECT version, subjects FROM audience WHERE id=1 AND version != ?')
    const replace = db.prepare('UPDATE audience SET version=?, subjects=? WHERE id=1')
    let subjects: string[]
    let audienceVersion = ''
    // Keep one consistent read snapshot across both tables, even if a
    // different dashboard process approves an audience change concurrently.
    function snapshot<T>(read: () => T) {
      db.exec('BEGIN')
      try {
        const row = population.get(audienceVersion)
        if (row) {
          subjects = JSON.parse(row.subjects as string)
          audienceVersion = row.version as string
        }
        if (!subjects) throw new Error('Missing approved audience.')
        const result = read()
        db.exec('COMMIT')
        return { ...result, subjects }
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    }
    const list = db.prepare('SELECT entry FROM revisions ORDER BY revision')
    // Selection requests need only current grants. Replay newly committed
    // revisions, including writes by other processes, before every resolution.
    const updates = db.prepare("SELECT revision, version, json_extract(entry, '$.rollout') AS rollout FROM revisions WHERE revision > ? ORDER BY revision")
    const live = new Map<string, Delivery>()
    let seen = 0
    // The check and insertion are a single SQLite statement, even if two
    // operator processes finish computing their previews at the same time.
    const append = db.prepare(`INSERT INTO revisions SELECT ?, ?, ?, ?
      WHERE COALESCE((SELECT version FROM revisions ORDER BY revision DESC LIMIT 1), ?) = ?`)
    const store: Store = {
      async read() {
        return snapshot(() => {
          const entries: RecordEntry[] = list.all().map(row => JSON.parse(row.entry as string))
          return { entries, version: entries.at(-1)?.version ?? initial }
        })
      },
      async live() {
        return snapshot(() => {
          for (const row of updates.all(seen)) {
            if (row.rollout) {
              const rollout: Rollout = JSON.parse(row.rollout as string)
              if (rollout.status === 'live') live.set(rollout.id, { ...rollout, version: row.version as string })
              else live.delete(rollout.id)
            }
            seen = Number(row.revision)
          }
          return { rows: [...live.values()] }
        })
      },
      async append(expected, entry, next) {
        const insert = () => append.run(entry.revision, entry.version, entry.operation, JSON.stringify(entry), initial, expected).changes === 1
        if (entry.action !== 'audience') return insert()
        if (!next || workspace.sample) throw new Error('Missing audience update.')
        db.exec('BEGIN IMMEDIATE')
        try {
          const accepted = insert()
          if (accepted && replace.run(entry.version, JSON.stringify(next)).changes !== 1) throw new Error('Missing audience.')
          db.exec('COMMIT')
          return accepted
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
      },
    }
    return { store, close: () => db.close() }
  } catch (error) {
    db.close()
    throw error
  }
}
