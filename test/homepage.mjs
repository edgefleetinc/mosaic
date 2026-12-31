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
if (server) {
  const dashboard = await fetch(new URL('/dashboard/', url), { redirect: 'manual' })
  assert.equal(dashboard.headers.get('location'), 'https://mosaic.edgecode.dev/dashboard/')
}

async function checkSharedLinks(page) {
  for (const [link, expected] of [
    ['?example=canary#demo', '0 of 100 sample accounts'], ['?example=ab#demo', 'B · last file'],
    ['?example=other#demo', 'Only Maya gets the fix'], ['#demo', 'Only Maya gets the fix'],
    ['#source', 'How Maya gets the fix'], ['#run', 'Run it locally'],
  ]) {
    // Force a new document even when only the fragment changes.
    await page.goto('about:blank')
    const target = new URL(link, url)
    if (target.searchParams.get('example') === 'canary') {
      // Hold fonts until React renders so the hero changes height after mount.
      const gate = Promise.withResolvers()
      await page.route('**/*.woff2', async route => {
        await gate.promise
        await route.continue()
      })
      try {
        await page.goto(target.href, { waitUntil: 'domcontentloaded' })
        await page.getByText(expected, { exact: true }).waitFor()
        assert.equal(await page.evaluate(() => document.fonts.status), 'loading')
      } finally {
        gate.resolve()
        await page.unrouteAll({ behavior: 'wait' })
      }
    } else {
      await page.goto(target.href)
      await page.getByText(expected, { exact: true }).waitFor()
    }
    const { top, atEnd } = await page.locator(target.hash).evaluate(async section => {
      await document.fonts.ready
      const top = section.getBoundingClientRect().top
      const atEnd = Math.ceil(scrollY + innerHeight) >= document.documentElement.scrollHeight
      return { top, atEnd }
    })
    // The last section can be shorter than the viewport.
    assert.ok(top >= 0 && (top < 100 || (target.hash === '#run' && atEnd)), link + ' landed at ' + top + 'px')
  }
}

