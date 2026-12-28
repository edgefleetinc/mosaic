import { strict as assert } from 'node:assert'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { readFile } from 'node:fs/promises'
import { exerciseRollouts } from './rollouts.mjs'

// Verify either the local production build or the deployed homepage.
const live = process.argv[2]
// Vite preview does not process Cloudflare's _headers file.
const headers = await readFile('site/dist/_headers', 'utf8')
const policy = headers.match(/^\s*Content-Security-Policy:\s*(.+)$/mi)?.[1]
assert.match(policy ?? '', /connect-src 'none'/)
const server = live ? null : await preview({
  root: 'site',
  preview: {
    host: '127.0.0.1', port: 0, open: false,
    headers: { 'Content-Security-Policy': policy },
  },
})
const url = live ?? server.resolvedUrls.local[0]
const browser = await chromium.launch({ channel: 'chrome' })
try {
  for (const width of [1280, 390, 320, 768, 900]) {
    const page = await browser.newPage({
      viewport: { width, height: 960 }, reducedMotion: 'reduce',
      permissions: ['clipboard-read', 'clipboard-write'],
    })
    page.setDefaultTimeout(7000)
    const errors = []
    page.on('request', request => {
      const { origin, pathname } = new URL(request.url())
      if (origin !== new URL(url).origin || request.method() !== 'GET' || pathname.startsWith('/cdn-cgi/')) {
        errors.push('unexpected request to ' + origin + pathname)
      }
    })
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => {
      if (message.type() === 'error') errors.push(message.text().slice(0, 180))
    })
    page.on('response', response => {
      if (response.status() >= 400) errors.push([response.status(), response.url()])
    })
    const response = await page.goto(url, { waitUntil: 'networkidle' })
    if (live) assert.match(response.headers()['cache-control'] ?? '', /\bno-transform\b/)
    assert.equal(response.headers()['content-security-policy'], policy)
    assert.deepEqual(errors, [])
    assert.ok(await page.locator('.brand img').evaluate(img => img.complete && img.naturalWidth > 0))
    assert.equal(await page.locator('script').count(), 1)
    assert.equal(await page.getByRole('link', { name: 'GitHub', exact: true }).getAttribute('href'),
      'https://github.com/edgefleetinc/mosaic')
    const click = name => page.getByRole('button', { name, exact: true }).click()
    await exerciseRollouts(page)
    await click('Canary')
    await click('10%')
    await page.getByRole('checkbox', { name: /loadExtensions/ }).check()
    await click('Copy plan')
    await page.locator('.plan').getByRole('button', { name: 'Copied' }).waitFor()
    assert.deepEqual(JSON.parse(await page.evaluate(() => navigator.clipboard.readText())), {
      rule: { kind: 'canary', key: 'restore-canary', percent: 10 }, allowed: ['t_17', 't_18'],
    })
    assert.equal(await page.locator('.population .on').count(), 10)
    await page.getByText('10 added · 0 changed · 0 back to base').waitFor()
    await page.getByText('Live · base for everyone').waitFor()
    assert.equal(await page.locator('.population span').count(), 100)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    for (const [name, file] of Object.entries({
      'Base function': 'restore.ts', 'Rollout rules': 'policies.mjs', 'Verify the JWT': 'selection.mjs',
      'Extensions': 'extensions.user.s1.ts', 'Tile catalog': 'catalog.json', 'Hotfix': 'restore.user.s1.ts',
    })) {
      await click(name)
      const source = (await readFile('examples/rollouts/' + file, 'utf8')).trim()
      assert.equal(await page.locator('#source pre code').textContent(), source)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      await click('Copy')
      await page.locator('#source').getByRole('button', { name: 'Copied' }).waitFor()
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), source + '\n')
    }
    for (const [name, command] of [['Expo', 'expo'], ['Electron', 'electron'], ['TanStack Start', 'tanstack'], ['CLI', 'rollouts']]) {
      await click(name)
      await click('Copy commands')
      await page.locator('#run').getByRole('button', { name: 'Copied' }).waitFor()
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()),
        'git clone https://github.com/edgefleetinc/mosaic.git\ncd mosaic\nnpm ci\nnpm run ' +
          (name === 'CLI' ? 'preview:rollout -- examples/rollouts/canary.json' : 'demo:' + command) + '\n')
      assert.equal(await page.getByRole('link', { name: /walkthrough/ }).getAttribute('href'),
        'https://github.com/edgefleetinc/mosaic/tree/main/examples/' + command)
    }
    assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'), 'https://mosaic.edgecode.dev/')
    const social = new URL(await page.locator('meta[property="og:image"]').getAttribute('content'))
    assert.equal(social.href, 'https://mosaic.edgecode.dev/social.png')
    if (width === 1280) {
      const image = await page.request.get(new URL(social.pathname, url).href)
      assert.equal(image.status(), 200)
      assert.match(image.headers()['content-type'], /^image\/png/)
      for (const [example, expected] of [['canary', '0 of 100 sample accounts'], ['ab', 'B · last file'], ['other', 'Startup failed']]) {
        await page.goto(new URL('?example=' + example + '#demo', url).href)
        await page.getByText(expected, { exact: true }).waitFor()
      }
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    assert.deepEqual(errors, [])
    await page.close()
    console.log('Verified three rollouts, scope controls, source and setup at', width)
  }
} finally {
  await browser.close()
  await server?.close()
}
