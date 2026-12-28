import type { WebContents } from 'electron'

/** Main process only. Dispose this handler before registering another on the same window. */
export function handleMosaicSelection(contents: WebContents, options: {
  /** Exact, trusted URL of the top-level renderer. */
  url: string
  release: string
  /** Defaults to mosaic:selection. Use one dedicated channel per independent view. */
  channel?: string
  /** Read the session belonging to this window. Return null for base behavior. */
  resolve: () => unknown
}): () => void
