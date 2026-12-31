import type { RolloutRule } from '@edgecode/mosaic/rollout'

export type Tile = { id: string, revision: string, name: string, effect: string }
export type Catalog = { project: string, environment: string, release: string, tiles: Tile[] }
export type Workspace = Catalog & { subjects: string[], alias: string, sample: boolean }
export type Plan = { rule: RolloutRule, allowed: string[] }
export type Draft = { name: string, plan: Plan }
export type Status = 'live' | 'paused' | 'draft' | 'archived'
export type Rollout = Draft & { id: string, status: Status }
export type Edit =
  | { id: string, action: 'publish' | 'save', draft: Draft }
  | { id: string, action: 'pause' | 'resume' | 'archive' }
  | { id: string, action: 'restore', target: number }
export type Write = { expected: string, edit: Edit | { action: 'audience', digest: string }, reason: string, operation: string }
export type Impact = { added: number, changed: number, removed: number }
type Revision = { revision: number, at: number, actor: string, reason: string, reach: number, impact: Impact }
export type Entry = Revision & { action: Edit['action'], rollout: Rollout, target?: number }
type AudienceChange = { joined: number, left: number, total: number }
export type History = Entry | (Revision & AudienceChange & { action: 'audience' })
export type AudiencePreview = AudienceChange & {
  digest: string, impact: Impact, coverage: Coverage, hotfixes: { name: string, eligible: boolean }[],
  experiments: Preview['experiments']
}
export type RecordEntry = History & { operation: string, fingerprint: string, version: string }
export type Delivery = Rollout & { version: string }
export type Store = {
  read(): Promise<{ version: string, entries: RecordEntry[], subjects?: string[] }>
  live?(): Promise<{ rows: Delivery[], subjects: string[] }>
  append(expected: string, entry: RecordEntry, subjects?: string[]): Promise<boolean>
}
export type Coverage = {
  total: number, reach: number, multiple: number, perTile: number[],
  // Individual membership only exists in the synthetic workspace.
  samples?: { subject: string, count: number }[]
}
export type Audience = { matched: number, overlap: number, controlOverrides: number }
export type Preview = {
  rollout: Rollout, coverage: Coverage, audience: Audience, impact: Impact,
  experiments: { name: string, affected: number, previous: number }[],
  // First-seen order of the synthetic subjects only.
  changes?: ('added' | 'changed' | 'removed' | 'same')[]
  matches?: boolean[]
}
export type Board = {
  catalog: Catalog, version: string, history: History[], coverage: Coverage, canUpdateAudience: boolean,
  items: { rollout: Rollout, audience: Audience, matches?: boolean[] }[],
  actor: string, writable: boolean, signal: 'sample' | 'connected' | 'off'
}
export type Account = {
  subject: string, grants: { id: string, sources: string[] }[],
  experiments: { id: string, arm: 'A' | 'B' }[]
}
export type Occurrence = {
  issue: string, event: string, tile: string, revision: string, phase?: string, outcome?: string
}
export type Hours = 1 | 24 | 168 | 720
export type Metrics = {
  calls: number, errors: number, p50: number, p95: number, p99: number, url?: string, trace?: string
}
export type PerformanceReport = {
  source: 'sample' | 'local' | 'recent' | 'indexed', hours: number, readAt: number,
  base?: Metrics, override?: Metrics, ignoredOperations?: true
}
export type SampleRun = (revision: number, tile: string) => PerformanceReport
export type SignalSource = {
  lookup(issue: string, event: string): Promise<Occurrence>
  performance(entry: RecordEntry & Entry, tile: Tile, hours: Hours): Promise<PerformanceReport>
  routeKey?(version: string, tile: Tile): string
}
export type Query =
  | { kind: 'read' }
  | { kind: 'audience', expected: string }
  | { kind: 'preview', expected: string, edit: Edit }
  | { kind: 'write', write: Write }
  | { kind: 'account', expected: string, subject: string, edit?: Edit }
  | { kind: 'signal', issue: string, event: string }
  | { kind: 'performance', expected: string, revision: number, tile: string, hours: Hours }
export type Result<Q extends Query> = Q extends { kind: 'account' } ? Account
  : Q extends { kind: 'audience' } ? AudiencePreview
  : Q extends { kind: 'preview' } ? Preview
  : Q extends { kind: 'signal' } ? Occurrence
  : Q extends { kind: 'performance' } ? PerformanceReport : Board
export type Client = {
  mode: 'demo' | 'memory' | 'server'
  profile?: { name: string, email: string }
  request<Q extends Query>(query: Q): Promise<Result<Q>>
  login?(token: string): void
  logout(): void
  subscribe?(listener: () => void): () => void
  resetSample?(expected: string): Promise<void>
  simulate?(account: Account): string
  runSample?(expected: string): Promise<SampleRun>
}

export const isRollout = <T extends History>(entry: T): entry is T & Entry => entry.action !== 'audience'

export function compatible(plan: Plan, published?: Rollout) {
  const original = published?.plan.rule
  const { rule } = plan
  return !original || (rule.kind === original.kind &&
    (original.kind === 'user' || (rule.kind !== 'user' && rule.key === original.key)))
}

// A draft might predate a change to the strategy or key made before the
// first launch. Keep that revision visible without restoring an unusable draft.
export function restorable(prior: Rollout, current: Rollout, published?: Rollout) {
  return prior.status !== 'archived' && JSON.stringify(prior) !== JSON.stringify(current) &&
    compatible(prior.plan, published)
}

export class Problem extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}
export const stale = () => new Problem('This workspace changed. Reload and review the latest version before applying.', 409)
export function check(value: unknown, message: string): asserts value {
  if (!value) throw new Problem(message)
}
export function text(value: unknown, label: string, max = 80): string {
  check(typeof value === 'string' && value.trim() && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value),
    label + ' must contain 1–' + max + ' printable characters.')
  return value
}
export function identifier(value: unknown, label: string): string {
  check(typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value), 'Invalid ' + label + '.')
  return value
}
