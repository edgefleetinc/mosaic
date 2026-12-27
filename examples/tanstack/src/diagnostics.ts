import { signalReporter } from '@edgecode/mosaic/signal'

// Replace this local sink with the host's configured Signal-compatible SDK.
// The example has no credentials and sends no telemetry.
export const onFailure = signalReporter({
  captureEvent(event) {
    console.warn('Mosaic', JSON.stringify(event))
  },
})
