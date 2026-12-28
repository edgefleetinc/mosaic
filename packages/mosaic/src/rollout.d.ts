import type { BundledSelection } from './bundled.js'

export type RolloutRule =
  | { kind: 'user', subject: string }
  | { kind: 'canary', key: string, percent: number }
  | { kind: 'experiment', key: string }

export interface RolloutPlan {
  rule: RolloutRule | null
  allowed: readonly string[]
}

export interface RolloutPreview {
  total: number
  affected: number
  added: number
  removed: number
  /** Still selected, with a different set of tile IDs or revisions. */
  changed: number
  /** One flag per distinct subject in first-seen order. */
  mask: boolean[]
}

/** Stable 0–99 bucket for a unique experiment/rollout key and verified subject. */
export function rolloutBucket(key: string, subject: string): Promise<number>
/** True for the targeted user, a canary participant or the B arm of a 50/50 test. */
export function matchesRollout(subject: string, rule: RolloutRule | null): Promise<boolean>
/** Snapshot an operator's rule and tile IDs against the trusted build catalog. */
export function createRollout(plan: RolloutPlan, available: BundledSelection['tiles']): Rollout
export interface Rollout {
  readonly tiles: BundledSelection['tiles']
  resolve(subject: string): Promise<BundledSelection['tiles'] | null>
  preview(subjects: readonly string[], previous?: Rollout | null): Promise<RolloutPreview>
}
