import { strict as assert } from 'node:assert'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

// Verify either the local production build or the deployed homepage.
const live = process.argv[2]
const server = live ? null : await preview({
  root: 'site', preview: { host: '127.0.0.1', port: 0, open: false },
})
const url = live ?? server.resolvedUrls.local[0]
const browser = await chromium.launch({ channel: 'chrome' })
try {
  for (const width of [1280, 390, 320, 768, 900]) {
    const page = await browser.newPage({
      viewport: { width, height: 960 }, reducedMotion: 'reduce',
      permissions: ['clipboard-read', 'clipboard-write'],
    })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('response', response => {
      if (response.status() >= 400) errors.push([response.status(), response.url()])
    })
    await page.goto(url, { waitUntil: 'networkidle' })
    assert.equal(await page.getByRole('link', { name: 'GitHub', exact: true }).getAttribute('href'),
      'https://github.com/edgefleetinc/mosaic')
    const first = () => page.locator('.row').first().innerText()
    const click = name => page.getByRole('button', { name, exact: true }).click()
    assert.match(await first(), /Invoice export is empty/)
    await click('Support team')
    assert.match(await first(), /Login link expired/)
    await click('On call')
    assert.match(await first(), /Checkout is down[\s\S]*23m left/)
    await click('Copy')
    await page.getByRole('button', { name: 'Copied' }).waitFor()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()),
      (await page.locator('code').textContent()) + '\n')
    await click('Resolve first ticket')
    assert.match(await first(), /Login link expired/)
    await click('Reset')
    assert.match(await first(), /Checkout is down/)
    await click('Sales follow-ups')
    assert.match(await first(), /Arc & Co./)
    await click('Sales team')
    assert.match(await first(), /Terra Labs/)
    await click('Mark contacted')
    assert.match(await first(), /Arc & Co./)
    await click('Default')
    assert.match(await first(), /Fieldwork/)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    assert.deepEqual(errors, [])
    await page.close()
    console.log('Verified both workflows at', width)
  }
} finally {
  await browser.close()
  await server?.close()
}
