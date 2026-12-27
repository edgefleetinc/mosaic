import { compose } from './private-runtime.js'
import { artifactPath, manifestPath, token, digest, recovery, selectionHeader } from './protocol.js'
import { report, reportTileFailure } from './report.js'

let active
let pending
class TileLoadError extends Error {
  constructor(tile) {
    super('Unavailable Mosaic module')
    this.tile = tile
  }
}

export function current() {
  if (!active) throw new Error('Call hydrateMosaic before rendering')
  return active
}

// Server functions must see the same selection as the current document.
// Keep the opaque snapshot on this origin, including on HTTP redirects.
export async function mosaicFetch(input, init) {
  const request = new Request(input, init)
  if (new URL(request.url).origin !== location.origin || request.mode === 'no-cors') {
    throw new Error('Mosaic requires a same-origin request with custom headers')
  }
  request.headers.set(selectionHeader, current().snapshot)
  return fetch(request, { redirect: 'error' })
}

async function load(snapshot, signal, release) {
  if (!digest.test(snapshot)) throw new Error('Invalid snapshot')
  const url = manifestPath(snapshot)
  const init = { signal, credentials: 'same-origin', cache: 'no-store', redirect: 'error' }
  const response = await fetch(url, init)
  if (!response.ok) throw new Error('Unavailable snapshot')
  const manifest = await response.json()
  if (manifest.schema !== 1 || manifest.release !== release || manifest.snapshot !== snapshot ||
      !Array.isArray(manifest.tiles) || !manifest.tiles.length) {
    throw new Error('Invalid manifest')
  }
  const ids = new Set()
  for (const tile of manifest.tiles) {
    if (typeof tile.id !== 'string' || !token.test(tile.id) || ids.has(tile.id) ||
        typeof tile.hash !== 'string' || !digest.test(tile.hash) ||
        typeof tile.revision !== 'string' || !token.test(tile.revision) ||
        !['append', 'wrap', 'replace'].includes(tile.operation) ||
        typeof tile.target !== 'string' || !tile.target ||
        !Array.isArray(tile.exports) || tile.exports.some(name => typeof name !== 'string') ||
        (tile.operation === 'append' ? typeof tile.slot !== 'string' || !tile.slot : tile.slot !== undefined)) {
      throw new Error('Invalid tile')
    }
    ids.add(tile.id)
  }
  const tiles = await Promise.all(manifest.tiles.map(async tile => {
    const path = artifactPath(snapshot, tile)
    try {
      const { default: factory } = await import(/* @vite-ignore */ path)
      if (typeof factory !== 'function') throw new Error('Invalid tile module')
      return { ...tile, factory }
    } catch {
      throw new TileLoadError(tile)
    }
  }))
  // Dynamic import cannot be cancelled. Do not activate late modules after
  // account changes or a revocation while the download was pending.
  signal.throwIfAborted()
  const confirmed = await fetch(url, init)
  if (!confirmed.ok || (await confirmed.json()).snapshot !== snapshot) throw new Error('Stale snapshot')
  return tiles
}

export function discardMosaic() {
  pending?.abort()
  pending = undefined
  active = undefined
}

// Keep the history guard even if the host discards the selection explicitly
// just before navigating away. The same listener is registered only once.
function onPageHide(event) {
  discardMosaic()
  if (event.persisted) {
    document.body.hidden = true
    window.addEventListener('pageshow', () => location.reload(), { once: true })
  }
}

// This is a document-level bootstrap. On account changes the host must start
// a fresh document, just as for a change of signed-in identity in the app.
export async function hydrateMosaic(mount, { release, onFailure, timeout = 10000 } = {}) {
  discardMosaic()
  const attempt = pending = new AbortController()
  const snapshot = document.querySelector('meta[name="mosaic-snapshot"]')?.content
  const signal = AbortSignal.any([attempt.signal, AbortSignal.timeout(timeout)])
  window.addEventListener('pagehide', onPageHide, { once: true })
  try {
    const tiles = snapshot === 'base' ? [] : await Promise.race([
      load(snapshot, signal, release),
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })),
    ])
    if (attempt.signal.aborted) return
    active = compose(snapshot, tiles, onFailure)
    const url = new URL(location.href)
    if (snapshot === 'base' && url.searchParams.get(recovery) === '1') {
      url.searchParams.delete(recovery)
      history.replaceState(history.state, '', url)
    }
  } catch (error) {
    if (attempt.signal.aborted) return
    attempt.abort()
    if (error instanceof TileLoadError) reportTileFailure(onFailure, error.tile, 'load', 'fallback')
    else report(onFailure, { 'mosaic.phase': 'load', 'mosaic.outcome': 'fallback' })
    const url = new URL(location.href)
    document.body.replaceChildren()
    if (url.searchParams.get(recovery) === '1') {
      document.body.textContent = 'Unable to start the application. Please reload.'
      return
    }
    url.searchParams.set(recovery, '1')
    location.replace(url.href)
    return
  }
  return mount()
}
