import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { _electron as electron } from 'playwright-core'
import { exerciseRollouts } from './rollouts.mjs'

test('sandboxed renderer uses verified main-owned sessions and rolls back in place', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'mosaic-electron-'))
  let app
  t.after(async () => {
    try { await app?.close() }
    finally { await rm(profile, { recursive: true, force: true }) }
  })
  app = await electron.launch({
    args: [resolve('examples/electron/main.mjs'), '--user-data-dir=' + profile],
    chromiumSandbox: true, timeout: 15000,
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  const preferences = await app.evaluate(({ BrowserWindow }) => {
    const prefs = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences()
    return [prefs.sandbox, prefs.contextIsolation, prefs.nodeIntegration]
  })
  assert.deepEqual(preferences, [true, true, false])
  assert.deepEqual(await page.evaluate(() => [
    typeof window.require, typeof window.process, Object.keys(window.editor).sort(),
  ]), ['undefined', 'undefined', ['demoControl', 'readLeo', 'readMaya']])
  await exerciseRollouts(page)
  await page.getByRole('button', { name: 'Apply fix for Maya' }).click()
  await page.getByText('Hotfix · t_17 / r_1', { exact: true }).waitFor()
  const grant = await page.evaluate(() => window.editor.readMaya())
  assert.deepEqual(grant.tiles, [{ id: 't_17', revision: 'r_1' }])
  assert.doesNotMatch(JSON.stringify(grant), /user_290|token|binding|sub|source/i)
  assert.equal(await page.evaluate(() => window.editor.readLeo()), null)
  assert.deepEqual(errors, [])
})

test('no issuer, subject mapping or signing code reaches renderer assets', async () => {
  const folder = resolve('examples/electron/dist/assets')
  for (const file of await readdir(folder)) {
    if (file.endsWith('.js')) assert.doesNotMatch(await readFile(join(folder, file), 'utf8'),
      /user_290|user_118|issuer\.example\.test|SignJWT|generateKeyPair/)
  }
})
