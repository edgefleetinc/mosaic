declare module 'mosaic:original' {
  /** Use the base module type, e.g. original<typeof import('./queue')>(). */
  export function original<T>(): T
}

declare module 'mosaic:runtime' {
  export interface SelectedTile {
    readonly id: string
    readonly revision: string
    readonly target: string
    readonly operation: 'replace' | 'wrap' | 'append'
    readonly slot?: string
    readonly exports: readonly string[]
  }
  /** Selected modules in composition order for this request or document. */
  export function getMosaicTiles(): readonly SelectedTile[]
  export function MosaicHead(): import('react').ReactElement
  export function MosaicSlot(props: { name: string, children?: import('react').ReactNode }): import('react').ReactElement
}

declare module 'mosaic:server' {
  /** Returned only after the host has authenticated and authorized this request. */
  export interface Assignment {
    user?: string
    org?: string
    /** Stable, opaque, random value scoped to this session and active membership. */
    binding: string
    /** Change when the assignment or membership changes. */
    version: string
    /** Explicit tile IDs authorized in this project and environment. */
    allowed: readonly string[]
  }

  export function withMosaic<Args extends unknown[]>(
    handler: { fetch(request: Request, ...args: Args): Response | Promise<Response> },
    options: {
      resolve(request: Request): Assignment | null | Promise<Assignment | null>
      onFailure?: import('@edgecode/mosaic').MosaicContext['onFailure']
    }
  ): { fetch(request: Request, ...args: Args): Promise<Response> }
}

declare module 'mosaic:client' {
  /** Same-origin fetch for requests that must match the active document. */
  export const mosaicFetch: typeof fetch
  export function hydrateMosaic(
    mount: () => void,
    options?: { onFailure?: import('@edgecode/mosaic').MosaicContext['onFailure'], timeout?: number }
  ): Promise<void>
  export function discardMosaic(): void
}
