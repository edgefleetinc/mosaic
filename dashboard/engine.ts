import { createRollout, rolloutBucket } from '@edgecode/mosaic/rollout'
import type { RolloutRule } from '@edgecode/mosaic/rollout'
import { check, compatible, identifier, isRollout, Problem, restorable, stale, text } from './model.ts'
import type { Account, Audience, AudiencePreview, Board, Client, Coverage, Draft, Edit, Entry, Occurrence, Plan,
  PerformanceReport, Preview, Query, RecordEntry, Result, Rollout, SignalSource, Store, Tile, Workspace, Write } from './model.ts'

function validateSubjects(input: string[]) {
  check(Array.isArray(input) && input.length && input.length <= 50_000, 'Supply 1–50,000 eligible subjects.')
  return [...new Set(input.map(s => text(s, 'Subject', 256)))]
}

export function workspace(input: Workspace): Workspace {
  const subjects = validateSubjects(input?.subjects)
  check(Array.isArray(input.tiles) && input.tiles.length && input.tiles.length <= 64, 'Supply 1–64 catalog tiles.')
  const tiles = input.tiles.map((t: Tile) => ({
    id: identifier(t?.id, 'tile ID'), revision: identifier(t.revision, 'revision'),
    name: text(t.name, 'Function name'), effect: text(t.effect, 'Description', 180),
  }))
  check(new Set(tiles.map(t => t.id)).size === tiles.length, 'Duplicate tile IDs in the catalog.')
  return {
    project: text(input.project, 'Project'), environment: text(input.environment, 'Environment'),
    alias: identifier(input.alias, 'selector alias'), release: text(input.release, 'Release', 128),
    tiles, subjects, sample: input.sample === true,
  }
}

// Rebuild every draft from permitted fields. The caller cannot set status,
// revision, actor, release, grant metadata or eligibility.
export function parsePlan(plan: Plan, tiles: Tile[]): Plan {
  check(plan?.rule && Array.isArray(plan.allowed) && plan.allowed.length > 0, 'Select at least one function.')
  const rule = plan.rule
  let valid: RolloutRule
  if (rule.kind === 'user') {
    valid = { kind: 'user', subject: text(rule.subject, 'Subject', 256) }
  } else if (rule.kind === 'experiment' || rule.kind === 'canary') {
    const key = text(rule.key, 'Assignment key', 128)
    valid = rule.kind === 'experiment' ? { kind: 'experiment', key } : { kind: 'canary', key, percent: rule.percent }
  } else throw new Problem('Choose a rollout strategy.')
  const result = { rule: valid, allowed: [...plan.allowed] }
  try { createRollout(result, tiles) }
  catch { throw new Problem('Check the selected functions and rollout percentage.') }
  return result
}

export function currentRollouts(entries: Entry[]) {
  const rows = new Map<string, Rollout>()
  for (const { rollout } of entries) rows.set(rollout.id, rollout)
  return [...rows.values()]
}

function nextRollout(edit: Edit, entries: Entry[], config: Pick<Workspace, 'tiles'>, eligible: Set<string>): Rollout {
  const id = identifier(edit?.id, 'rollout ID')
  const versions = entries.filter(e => e.rollout.id === id)
  const current = versions.at(-1)?.rollout
  const published = versions.find(e => e.rollout.status === 'live')?.rollout
  if (edit.action === 'restore') {
    const prior = versions.find(e => e.revision === edit.target)
    check(current && prior && restorable(prior.rollout, current, published), 'Choose an earlier revision with a compatible strategy and key.')
    return prior.rollout
  }
  check(current?.status !== 'archived', 'Restore an earlier revision of this archived rollout first.')
  if (edit.action === 'pause' || edit.action === 'resume' || edit.action === 'archive') {
    check(current, 'Rollout not found.')
    if (edit.action === 'pause') check(current.status === 'live', 'Only live rollouts can be paused.')
    if (edit.action === 'resume') check(current.status === 'paused', 'Only paused rollouts can be resumed.')
    if (edit.action === 'archive') check(current.status !== 'live', 'Pause this rollout before archiving it.')
    return { ...current, status: edit.action === 'pause' ? 'paused' : edit.action === 'resume' ? 'live' : 'archived' }
  }
  check(edit.action === 'save' || edit.action === 'publish', 'Unknown action.')
  check(edit.action !== 'save' || !current || current.status === 'draft', 'Only drafts can be saved without publishing.')
  const draft: Draft = edit.draft
  const name = text(draft?.name, 'Rollout name').trim()
  const plan = parsePlan(draft.plan, config.tiles)
  const rule = plan.rule
  if (rule.kind === 'user') check(eligible.has(rule.subject), 'Subject is not in the eligible audience.')
  check(compatible(plan, published), 'A published strategy and assignment key are fixed. Create a new rollout.')
  return { id, name, plan, status: edit.action === 'save' ? 'draft' : 'live' }
}

