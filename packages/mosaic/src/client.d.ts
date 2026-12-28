export interface MosaicContext {
  current(): { user?: string, org?: string, tiles?: readonly { id: string, revision: string }[] }
  onFailure?(tags: Record<string, string>): void | Promise<void>
}

/** Bind a compiled public function to an independent client session. */
export function bindContext<T extends (...args: never[]) => unknown>(fn: T, context: MosaicContext): T

/** Selected public override, or null for base and unregistered functions. Does not invoke fn. */
export function inspectOverride(fn: (...args: never[]) => unknown): Readonly<{
  id: string, revision: string, scope: 'user' | 'org'
}> | null
