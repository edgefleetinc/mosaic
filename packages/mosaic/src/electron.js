import { readSelection } from './bundled.js'

// Main process only. Bind one read-only, argument-free handler per window.
// This can be consumed without loading Electron in a browser or in Metro.
export function handleMosaicSelection(contents, { url, release, resolve, channel = 'mosaic:selection' }) {
  const expected = new URL(url).href
  contents.ipc.handle(channel, async (event, ...args) => {
    const frame = event.senderFrame
    const trusted = () => !contents.isDestroyed() && event.sender === contents &&
      frame && frame === contents.mainFrame && frame.url === expected
    if (args.length || !trusted()) throw new Error('Mosaic request denied')
    try {
      const selection = readSelection(await resolve(), release)
      if (trusted()) return selection
    } catch {
      // Electron serializes thrown messages into the renderer. Suppress host details.
    }
    throw new Error('Mosaic selection unavailable')
  })
  return () => {
    if (!contents.isDestroyed()) contents.ipc.removeHandler(channel)
  }
}
