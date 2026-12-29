import type { MosaicContext } from './client.js'

export function signalReporter(client: {
  captureEvent(event: { message: string, level: 'error' | 'warning', tags: Record<string, string> }): unknown
}): NonNullable<MosaicContext['onFailure']>

/** Sample observed function calls at a fixed rate (0–1), independent of outcome. */
export function signalPerformance(client: {
  captureEvent(event: {
    type: 'transaction', transaction: string, start_timestamp: number, timestamp: number,
    contexts: { trace: {
      trace_id: string, span_id: string, op: string, status: 'ok' | 'internal_error'
    } }
  }): unknown
}, options: { sampleRate: number }): NonNullable<MosaicContext['onExecution']>
