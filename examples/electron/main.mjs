import { fileURLToPath } from 'node:url'
import { app, BrowserWindow } from 'electron'
import { handleMosaicSelection } from '@edgecode/mosaic/electron'
import { createDemoSessions } from '../rollouts/demo.mjs'
import catalog from '../rollouts/catalog.json' with { type: 'json' }

const url = new URL('./dist/index.html', import.meta.url).href

async function openWindow() {
  const sessions = await createDemoSessions()
  const window = new BrowserWindow({
    width: 980, height: 810, minWidth: 640, minHeight: 550,
    backgroundColor: '#f5f8ff', title: 'Mosaic Rollouts',
    webPreferences: {
      preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)),
      sandbox: true, contextIsolation: true, nodeIntegration: false,
      partition: 'mosaic-demo',
    },
  })
  const contents = window.webContents
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', event => event.preventDefault())
  contents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  contents.session.setPermissionCheckHandler(() => false)

  // No renderer-supplied user ID. Each channel has one main-owned session.
  for (const profile of ['maya', 'leo']) {
    handleMosaicSelection(contents, {
      url, release: catalog.release, channel: 'mosaic:' + profile,
      resolve: () => sessions.read(profile),
    })
  }

  // Fixture only. In production, assignments are edited by an authenticated
  // operator on a server. Never give a renderer a grant-writing API.
  contents.ipc.handle('demo:control', (event, action) => {
    const frame = event.senderFrame
    if (frame !== contents.mainFrame || frame.url !== url) {
      throw new Error('Invalid demo request')
    }
    if (action === 'signOut') return sessions.signOut()
    if (action?.preview) return sessions.preview(action.preview)
    return sessions.setPolicy(action)
  })
  await window.loadURL(url)
}

app.on('window-all-closed', () => app.quit())
app.whenReady().then(openWindow).catch(error => {
  console.error('Failed to open Mosaic Rollouts', error.message)
  app.exit(1)
})