function population(config: Pick<Workspace, 'tiles' | 'sample'>, subjects: string[]) {
  const { tiles, sample } = config
  const eligible = new Set(subjects)
  // Up to 64 reviewed tiles. A bit per catalog entry makes grant union and
  // equality independent of the number of functions each rule covers.
  const bits = tiles.map((_, i) => 1n << BigInt(i))
  const byId = new Map(tiles.map((tile, i) => [tile.id, bits[i]]))
  const grantsFor = (row: Rollout) => row.plan.allowed.reduce((set, id) => set | byId.get(id)!, 0n)
  // Bounded cache of compiled audience masks, scoped to this fixed catalog and
  // eligibility list. The matcher used by applications remains authoritative.
  const cache = new Map<string, Promise<Uint8Array>>()
  async function mask(row: Rollout) {
    const key = JSON.stringify(row.plan.rule)
    const pending = cache.get(key) ?? calculate()
    cache.delete(key)
    cache.set(key, pending)
    // Keep space for the 64 current rules plus the operator's slider edits.
    if (cache.size > 96) cache.delete(cache.keys().next().value!)
    try { return await pending }
    catch (error) {
      if (cache.get(key) === pending) cache.delete(key)
      throw error
    }
    async function calculate() {
      // Let selection requests run between large batches of new rule previews.
      if (subjects.length > 4096) await new Promise(resolve => setTimeout(resolve, 0))
      const { mask } = await createRollout(row.plan, tiles).preview(subjects)
      return Uint8Array.from(mask, Number)
    }
  }

  async function measure(rows: Rollout[]) {
    const masks = new Map<string, Uint8Array>()
    for (const row of rows) if (row.status === 'live') masks.set(row.id, await mask(row))
    return summarize(rows, masks)
  }

  function summarize(rows: Rollout[], masks: Map<string, Uint8Array>) {
    // Each subject gets the union of matching tile IDs, once per tile, in
    // catalog order. Keep source matches separately to explain overlap.
    const assignments = new BigUint64Array(subjects.length)
    const counts = new Uint8Array(subjects.length)
    for (const row of rows) {
      if (row.status !== 'live') continue
      const selected = masks.get(row.id)!
      const grants = grantsFor(row)
      for (let i = 0; i < subjects.length; i++) {
        if (!selected[i]) continue
        counts[i]++
        assignments[i] |= grants
      }
    }
    const coverage: Coverage = {
      total: subjects.length, reach: counts.filter(Boolean).length, multiple: counts.filter(n => n > 1).length,
      perTile: bits.map(bit => {
        let reached = 0
        for (const set of assignments) if (set & bit) reached++
        return reached
      }),
      ...(sample && { samples: subjects.map((subject, i) => ({ subject, count: counts[i] })) }),
    }
    function audience(row: Rollout): Audience {
      const selected = masks.get(row.id)
      const tested = row.plan.rule.kind !== 'user' ? grantsFor(row) : 0n
      let matched = 0, overlap = 0, controlOverrides = 0
      if (selected) for (let i = 0; i < subjects.length; i++) {
        if (selected[i]) {
          matched++
          if (counts[i] > 1) overlap++
        } else if (tested && (assignments[i] & tested)) {
          controlOverrides++
        }
      }
      return { matched, overlap, controlOverrides }
    }
    function newControlOverride(row: Rollout, previous: Set<string>) {
      const tested = grantsFor(row)
      return masks.get(row.id)!.some((inB, i) => !inB && (assignments[i] & tested) && !previous.has(subjects[i]))
    }
    return { coverage, assignments, masks, audience, newControlOverride }
  }

  function proposal(entries: Entry[], edit: Edit) {
    const rollout = nextRollout(edit, entries, config, eligible)
    const { rule } = rollout.plan
    if (rollout.status === 'live' && rule.kind === 'user') {
      check(eligible.has(rule.subject), 'The target account is no longer eligible.')
    }
    const rows = currentRollouts(entries)
    const next = [...rows.filter(row => row.id !== rollout.id), rollout]
    check(next.filter(row => row.status !== 'archived').length <= 64, 'Archive an unused rollout first. This workspace supports 64 open rollouts.')
    return { rollout, rows, next }
  }

  async function compare(entries: Entry[], edit: Edit): Promise<Preview> {
    const change = proposal(entries, edit)
    return difference(change, await measure(change.rows), await measure(change.next))
  }

  function difference({ rollout, rows, next }: ReturnType<typeof proposal>,
    before: ReturnType<typeof summarize>, after: ReturnType<typeof summarize>): Preview {
    const impact = { added: 0, removed: 0, changed: 0 }
    const changes: Preview['changes'] = []
    for (let i = 0; i < subjects.length; i++) {
      const ids = after.assignments[i]
      const was = before.assignments[i]
      const status = ids === was ? 'same' : !was ? 'added' : !ids ? 'removed' : 'changed'
      if (status !== 'same') impact[status]++
      if (sample) changes.push(status)
    }
    const experiments = next.filter(row => row.plan.rule.kind === 'experiment' && row.status === 'live')
      .flatMap(row => {
        const affected = after.audience(row).controlOverrides
        if (!affected) return []
        // Changing one hotfix recipient can swap two controls while the
        // contaminated count stays the same. Compare actual grants as well.
        const tested = grantsFor(row)
        if (rollout.id !== row.id && !after.masks.get(row.id)!.some((inB, i) =>
          !inB && ((before.assignments[i] ^ after.assignments[i]) & tested))) return []
        const previous = rows.find(r => r.id === row.id)
        return [{
          name: row.name, affected,
          previous: previous ? before.audience(previous).controlOverrides : 0,
        }]
      })
    return {
      rollout, impact, experiments, coverage: after.coverage, audience: after.audience(rollout),
      ...(sample && { changes, matches: Array.from(after.masks.get(rollout.id) ?? new Uint8Array(subjects.length), Boolean) }),
    }
  }

  async function inspect(subject: string, rows: Rollout[]): Promise<Account> {
    check(eligible.has(subject), 'Subject is not in the eligible audience.')
    const sources = new Map<string, string[]>()
    const experiments: Account['experiments'] = []
    for (const row of rows) {
      if (row.status !== 'live') continue
      const grants = await createRollout(row.plan, tiles).resolve(subject)
      if (row.plan.rule.kind === 'experiment') experiments.push({ id: row.id, arm: grants ? 'B' : 'A' })
      for (const { id } of grants ?? []) sources.set(id, [...(sources.get(id) ?? []), row.id])
    }
    const grants = tiles.filter(t => sources.has(t.id)).map(({ id }) => ({ id, sources: sources.get(id)! }))
    return { subject, grants, experiments }
  }

  // Only the browser sandbox has individual matches. Compile a key once,
  // then move the cutoff synchronously in the same render as the slider.
  async function prepare(board: Board, key?: string) {
    check(sample, 'Account previews require a synthetic workspace.')
    const entries = board.history.filter(isRollout).reverse()
    const masks = new Map<string, Uint8Array>()
    for (const item of board.items) {
      if (item.matches) masks.set(item.rollout.id, Uint8Array.from(item.matches, Number))
    }
    const before = summarize(currentRollouts(entries), masks)
    const buckets = key ? await Promise.all(subjects.map(subject => rolloutBucket(key, subject))) : []
    return (edit: Edit) => {
      const change = proposal(entries, edit)
      const { id, plan: { rule } } = change.rollout
      check(edit.action === 'publish' && (rule.kind === 'user' || rule.key === key), 'Unexpected preview rule.')
      const matches = rule.kind === 'user'
        ? Uint8Array.from(subjects, subject => Number(subject === rule.subject))
        : Uint8Array.from(buckets, bucket => Number(bucket < (rule.kind === 'experiment' ? 50 : rule.percent)))
      const next = new Map(masks).set(id, matches)
      return difference(change, before, summarize(change.next, next))
    }
  }

  return { eligible, compare, inspect, measure, prepare }
}

