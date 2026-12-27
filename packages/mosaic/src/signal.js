// Accept the host's SDK client. Do not initialize it or set global tags here.
export function signalReporter(client) {
  return tags => {
    client.captureEvent({ message: 'Mosaic tile invocation failed', level: 'error', tags })
  }
}
