import type { MosaicContext } from './client.js'

export function signalReporter(client: {
  captureEvent(event: { message: string, level: 'error' | 'warning', tags: Record<string, string> }): unknown
}): NonNullable<MosaicContext['onFailure']>
