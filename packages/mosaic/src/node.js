import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { compose } from './private-runtime.js'
import { namespace, artifactPath, manifestPath, recovery, describeTile, selectionHeader } from './protocol.js'
import { report } from './report.js'

const requests = new AsyncLocalStorage()

export function current() {
  const scope = requests.getStore()
  if (!scope) throw new Error('Render inside the Mosaic request handler')
  return scope
}

// A lazy stream may be pulled by the HTTP adapter after fetch() returned.
// Re-enter the same scope for each read, preserving cancellation/backpressure.
function scopedBody(body, scope) {
  const reader = body.getReader()
  return new ReadableStream({
    async pull(controller) {
      const { done, value } = await requests.run(scope, () => reader.read())
      if (done) controller.close()
      else controller.enqueue(value)
    },
    cancel: reason => requests.run(scope, () => reader.cancel(reason)),
  }, { highWaterMark: 0 })
}

function protect(response, scope) {
  const headers = new Headers(response.headers)
  headers.set('Cache-Control', 'private, no-store')
  const vary = (headers.get('Vary') ?? '').toLowerCase().split(',').map(value => value.trim())
  for (const header of ['Cookie', 'Authorization']) {
    if (!vary.includes('*') && !vary.includes(header.toLowerCase())) headers.append('Vary', header)
  }
  headers.set('Cross-Origin-Resource-Policy', 'same-origin')
  headers.set('X-Content-Type-Options', 'nosniff')
  const body = scope && response.body ? scopedBody(response.body, scope) : response.body
  return new Response(body, { status: response.status, statusText: response.statusText, headers })
}

function selected(catalog, principal) {
  if (!principal) return { snapshot: 'base', tiles: [] }
  const { binding, version, user, org, allowed } = principal
  if (!binding || typeof binding !== 'string' || !version || typeof version !== 'string' ||
      !Array.isArray(allowed)) throw new Error('Incomplete Mosaic assignment')
  const tiles = catalog.tiles.filter(tile =>
    allowed.includes(tile.id) && (tile.scope === 'org' ? org : user) === tile.key)
  if (!tiles.length) return { snapshot: 'base', tiles }
  const snapshot = createHash('sha256').update(JSON.stringify([
    catalog.release, binding, version, user, org, tiles.map(t => [t.id, t.revision, t.hash, t.target, t.slot]),
  ])).digest('hex')
  return { snapshot, tiles }
}

function privateResponse(request, path, catalog, { snapshot, tiles }) {
  const site = request.headers.get('Sec-Fetch-Site')
  if (request.method !== 'GET' || !tiles.length || (site && site !== 'same-origin')) {
    return new Response(null, { status: 404 })
  }
  if (path === manifestPath(snapshot)) {
    return Response.json({
      schema: 1, release: catalog.release, snapshot,
      tiles: tiles.map(tile => ({ ...describeTile(tile), hash: tile.hash })),
    })
  }
  const tile = tiles.find(t => artifactPath(snapshot, t) === path)
  return tile
    ? new Response(tile.source, { headers: { 'Content-Type': 'text/javascript; charset=utf-8' } })
    : new Response(null, { status: 404 })
}

// The host checks cookies, account membership and assignments on *each*
// request. The snapshot pins the authorized selection, never a capability.
export function withMosaic(handler, { catalog, resolve, onFailure }) {
  return {
    async fetch(request, ...args) {
      const url = new URL(request.url)
      const isPrivate = url.pathname.startsWith(namespace)
      const expected = isPrivate ? null : request.headers.get(selectionHeader)
      const recovering = !isPrivate && request.method === 'GET' && url.searchParams.get(recovery) === '1'
      if (recovering) {
        // The client removes this flag before mounting its router as well.
        url.searchParams.delete(recovery)
        request = new Request(url, request)
      }
      let selection
      try {
        // Recovery is already pinned to base. Avoid retrying an unavailable
        // assignment service on the one request intended to bypass it.
        const principal = recovering ? null : await resolve(request)
        selection = selected(catalog, expected === 'base' ? null : principal)
      } catch {
        report(onFailure, { 'mosaic.phase': 'resolve', 'mosaic.outcome': 'fallback' })
        selection = selected(catalog, null)
      }
      if (isPrivate) return protect(privateResponse(request, url.pathname, catalog, selection))
      // Treat the browser snapshot as a precondition, never as a grant.
      // Reject stale requests before executing any host actions.
      if (expected !== null && expected !== selection.snapshot) {
        report(onFailure, { 'mosaic.phase': 'resolve', 'mosaic.outcome': 'rejected' })
        return protect(new Response('Mosaic selection changed. Reload the page.', { status: 409 }))
      }
      const scope = compose(selection.snapshot, selection.tiles, onFailure)
      return requests.run(scope, async () => protect(await handler.fetch(request, ...args), scope))
    },
  }
}
