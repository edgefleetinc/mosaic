# Mosaic with Electron

Run the sandboxed desktop example at the repository root with Node.js 24 and a graphical desktop.

```sh
npm ci
npm run demo:electron
```

The first run downloads Electron if necessary. Try the [three rollout strategies](../rollouts/README.md). Type a draft in Leo's session before applying Maya's fix. In **Canary**, compare the live rule and the preview, switch functions independently and copy the plan. In **A/B test**, sign in again to verify stable assignments.

## Keep credentials in the main process

- [Vite](vite.config.ts) compiles the approved public tiles into the renderer. The [shared context](../rollouts/context.ts) checks the release, expiry, tile IDs and revisions.
- The [main process](main.mjs) owns the demo's two signed sessions. A real main process should fetch selections from your server using the current authenticated session. Keep signing keys on the server.
- [Preload](preload.cjs) exposes an argument-free reader for each demo session. The renderer gets no raw IPC object, access token or selector parameter. The separate `demoControl` method exists solely to drive the local example. Remove it and its main-process handler in a real product.
- The [renderer](renderer.tsx) runs with sandboxing, context isolation, no Node integration and a restrictive CSP. The main process denies new windows, navigation and permission requests.

For a single-session window, bind the handler before loading the trusted, fixed renderer URL. The following sketch assumes you already have a securely configured `BrowserWindow` and a `readWindowSelection` function that checks your server's current grant.

```js
// main.mjs
import { handleMosaicSelection } from '@edgecode/mosaic/electron'

const url = new URL('./dist/index.html', import.meta.url).href
const dispose = handleMosaicSelection(window.webContents, {
  url,
  release: 'editor@1',
  resolve: () => readWindowSelection(window),
})
await window.loadURL(url)
```

```js
// preload.cjs
const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('mosaic', {
  read: () => ipcRenderer.invoke('mosaic:selection'),
})
```

```js
// Renderer
import { context } from './context'
await context.refresh(() => window.mosaic.read())
```

The adapter checks the owning window, top-level frame and exact URL before and after resolution. It rejects extra arguments, returns only selection fields and hides resolver errors. An SPA that changes the URL must account for the exact URL check. Call `dispose()` before replacing a handler and clear the client context on logout or identity changes.

This controls the renderer's behavior. Every packaged implementation is inspectable. Keep permissions and privileged actions behind authenticated, independently validated APIs. Mosaic does not download or replace privileged main-process code.

## Verify

Run `npm run build:electron && npm run test:electron` at the root. Playwright launches the real Electron app, verifies sandbox preferences and bridge shape, exercises both sessions, and checks that the renderer assets exclude the demo issuer and account mapping.
