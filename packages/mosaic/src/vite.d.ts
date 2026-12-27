import type { Plugin } from 'vite'

export function mosaic(options: {
  /** Path to the application module exporting context.current() and optional onFailure(). */
  context: string
  /** These files and their aliases are visible to anyone who downloads the build. */
  publicTiles: Array<{ file: string, id: string, revision: string }>
}): Plugin