export function prepareSamplePreview(board: Board, key?: string) {
  const samples = board.coverage.samples
  check(samples, 'Account previews require a synthetic workspace.')
  return population({ tiles: board.catalog.tiles, sample: true }, samples.map(s => s.subject)).prepare(board, key)
}

async function digest(value: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(value))
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    byte => byte.toString(16).padStart(2, '0')).join('')
}

type Access = {
  actor: string, writable: boolean,
  readAudience?: () => Promise<string[]>,
  signal?: SignalSource,
}

export function createManager(config: Workspace, store: Store, access: Access) {
  const { project, environment, release, tiles, sample } = config
  const actor = text(access.actor, 'Operator')
  const catalog = { project, environment, release, tiles }
  const canUpdateAudience = !sample && !!access.readAudience && access.writable
  // Capture the approved list with each snapshot. Never reuse a membership
  // mask on a different list, even while another request is still in flight.
  const populations = new WeakMap<string[], ReturnType<typeof population>>()
  function active(subjects = config.subjects) {
    let data = populations.get(subjects)
    if (!data) {
      data = population(config, subjects)
      populations.set(subjects, data)
    }
    return data
  }

  async function board(): Promise<Board> {
    const { entries, version, subjects } = await store.read()
    const rows = currentRollouts(entries.filter(isRollout))
    const { coverage, audience, masks } = await active(subjects).measure(rows)
    return {
      catalog, version, actor, writable: access.writable, coverage, canUpdateAudience,
      items: rows.map(rollout => ({
        rollout, audience: audience(rollout),
        ...(sample && masks.has(rollout.id) && { matches: Array.from(masks.get(rollout.id)!, Boolean) }),
      })),
      history: entries.map(({ operation, fingerprint, version, ...entry }) => entry).reverse(),
      signal: access.signal ? sample ? 'sample' : 'connected' : 'off',
    }
  }

  async function audienceChange(entries: Entry[], subjects: string[], reviewed?: string) {
    if (!canUpdateAudience || !access.readAudience) throw new Problem('Audience updates are unavailable.', 403)
    const next = validateSubjects(await access.readAudience())
    const hash = await digest(next)
    if (reviewed !== undefined && hash !== reviewed) throw new Problem('The audience file changed. Review it again.', 409)
    const before = active(subjects)
    const after = active(next)
    const rows = currentRollouts(entries)
    const old = await before.measure(rows)
    const current = await after.measure(rows)
    // Retained subjects keep the same buckets. Compare by ID, never by
    // position, so a reordered file cannot inflate the membership delta.
    let joined = 0, left = 0
    const impact = { added: 0, changed: 0, removed: 0 }
    next.forEach((id, i) => {
      if (!before.eligible.has(id)) { joined++; if (current.assignments[i]) impact.added++ }
    })
    subjects.forEach((id, i) => {
      if (!after.eligible.has(id)) { left++; if (old.assignments[i]) impact.removed++ }
    })
    const hotfixes = rows.flatMap(row => {
      const { rule } = row.plan
      if (row.status !== 'live' || rule.kind !== 'user') return []
      const eligible = after.eligible.has(rule.subject)
      return before.eligible.has(rule.subject) === eligible ? [] : [{ name: row.name, eligible }]
    })
    const experiments = rows.filter(row => row.plan.rule.kind === 'experiment' && row.status === 'live')
      .flatMap(row => {
        const affected = current.audience(row).controlOverrides
        if (!affected) return []
        const previous = old.audience(row).controlOverrides
        // Equal counts can hide a change of control accounts. Existing
        // subjects keep their buckets and grants, so only new IDs can add one.
        if (previous === affected && !current.newControlOverride(row, before.eligible)) return []
        return [{ name: row.name, previous, affected }]
      })
    const preview: AudiencePreview = {
      digest: hash, joined, left, total: next.length, coverage: current.coverage, impact, hotfixes, experiments,
    }
    return { next, preview }
  }

  async function commit(write: Write) {
    if (!access.writable) throw new Problem('Read-only access.', 403)
    const operation = identifier(write?.operation, 'operation ID')
    const { edit, expected } = write
    const reason = text(write.reason, 'Reason', 240).trim()
    const fingerprint = await digest([expected, actor, edit, reason])
    function replay(entries: RecordEntry[]) {
      const found = entries.find(row => row.operation === operation)
      if (found && found.fingerprint !== fingerprint) throw stale()
      return !!found
    }
    const { entries, version, subjects } = await store.read()
    if (replay(entries)) return
    if (expected !== version) throw stale()
    const plans = entries.filter(isRollout)
    const revision = { revision: entries.length + 1, version: crypto.randomUUID(), operation, fingerprint, actor, reason }
    let entry: RecordEntry
    let nextSubjects: string[] | undefined
    if (edit?.action === 'audience') {
      check(subjects && typeof edit.digest === 'string', 'Review the audience before updating it.')
      const { next, preview } = await audienceChange(plans, subjects, edit.digest)
      const { joined, left, total, impact, coverage } = preview
      check(joined || left, 'The audience has not changed.')
      entry = { ...revision, action: 'audience', at: Date.now(), joined, left, total, impact, reach: coverage.reach }
      nextSubjects = next
    } else {
      const { rollout, impact, coverage } = await active(subjects).compare(plans, edit)
      const current = currentRollouts(plans).find(r => r.id === rollout.id)
      check(JSON.stringify(current) !== JSON.stringify(rollout), 'There are no changes to apply.')
      entry = { ...revision, at: Date.now(), rollout, action: edit.action, impact, reach: coverage.reach,
        ...(edit.action === 'restore' && { target: edit.target }) }
    }
    if (!await store.append(expected, entry, nextSubjects) && !replay((await store.read()).entries)) throw stale()
  }

  async function run(query: Query): Promise<Board | Preview | Account | Occurrence | AudiencePreview | PerformanceReport> {
    if (query?.kind === 'read') return board()
    if (query?.kind === 'write') { await commit(query.write); return board() }
    if (query?.kind === 'signal') {
      check(access.signal, 'Signal is not configured.')
      check(/^[a-z0-9][a-z0-9_-]{0,99}$/i.test(identifier(query.issue, 'issue ID')) &&
        /^[a-z0-9_][a-z0-9_-]{0,63}$/i.test(identifier(query.event, 'event ID')), 'Enter an issue and an event ID.')
      return access.signal.lookup(query.issue, query.event)
    }
    check(query?.kind === 'preview' || query?.kind === 'account' || query?.kind === 'audience' ||
      query?.kind === 'performance', 'Unknown request.')
    const { version, entries, subjects } = await store.read()
    if (query.expected !== version) throw stale()
    const plans = entries.filter(isRollout)
    if (query.kind === 'performance') {
      check(access.signal, 'Signal is not configured.')
      check([1, 24, 168, 720].includes(query.hours), 'Choose a supported time window.')
      const entry = plans.find(e => e.revision === query.revision)
      const tile = tiles.find(t => t.id === query.tile)
      check(entry?.rollout.status === 'live' && tile && entry.rollout.plan.allowed.includes(tile.id),
        'Choose a published revision and one of its functions.')
      return access.signal.performance(entry, tile, query.hours)
    }
    if (query.kind === 'audience') return (await audienceChange(plans, subjects ?? config.subjects)).preview
    const { compare, inspect, eligible } = active(subjects)
    if (query.kind === 'preview') return compare(plans, query.edit)
    const rows = currentRollouts(plans)
    if (!query.edit) return inspect(query.subject, rows)
    const next = nextRollout(query.edit, plans, config, eligible)
    return inspect(query.subject, [...rows.filter(r => r.id !== next.id), next])
  }

  async function liveSnapshot() {
    if (store.live) return store.live()
    const { entries, subjects } = await store.read()
    const latest = new Map(entries.filter(isRollout).map(e => [e.rollout.id, { ...e.rollout, version: e.version }]))
    return { rows: [...latest.values()].filter(row => row.status === 'live'), subjects }
  }

  // Use one approved audience and one set of grants for both delivery and
  // attribution. No Signal I/O, raw user IDs, rollout names or keys here.
  async function selection(subject: string, measure = false) {
    const { rows, subjects } = await liveSnapshot()
    const { eligible, inspect } = active(subjects)
    if (!eligible.has(subject)) return { tiles: [] }
    const { grants } = await inspect(subject, rows)
    const sources = new Map(grants.map(g => [g.id, g.sources]))
    const selected = tiles.filter(t => sources.has(t.id)).map(({ id, revision }) => ({ id, revision }))
    const key = access.signal?.routeKey
    if (!measure || !key) return { tiles: selected }
    const routes = new Map<string, string[]>()
    for (const row of rows) {
      const { allowed, rule } = row.plan
      const matched = sources.get(allowed[0])?.includes(row.id)
      // Never invent a control group for a one-person repair. Omit controls
      // getting any tested function from another source, even on other tiles.
      if (!matched && (rule.kind === 'user' || allowed.some(id => sources.has(id)))) continue
      for (const id of allowed) {
        const target = routes.get(id) ?? []
        target.push(key(row.version, tiles.find(t => t.id === id)!))
        routes.set(id, target)
      }
    }
    const measurements = tiles.flatMap(({ id, revision }) => {
      const keys = routes.get(id)
      return keys ? [{ id, revision, routes: keys }] : []
    })
    return { tiles: selected, measurements }
  }

  return {
    request: (<Q extends Query>(query: Q) => run(query) as Promise<Result<Q>>) satisfies Client['request'],
    selection,
    async grants(subject: string) { return (await selection(subject)).tiles },
  }
}
