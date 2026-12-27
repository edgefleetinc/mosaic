// Only opaque, checked URL segments ever reach the dynamic import.
export const namespace = '/_mosaic/'
export const recovery = '__mosaic_base'
export const selectionHeader = 'X-Mosaic-Snapshot'
export const sibling = /\.(user|org)\.([a-zA-Z0-9_-]+)(\.append)?(\.tsx?)$/
export const token = /^[A-Za-z0-9_-]{1,128}$/
export const digest = /^[a-f0-9]{64}$/
export const manifestPath = snapshot => namespace + snapshot + '/manifest.json'
export const artifactPath = (snapshot, tile) =>
  namespace + snapshot + '/' + tile.id + '/' + tile.hash + '.js'

// Allowlist metadata for both the manifest and the host's diagnostics.
export function describeTile({ id, revision, target, slot, operation, exports = [] }) {
  return Object.freeze({ id, revision, target, slot, operation, exports: Object.freeze([...exports]) })
}
