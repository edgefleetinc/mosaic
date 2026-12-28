import { BrowserClient, Scope, type Event } from '@sentry/browser'
import { signalReporter } from '@edgecode/mosaic/signal'
import catalog from './catalog.json'

// Local Signal-compatible transport. No network, global SDK, user enrichment,
// request metadata, stack paths or message bodies. Only this synthetic case
// is captured. Use the host's configured SDK and scrubbing in a real app.
const listeners = new Set<() => void>()
let latest: { id: string, type: string, count: number } | null = null
const client = new BrowserClient({
  dsn: 'https://example@localhost/1',
  environment: 'local-demo',
  release: catalog.release,
  integrations: [],
  stackParser: () => [],
  transport: () => ({
    async send(envelope) {
      for (const [header, payload] of envelope[1]) {
        if (header.type !== 'event') continue
        const event = payload as Event
        const type = event.exception?.values?.[0]?.type
        if (!type || !event.event_id) continue
        latest = { id: event.event_id, type, count: (latest?.count ?? 0) + 1 }
        for (const notify of listeners) notify()
      }
      return { statusCode: 200 }
    },
    async flush() { return true },
  }),
})

const scope = new Scope()
scope.setClient(client)
export const onFailure = signalReporter(scope)
export const occurrence = {
  subscribe(notify: () => void) {
    listeners.add(notify)
    return () => { listeners.delete(notify) }
  },
  current: () => latest,
  capture(error: Error) {
    scope.captureException(error)
  },
}
