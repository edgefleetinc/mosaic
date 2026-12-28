import type { Plugin } from 'vite'
import type { PublicOptions, Tile } from './options.js'

export function mosaic(options: PublicOptions | {
  /** Only the server catalog may contain these files. Use with the Node request handler. */
  privateTiles: (Tile & { slot?: string })[]
  release: string
  publicTiles?: never
}): Plugin
