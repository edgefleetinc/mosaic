import { createBundledContext } from '@edgecode/mosaic/bundled'
import { onFailure } from './diagnostics'
import catalog from './catalog.json'

function session() {
  return createBundledContext({
    release: catalog.release,
    available: catalog.tiles,
    onFailure,
    timeout: 5000,
  })
}

// The app's original imports use this context. The demo also keeps a second,
// independently authenticated session live alongside it.
export const context = session()
export const control = session()
