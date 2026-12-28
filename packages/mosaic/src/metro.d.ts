import type { PublicOptions } from './options.js'

/** Wrap a Metro 0.88 config after setting up the host's resolver. */
export function withMosaic<T extends { projectRoot: string, resolver: object }>(
  config: T,
  options: PublicOptions
): T
