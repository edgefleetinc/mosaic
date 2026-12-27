import type { Plugin } from 'vite'

interface Tile {
  file: string
  id: string
  revision: string
}

export function mosaic(options: {
  /** Path to the application module exporting context.current() and optional onFailure(). */
  context: string
  /** These files and their aliases are visible to anyone who downloads the build. */
  publicTiles: Tile[]
} | {
  /** Only the server catalog may contain these files. Use with the Node request handler. */
  privateTiles: (Tile & { slot?: string })[]
  release: string
}): Plugin
