import type { MosaicContext } from './client.js'

export function signalReporter(client: {
  captureEvent(event: { message: string, level: 'error', tags: Record<string, string> }): unknown
}): NonNullable<MosaicContext['onFailure']>
