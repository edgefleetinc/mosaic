/** Opaque route keys for one eligible tile. They never grant an override. */
export interface Measurement {
  readonly id: string
  readonly revision: string
  readonly routes: readonly string[]
}

export interface Execution {
  readonly routes: readonly string[]
  readonly arm: 'base' | 'override'
  readonly durationMs: number
  readonly failed: boolean
}

export interface MosaicContext {
  current(): { user?: string, org?: string, tiles?: readonly { id: string, revision: string }[], measurements?: readonly Measurement[] }
  onFailure?(tags: Record<string, string>): void | Promise<void>
  onExecution?(observation: Execution): void | Promise<void>
}

/** Bind a compiled public function to an independent client session. */
export function bindContext<T extends (...args: never[]) => unknown>(fn: T, context: MosaicContext): T

/** Selected public override, or null for base and unregistered functions. Does not invoke fn. */
export function inspectOverride(fn: (...args: never[]) => unknown): Readonly<{
  id: string, revision: string, scope: 'user' | 'org'
}> | null
