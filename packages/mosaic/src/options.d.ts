export interface Tile {
  file: string
  id: string
  revision: string
}

export interface PublicOptions {
  /** Application module exporting context.current() and optional onFailure(). */
  context: string
  /** These files and their aliases are visible to anyone who downloads the build. */
  publicTiles: Tile[]
  privateTiles?: never
}
