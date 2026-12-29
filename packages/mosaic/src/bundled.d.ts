import type { Measurement, MosaicContext } from './client.js'

export interface BundledSelection {
  readonly release: string
  /** Unix time in milliseconds, no later than the session expiry. */
  readonly expiresAt: number
  readonly user?: string
  readonly org?: string
  readonly tiles: readonly { readonly id: string, readonly revision: string }[]
  /** An opted-in base control has measurements and no grants or aliases. */
  readonly measurements?: readonly Measurement[]
}

export interface BundledSnapshot {
  readonly status: 'base' | 'loading' | 'ready' | 'fallback' | 'expired'
  readonly selection: BundledSelection | null
}

export interface BundledContext extends MosaicContext {
  refresh(load: (signal: AbortSignal) => unknown): Promise<void>
  clear(): void
  getSnapshot(): BundledSnapshot
  subscribe(notify: () => void): () => void
}

export function readSelection(value: unknown, release: string): BundledSelection | null
export function createBundledContext(options: {
  release: string
  /** Reject the whole selection if any grant is missing from this build. */
  available?: BundledSelection['tiles']
  onFailure?: MosaicContext['onFailure']
  /** Optional sampled execution reporting for prebundled synchronous functions. */
  onExecution?: MosaicContext['onExecution']
  /** Selection timeout in milliseconds. Defaults to 10 seconds. */
  timeout?: number
}): BundledContext