const browser = await chromium.launch({ channel: 'chrome' })
async function playback(width) {
  const page = await browser.newPage({ viewport: { width, height: 880 }, reducedMotion: 'no-preference' })
  page.setDefaultTimeout(7000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => {
    if (request.method() !== 'GET' || new URL(request.url()).origin !== new URL(url).origin) errors.push(request.url())
  })
  await page.clock.install()
  await page.goto(new URL('#demo', url).href)
  const demo = page.locator('#demo')
  const playing = demo.locator('[data-playing=true]')
  const click = name => demo.getByRole('button', { name, exact: true }).click()
  const title = () => demo.locator('.capture strong').innerText()
  const advance = async () => {
    const previous = await title()
    await page.clock.fastForward(4300)
    await page.waitForFunction(before => document.querySelector('.capture strong')?.innerText !== before, previous)
    await playing.waitFor()
  }
  await playing.waitFor()
  assert.doesNotMatch(await page.locator('body').innerText(), /Live examples|From JWT to function/)
  await click('Pause')
  if (width === 768) {
    const [fallback, loaded] = await demo.locator('.rollout').evaluate(async panel => {
      await document.fonts.ready
      panel.style.fontFamily = 'sans-serif'
      const height = panel.getBoundingClientRect().height
      panel.style.removeProperty('font-family')
      return [height, panel.getBoundingClientRect().height]
    })
    assert.equal(fallback, loaded, 'Font swap moved the walkthrough')
  }
  const first = await title()
  await page.clock.fastForward(20_000)
  assert.equal(await title(), first)
  await click('Resume')
  await playing.waitFor()
  const heights = []
  for (const [step, left, right] of [
    ['1 account · Hotfix', '1 file read', '3 file reads'],
    ['0 of 100 sample accounts', '3 file reads', '3 file reads'],
    ['2 of 100 sample accounts', '1 file read', '3 file reads'],
    ['10 of 100 sample accounts', '1 file read', '1 file read'],
    ['50 / 50 · Login 1', 'Group B', 'Group A'],
    ['50 / 50 · Login 2', 'Group B', 'Group A'],
  ]) {
    await demo.getByText(step, { exact: true }).waitFor()
    assert.doesNotMatch(await demo.innerText(), /Startup failed|SyntaxError|crash|roll back/i)
    for (const [name, result] of [['Maya', left], ['Leo', right]]) {
      await demo.getByRole('region', { name: name + '’s session' }).getByText(result, { exact: true }).waitFor()
    }
    heights.push((await demo.boundingBox()).height)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    await advance()
  }
  assert.equal(await title(), first)
  assert.ok(Math.max(...heights) - Math.min(...heights) < 1, 'automatic playback changed panel height at ' + width)
  await page.locator('#run').evaluate(el => el.scrollIntoView({ behavior: 'instant' }))
  await demo.locator('[data-playing=false]').waitFor()
  // Both the five-minute selection and the underlying 15-minute sample JWT expire.
  await page.clock.fastForward(16 * 60_000)
  assert.equal(await title(), first)
  await demo.evaluate(el => el.scrollIntoView({ behavior: 'instant' }))
  await playing.waitFor()
  await demo.getByText('1 account · Hotfix', { exact: true }).waitFor()
  assert.doesNotMatch(await demo.innerText(), /Startup failed|SyntaxError|crash|roll back|Retry sessions/i)
  await advance()
  await demo.getByText('0 of 100 sample accounts', { exact: true }).waitFor()
  await click('Canary')
  await click('Try it yourself')
  await click('10%')
  await page.clock.fastForward(20_000)
  assert.equal(await page.getByRole('slider').inputValue(), '10')
  await click('Play examples')
  await playing.waitFor()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await demo.getByRole('button', { name: 'Play examples' }).waitFor()
  assert.deepEqual(errors, [])
  await page.close()
  console.log('Verified automatic playback, pause, manual editing and reduced motion at', width)
}
try {
  for (const width of [1280, 768, 390, 320]) await playback(width)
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
    assert.equal(await page.getByRole('link', { name: 'Dashboard', exact: true }).getAttribute('href'), '/dashboard/')
    const click = name => page.getByRole('button', { name, exact: true }).click()
    await page.getByText('Only Maya gets the fix').waitFor()
    await click('Roll back')
    await exerciseRollouts(page, { startWithFix: true })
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
      'Base function': 'restore.ts', 'Rollout rules': 'policies.mjs', 'Check sign-in': 'selection.mjs',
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
    for (const [name, command] of [['Expo', 'expo'], ['Electron', 'electron'], ['TanStack Start', 'tanstack'],
      ['CLI', 'rollouts'], ['Dashboard', 'dashboard']]) {
      await click(name)
      await click('Copy commands')
      await page.locator('#run').getByRole('button', { name: 'Copied' }).waitFor()
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()),
        'git clone https://github.com/edgefleetinc/mosaic.git\ncd mosaic\nnpm ci\nnpm run ' +
          (name === 'CLI' ? 'preview:rollout -- examples/rollouts/canary.json'
            : name === 'Dashboard' ? 'dashboard' : 'demo:' + command) + '\n')
      assert.equal(await page.getByRole('link', { name: /walkthrough/ }).getAttribute('href'),
        'https://github.com/edgefleetinc/mosaic/tree/main/' + (name === 'Dashboard' ? '' : 'examples/') + command)
    }
    assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'), 'https://mosaic.edgecode.dev/')
    const social = new URL(await page.locator('meta[property="og:image"]').getAttribute('content'))
    assert.equal(social.href, 'https://mosaic.edgecode.dev/social.png')
    if (width === 1280) {
      const image = await page.request.get(new URL(social.pathname, url).href)
      assert.equal(image.status(), 200)
      assert.match(image.headers()['content-type'], /^image\/png/)
    }
    if (width === 1280 || width === 390) await checkSharedLinks(page)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    assert.deepEqual(errors, [])
    await page.close()
    console.log('Verified three rollouts, scope controls, source and setup at', width)
  }
} finally {
  await browser.close()
  await server?.close()
}
