// Accept the host's SDK client. Do not initialize it or set global tags here.
export function signalReporter(client) {
  return async tags => {
    const stale = tags['mosaic.outcome'] === 'rejected'
    await client.captureEvent({
      message: stale ? 'Mosaic selection changed' : 'Mosaic ' + tags['mosaic.phase'] + ' failed',
      level: stale ? 'warning' : 'error',
      tags,
    })
  }
}
