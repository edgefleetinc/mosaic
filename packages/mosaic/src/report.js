// Optional observability cannot change application control flow.
export function report(onFailure, tags) {
  if (!onFailure) return
  try { Promise.resolve(onFailure(tags)).catch(() => {}) } catch {}
}

export function reportTileFailure(onFailure, tile, phase, outcome) {
  report(onFailure, {
    'mosaic.tile': tile.id,
    'mosaic.revision': tile.revision,
    'mosaic.operation': tile.operation ?? 'replace',
    'mosaic.phase': phase,
    'mosaic.outcome': outcome,
  })
}
