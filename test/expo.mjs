import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { listen } from '../examples/expo/api.mjs'
import { exerciseRollouts } from './rollouts.mjs'

test('iOS and Android exports include the reviewed repair and exclude the demo issuer', async () => {
  const folder = 'examples/expo/dist'
  const { fileMetadata, bundler } = JSON.parse(await readFile(join(folder, 'metadata.json')))
  assert.equal(bundler, 'metro')
  for (const platform of ['ios', 'android']) {
    const path = fileMetadata[platform].bundle
    assert.match(path, /\.hbc$/)
    const bytes = await readFile(join(folder, path))
    for (const marker of ['restoreTabs', 'lastFile', 't_17', 't_18', 'loadExtensions', 'editor@1']) assert.ok(bytes.includes(marker), marker)
    for (const marker of ['user_290', 'user_118', 'issuer.example.test', 'SignJWT']) {
      assert.ok(!bytes.includes(marker), marker)
    }
  }
})

test('real Metro web export verifies two users and handles a lost connection', async t => {
  const server = await listen(0, true)
  t.after(() => server.close(true))
  const browser = await chromium.launch({ channel: 'chrome' })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 860 } })
  page.setDefaultTimeout(5000)
  const errors = []
  const requests = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => requests.push(new URL(request.url())))
  await page.goto(server.url)
  await exerciseRollouts(page)
  assert.equal(requests.filter(url => url.pathname.startsWith('/demo/login/')).length, 4)
  assert.ok(requests.every(url => url.origin === new URL(server.url).origin && !url.search))
  await page.getByRole('button', { name: 'Apply fix for Maya' }).click()
  await page.getByText('Hotfix · t_17 / r_1', { exact: true }).waitFor()
  await page.route('**/selection', route => route.abort())
  await page.getByRole('button', { name: 'Roll back' }).click()
  await page.getByText('Session unavailable. Running base logic for that session.').waitFor()
  await page.getByText('Startup failed').waitFor()
  await page.unroute('**/selection')
  await page.getByRole('button', { name: 'Retry sessions' }).click()
  await page.getByRole('button', { name: 'Apply fix for Maya' }).waitFor()
  assert.deepEqual(errors, [])
})
