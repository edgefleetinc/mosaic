import { strict as assert } from 'node:assert'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium, firefox, webkit } from 'playwright-core'
import { credentials, hosted } from './hosted-fixture.mjs'
import { sample, seededEntries } from '../dashboard/sample.ts'
import { serveDashboard } from '../dashboard/server/http.ts'
import { openLog } from '../dashboard/server/log.ts'
import { start } from '../dashboard/server/main.ts'
import { dashboardFixture } from './dashboard-fixture.mjs'

// A live URL verifies the signed-out gate only. Local tests exercise real Worker code with a fake relay.
// The operator and JWT tests always use a private temporary directory on loopback.
const live = process.argv[2]
const headers = await readFile('site/dist/_headers', 'utf8')
const signInPolicy = headers.split('/sign-in/*')[1]?.match(/Content-Security-Policy: (.+)/)?.[1]
assert.ok(signInPolicy?.includes("form-action 'self' https://edgecode.dev https://accounts.google.com;"))
const policy = headers.split('/dashboard/*')[1]?.match(/Content-Security-Policy: (.+)/)?.[1]
assert.match(policy ?? '', /connect-src 'self'/)
assert.match(policy, /frame-ancestors 'none'/)
for (const file of await readdir('site/dist', { recursive: true })) {
  assert.doesNotMatch(file, /\.(?:map|sqlite|ts|tsx|pem|env)$/)
  if (/\.(?:js|html)$/.test(file)) {
    const asset = await readFile(join('site/dist', file), 'utf8')
    assert.ok(!/X-Mosaic-Client|["'`/]\/operator["'`?]|SIGNAL_AUTH_TOKEN|MOSAIC_ADMIN|MOSAIC_SESSION_KEY|relay\.internal|device_code|node:sqlite|\.sqlite\b/.test(asset), file)
  }
}
const server = live ? null : await hosted(policy, signInPolicy)
const base = live ?? server.url
// Miniflare generates its own loopback certificate. Always check the live certificate.
const localTLS = { ignoreHTTPSErrors: !live }
const url = new URL('/dashboard/', base).href
const browser = await (process.env.MOSAIC_TEST_BROWSER === 'webkit' ? webkit.launch()
  : process.env.MOSAIC_TEST_BROWSER === 'firefox' ? firefox.launch() : chromium.launch({ channel: 'chrome' }))
const errors = []
const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' })
const click = (page, name) => button(page, name).click()
const see = (page, text) => page.getByText(text, { exact: typeof text === 'string' }).first().waitFor()
const dialog = page => page.getByRole('dialog')
const session = page => page.getByRole('region', { name: 'Dashboard session' })
const reason = page => dialog(page).getByLabel(/Reason for this change/)
const nav = (page, name) => click(page.getByRole('navigation'), name)
const editor = page => page.getByRole('region', { name: 'Rollout details' })
const checkbox = (page, name) => page.getByRole('checkbox', { name, exact: true })
const version = (page, n) => see(page.locator('.context'), 'v' + n)

function observe(page, host, operator = false, expected = []) {
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', msg => {
    if (msg.type() !== 'error' || (operator && [401, ...expected].some(n => msg.text().includes(String(n))))) return
    errors.push(msg.text().slice(0, 160))
  })
  page.on('request', request => {
    const { pathname, origin, search } = new URL(request.url())
    const auth = !operator && !live && /^\/auth\/(google|login|signup|sign-out)$/.test(pathname) && !search
    if (origin !== new URL(host).origin || pathname.startsWith('/cdn-cgi/') ||
        (request.method() !== 'GET' && !((auth || (operator && pathname === '/operator' && !search)) && request.method() === 'POST'))) {
      errors.push('Unexpected request to ' + origin + pathname)
    }
  })
  page.on('response', response => {
    if (response.status() >= 400 && !(operator && [401, ...expected].includes(response.status()) && response.url().endsWith('/operator'))) {
      errors.push([response.status(), new URL(response.url()).pathname])
    }
  })
}

async function layout(page) {
  const { width, content, modal } = await page.evaluate(async () => {
    await document.fonts.ready
    const current = document.querySelector('dialog[open]')
    return { width: innerWidth, content: document.documentElement.scrollWidth, modal: current && current.scrollWidth - current.clientWidth }
  })
  assert.equal(content, width)
  assert.ok(!modal, 'Dialog overflow at ' + width)
}

async function login(page, email = credentials.email) {
  if (live) throw new Error('Only the local relay fixture supports test sign-in')
  await page.getByLabel('Work email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(credentials.password)
  await click(page.locator('form'), 'Sign in')
}

async function google() {
  const page = await browser.newPage({ ...localTLS, viewport: { width: 390, height: 840 } })
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => errors.push(error.message))
  const site = 'https://edgecode.dev/api/auth/mosaic'
  let outcome = 'cancel'
  await page.route('**/*', async route => {
    const request = route.request()
    const target = new URL(request.url())
    if (target.origin === new URL(base).origin) return route.continue()
    if (target.origin + target.pathname !== site) {
      errors.push('Unexpected provider request')
      return route.abort()
    }
    const challenge = target.searchParams.get('challenge')
    assert.equal(request.method(), 'POST')
    assert.equal(request.headers().origin, new URL(base).origin)
    assert.match(challenge, /^[a-f0-9]{64}$/)
    assert.deepEqual([...target.searchParams.keys()], ['challenge'])
    assert.ok(!request.postData())
    if (outcome === 'expired') await page.context().clearCookies({ name: '__Host-mosaic-google' })
    const result = outcome === 'cancel' ? 'error=failed' : 'code=' + await (await server.grant({ challenge })).text()
    const callback = new URL('/auth/google/callback?' + result, base)
    // Model the provider page navigating back. WebKit cannot fulfill a route with a 303.
    await route.fulfill({ contentType: 'text/html', body: '<meta http-equiv="refresh" content="0;url=' + callback.href + '">' })
  })
  try {
    for (const hash of ['#signal', '#canary=10&tiles=t_17,t_18']) {
      await page.goto(url + hash)
      await page.getByLabel('Work email').fill('never-sent@example.test')
      await page.getByLabel('Password', { exact: true }).fill(credentials.password)
      await click(page, 'Continue with Google')
      await see(page, /Google sign-in didn’t finish/)
      assert.equal(page.url(), url + hash)
      outcome = 'expired'
      await click(page, 'Continue with Google')
      await see(page, /Google sign-in expired/)
      assert.equal(page.url(), url + hash)
      outcome = 'success'
      await click(page, 'Continue with Google')
      if (hash === '#signal') await see(page.getByRole('region', { name: 'Performance details' }), /Sample data/)
      else {
        await see(editor(page), '4 changed')
        assert.equal(await page.getByRole('slider').inputValue(), '10')
        await click(page, 'Cancel')
      }
      assert.equal(page.url(), url)
      await page.goto(new URL('/auth/google/callback?error=failed', base).href)
      await version(page, 7)
      assert.equal(page.url(), url)
      await click(page, /Sam.*Sandbox/)
      await see(session(page), credentials.email)
      await click(session(page), 'Sign out')
      await see(page, 'Sign in to Mosaic')
      assert.equal(await page.getByRole('alert').count(), 0)
      outcome = 'cancel'
      await page.goto('about:blank')
    }
  } finally { await page.close() }
  console.log('Verified Google form origin, cancellation, dashboard links and sign-out')
}

async function signup() {
  const page = await browser.newPage({ ...localTLS, viewport: { width: 320, height: 780 } })
  observe(page, base)
  server.state.enabled = false
  try {
    await page.goto(url)
    await page.getByLabel('Work email').fill(credentials.email)
    await click(page.getByRole('group', { name: 'Account' }), 'Create account')
    await page.getByLabel('Your name').fill('Sam')
    assert.equal(await page.getByLabel('Work email').inputValue(), credentials.email)
    await button(page, 'Continue with Google').waitFor({ state: 'detached' })
    await layout(page)
    const password = page.getByLabel('Password', { exact: true })
    await password.fill('too short')
    await click(page.locator('form'), 'Create account')
    assert.equal(await password.evaluate(el => el.validity.tooShort), true)
    await password.fill(credentials.password)
    await click(page, 'Show password')
    assert.equal(await password.getAttribute('type'), 'text')
    await click(page, 'Hide password')
    assert.equal(await password.getAttribute('type'), 'password')
    await click(page.locator('form'), 'Create account')
    await version(page, 7)
    await click(page, /Sam.*Sandbox/)
    await see(session(page), credentials.email)
  } finally {
    server.state.enabled = true
    await page.close()
  }
  console.log('Verified email signup on small screens when Google is unavailable')
}

async function gate() {
  const page = await browser.newPage({ ...localTLS, viewport: { width: 320, height: 780 } })
  observe(page, base)
  for (const link of [url, url + '#signal', url + 'index.html', url.slice(0, -1)]) {
    await page.goto('about:blank')
    const response = await page.goto(link)
    assert.equal(response.status(), 200)
    assert.equal(response.headers()['content-security-policy'], signInPolicy)
    assert.match(response.headers()['cache-control'] ?? '', /private, no-store, no-transform/)
    assert.equal(response.headers()['referrer-policy'], 'strict-origin')
    await see(page, 'Sign in to Mosaic')
    await button(page, 'Continue with Google').and(page.locator(':enabled')).waitFor()
    await page.getByLabel('Work email').waitFor()
    await page.getByLabel('Password', { exact: true }).waitFor()
    await layout(page)
    assert.equal(await page.getByRole('navigation').count(), 0)
    assert.equal(await page.locator('[src^="/dashboard/assets/"]').count(), 0)
    assert.equal(await button(page, 'New rollout').count(), 0)
  }
  assert.equal(await (await page.request.get(new URL('/auth/session', base).href)).json(), null)
  await page.close()
  console.log('Verified login is required on the dashboard and shared links')
}

async function sandbox(width = 1280) {
  const context = await browser.newContext({ ...localTLS, viewport: { width, height: 880 }, reducedMotion: 'reduce' })
  const page = await context.newPage()
  observe(page, base)
  await page.clock.install()
  await page.goto(url)
  await login(page)
  await version(page, 7)
  assert.equal(await page.locator('script').count(), 1)
  assert.ok(await page.locator('.wordmark img').evaluate(async img => { await img.decode(); return img.naturalWidth > 0 }))
  assert.equal(await page.locator('.reach b').innerText(), '61')
  assert.equal(await page.locator('.matrix button').count(), 100)
  assert.equal(await page.locator('.matrix .squares .many').count(), 6)
  assert.equal(await page.locator('.plot button').count(), 7)
  assert.equal(await button(page, 'Review audience').count(), 0)
  const account = button(page, /Sam.*Sandbox/)
  // WebKit does not focus buttons on pointer clicks. Open by keyboard for this focus check.
  await account.press('Enter')
  await see(session(page), 'Signed in as Sam')
  await see(session(page), 'sam@example.test')
  await see(session(page), /Changes stay in this browser/)
  assert.equal(await button(page, 'Sign out').count(), 1)
  await layout(page)
  // macOS WebKit uses Option-Tab to include standard buttons in keyboard traversal.
  await page.keyboard.press(process.platform === 'darwin' && browser.browserType() === webkit ? 'Alt+Tab' : 'Tab')
  assert.ok(await session(page).evaluate(el => el.contains(document.activeElement)))
  await page.keyboard.press('Escape')
  await session(page).waitFor({ state: 'hidden' })
  assert.ok(await account.evaluate(el => el === document.activeElement))
  await layout(page)
  return page
}

async function confirm(page, label, note, next) {
  const submit = button(dialog(page), label)
  await reason(page).waitFor()
  if (note) {
    assert.ok(await submit.isDisabled(), 'Reason is required')
    await reason(page).fill(note)
  }
  await submit.click()
  await dialog(page).waitFor({ state: 'hidden' })
  await version(page, next)
}

async function livePreview() {
  const page = await sandbox()
  const other = await page.context().newPage()
  observe(other, base)
  await other.goto(url)
  await version(other, 7)
  await other.getByLabel('Search rollouts').fill('Last file')
  const otherGrid = await other.locator('.matrix .squares').elementHandle()
  const otherSlider = await other.getByRole('slider').elementHandle()
  const graph = await page.locator('.plot svg').elementHandle()
  const slider = page.getByRole('slider')
  await slider.focus()
  await see(editor(page), /120 calls/)

  // Dispatch inputs without waiting for a timer, network round trip or
  // pointer-up. A blank intermediate render or replaced node must fail.
  const frames = await slider.evaluate(async el => {
    const get = css => document.querySelector(css)
    const controls = [el, get('.plot svg'), get('.projection-line'), get('.matrix button'),
      get('.prospect button'), get('.signal-summary')]
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    const sample = []
    for (const percent of [1, 25, 50, 100, 10, 50]) {
      set.call(el, String(percent))
      el.dispatchEvent(new Event('input', { bubbles: true }))
      await Promise.resolve()
      sample.push({
        mounted: controls.every(node => node.isConnected) && document.activeElement === el,
        matched: get('.prospect b').textContent, reach: get('.reach b').textContent,
        multiple: document.querySelectorAll('.matrix .squares .many').length,
        path: get('.projection-line').getAttribute('d'),
        y: get('.detail-foot').getBoundingClientRect().top,
        revisions: document.querySelectorAll('.plot button').length,
      })
    }
    return sample
  })
  assert.ok(frames.every(frame => frame.mounted && frame.revisions === 7))
  assert.deepEqual(frames.map(frame => frame.matched), ['2', '24', '53', '100', '10', '53'])
  assert.deepEqual(frames.map(frame => frame.reach), ['57', '64', '78', '100', '61', '78'])
  assert.deepEqual(frames.map(frame => frame.multiple), [2, 17, 32, 57, 6, 32])
  assert.equal(new Set(frames.map(f => f.path)).size, 5)
  assert.equal(new Set(frames.map(f => f.y)).size, 1)
  await see(page.locator('.axis'), 'Preview')
  await see(page.locator('.draft-target'), '→ 50%')
  await checkbox(page, 'loadExtensions()').check()
  await see(editor(page), '30 changed')
  assert.deepEqual(await page.locator('.tile-reach b').allTextContents(), ['53', '78'])
  await page.locator('.matrix button').first().click()
  await see(dialog(page), 'Proposed')
  await click(dialog(page), 'Close')
  await click(page, 'Discard')
  assert.equal(await page.locator('.reach b').innerText(), '61')
  await see(page.locator('.axis'), 'Now')
  await version(other, 7)
  await click(other, 'Export plan')
  const snapshot = await other.getByLabel('Plan JSON').inputValue()
  assert.equal(JSON.parse(snapshot).rule.percent, 10)
  await click(page, '50%')
  await click(page, 'Review changes')
  await confirm(page, 'Publish changes', 'Check cross-tab delivery', 8)
  await version(other, 8)
  assert.equal(await other.getByLabel('Plan JSON').inputValue(), snapshot)
  const exported = other.waitForEvent('download')
  await click(other, 'Download')
  assert.equal(await readFile(await (await exported).path(), 'utf8'), snapshot)
  await click(other, 'Close')
  assert.equal(await other.locator('.reach b').innerText(), '78')
  assert.equal(await other.getByLabel('Search rollouts').inputValue(), 'Last file')
  assert.equal(await otherSlider.evaluate(el => el.isConnected && el.value), '50')
  assert.ok(await otherGrid.evaluate(el => el.isConnected))
  assert.ok(await graph.evaluate(el => el.isConnected))
  await click(other, '25%')
  await click(page, 'Pause')
  await confirm(page, 'Pause', 'Protect the draft', 9)
  await see(other, /This workspace changed/)
  await version(other, 8)
  assert.equal(await other.getByRole('slider').inputValue(), '25')
  await click(other, 'Discard')
  await version(other, 9)
  await see(editor(other), 'paused')
  await page.context().close()
  console.log('Verified same-render reach, stable chart nodes, discard, cross-tab changes and draft protection')
}

async function accounts() {
  const page = await sandbox()
  const other = await page.context().newPage()
  observe(other, base)
  await other.goto(url)
  await version(other, 7)
  await click(page, 'Pause')
  await confirm(page, 'Pause', 'A change for Sam only', 8)
  await click(other, '50%')
  other.on('dialog', async dialog => {
    errors.push('Session expiry prompted to keep a signed-out workspace')
    await dialog.accept()
  })
  await click(page, /Sam.*Sandbox/)
  await click(session(page), 'Sign out')
  await see(page, 'Sign in to Mosaic')
  await see(other, 'Sign in to Mosaic')
  await other.close()
  server.state.status = 401
  await login(page)
  await see(page, /Check your email/)
  server.state.status = 429
  await login(page)
  await see(page, /Too many attempts/)
  server.state.status = 200
  await login(page, 'kim@example.test')
  await version(page, 7)
  await click(page, /Kim.*Sandbox/)
  await see(session(page), 'Signed in as Kim')
  await click(session(page), 'Sign out')
  await see(page, 'Sign in to Mosaic')
  await login(page)
  await version(page, 8)
  server.state.sessions.clear()
  await click(page, 'Refresh workspace')
  await see(page, 'Sign in to Mosaic')
  await page.context().close()
  console.log('Verified email errors, sign-out across tabs, independent saved workspaces and revoked sessions')
}

async function connectionLoss() {
  const context = await browser.newContext(localTLS)
  const page = await context.newPage()
  const other = await context.newPage()
  try {
    for (const tab of [page, other]) {
      tab.setDefaultTimeout(8000)
      tab.on('pageerror', err => errors.push(err.message))
      await tab.clock.install()
      await tab.goto(url)
      await see(tab, 'Sign in to Mosaic')
    }
    await login(page)
    await version(page, 7)
    await version(other, 7)
    await other.close()

    await click(page, '50%')
    await click(page, 'Review changes')
    await reason(page).fill('Check the new startup policy')
    server.state.unavailable = true
    await page.clock.fastForward(60_100)
    const retry = page.getByRole('dialog', { name: 'Check your connection' })
    await retry.waitFor()
    for (let i = 0; i < 4; i++) await page.keyboard.press('Escape')
    await page.clock.fastForward(100)
    assert.ok(await retry.isVisible())
    server.state.unavailable = false
    await click(retry, 'Retry connection')
    await retry.waitFor({ state: 'hidden' })
    assert.equal(await reason(page).inputValue(), 'Check the new startup policy')
    await click(dialog(page), 'Cancel')
    assert.equal(await page.getByRole('slider').inputValue(), '50')
    await click(page, 'Discard')

    await click(page, /Sam.*Sandbox/)
    server.state.unavailable = true
    await click(session(page), 'Sign out')
    await see(page, /Signed out of Mosaic on this browser/)
    assert.equal((await context.cookies()).filter(item => item.name.startsWith('__Host-mosaic-')).length, 0)
    await click(page, 'Return to sign-in')
    await see(page, 'Sign in to Mosaic')
    console.log('Verified cross-tab sign-in, draft recovery and local sign-out during relay outages')
  } finally {
    server.state.unavailable = false
    await context.close()
  }
}

async function lifecycle() {
  const page = await sandbox()
  await click(page, /Sam.*Sandbox/)
  await click(session(page), 'Connect an app')
  await see(dialog(page), /only changes synthetic assignments/)
  await page.keyboard.press('Escape')
  await click(page, /Sam.*Sandbox/)
  await page.getByRole('heading', { name: 'Rollouts', exact: true }).click()
  await session(page).waitFor({ state: 'hidden' })
  await click(page, /^v5, 64 accounts/)
  await see(page, 'After · v5')
  await nav(page, 'Functions')
  await see(page, '10 accounts with override')
  await see(page, '57 accounts with override')
  await page.getByLabel('Search functions').fill('t_18')
  assert.equal(await page.locator('.function').count(), 1)
  await click(page, 'Create rollout')
  assert.ok(await checkbox(page, 'loadExtensions()').isChecked())
  assert.equal(await checkbox(page, 'restoreTabs()').isChecked(), false)
  await click(page, 'Cancel')
  const first = page.locator('.matrix button').first()
  await first.focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await see(dialog(page), 'user_118')
  assert.match(await dialog(page).innerText(), /1 tab · \d extensions/)
  await page.keyboard.press('Escape')
  await click(page, '1%')
  const preview = page.locator('.prospect .squares button')
  await preview.first().focus()
  await page.keyboard.press('ArrowDown')
  assert.equal(await preview.nth(20).evaluate(b => b === document.activeElement), true)
  await click(page, 'Compare an account')
  await click(page, 'Leo · user_118')
  await see(dialog(page), 'Proposed')
  assert.match(await dialog(page).innerText(), /3 tabs · \d extensions/)
  await click(page, 'Close')
  await click(page, '50%')
  await checkbox(page, 'loadExtensions()').check()
  await see(editor(page), '17 added')
  await see(editor(page), '30 changed')
  await see(editor(page), /group A would receive tested code/)
  assert.equal(await page.locator('.prospect b').innerText(), '53')
  await click(page, 'Review changes')
  await see(dialog(page), /53 accounts/)
  await see(dialog(page), /group A would receive tested code/)
  await layout(page)
  const other = await page.context().newPage()
  observe(other, base)
  await other.goto(url)
  await click(other, 'Pause')
  await reason(other).fill('Outdated review')
  await confirm(page, 'Publish changes', 'Expand the fast startup trial', 8)
  assert.equal(await page.locator('.reach b').innerText(), '78')
  await click(dialog(other), 'Pause')
  await see(dialog(other), /This workspace changed/)
  await click(other, 'Reload workspace')
  await version(other, 8)
  await other.close()
  await page.reload()
  await version(page, 8)
  await see(editor(page), '53 accounts matched')
  await click(page, 'Rollout history')
  await see(page, 'Expand the fast startup trial')
  await button(page, 'Details').first().click()
  await see(page, 'Before · v6')
  await click(page, 'Restore v6')
  await confirm(page, 'Roll back to v6', 'Return just this rollout to 10%', 9)
  await nav(page, 'Rollouts')
  assert.equal(await page.locator('.reach b').innerText(), '61')
  assert.equal(await checkbox(page, 'loadExtensions()').isChecked(), false)
  await click(page, 'Pause')
  await confirm(page, 'Pause', 'Hold the pilot', 10)
  await see(editor(page), 'paused')
  await click(page.getByRole('complementary'), /Recover Maya/)
  await click(page, 'Pause')
  await click(dialog(page), 'Compare an account')
  await see(dialog(page), 'Startup failed · damaged tab list')
  await click(dialog(page), 'Leo · user_118')
  await see(dialog(page).locator('.inspection'), 'user_118')
  assert.equal(await dialog(page).getByText(/3 tabs · \d extensions/).count(), 2)
  await click(dialog(page), 'Cancel')
  await click(page.getByRole('complementary'), /Last file on startup/)
  await click(page, 'Resume')
  await confirm(page, 'Resume', 'Restart the pilot', 11)
  await click(page.getByRole('complementary'), /Skip extension loading/)
  await see(editor(page), '57 accounts in B')
  await see(editor(page), '43 in A')
  await page.getByLabel('Search rollouts').fill('loadExtensions')
  assert.equal(await page.locator('.choice').count(), 2)
  await page.getByLabel('Filter by status').selectOption('draft')
  assert.equal(await page.locator('.choice').count(), 1)
  await click(page.getByRole('complementary'), /Minimal startup/)
  await click(page, 'Archive')
  await confirm(page, 'Archive', 'Retire combined launch', 12)
  await see(editor(page), 'archived')
  assert.ok(await button(page, 'Export plan').isEnabled())
  await click(page, 'Restore')
  await confirm(page, 'Roll back to v7', 'Restore the draft', 13)
  await see(editor(page), 'draft')
  page.once('dialog', event => event.accept())
  await click(page, /Sam.*Sandbox/)
  await click(session(page), 'Reset sandbox')
  await version(page, 7)
  await page.reload()
  await version(page, 7)
  await page.context().close()
  console.log('Verified account comparison, reach, review, concurrent changes, persistence, rollback and reset')
}

async function plansAndSignal() {
  const page = await sandbox(1440)
  await click(page, 'New rollout')
  await page.getByLabel('Rollout name').fill('Extension test')
  await click(page, '100%')
  await see(page.locator('.prospect b'), '100')
  const duringKeyChange = await page.getByLabel('Assignment key').evaluate(async input => {
    const grid = document.querySelector('.prospect .squares')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'another-key')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await Promise.resolve()
    return [grid.isConnected, document.querySelector('.prospect b').textContent,
      document.querySelector('.reach b').textContent, document.querySelector('.detail-foot .primary').disabled]
  })
  assert.deepEqual(duringKeyChange, [true, '100', '100', true])
  await button(page, 'Review rollout').and(page.locator(':enabled')).waitFor()
  await click(page, 'Import')
  const json = page.getByLabel('Plan JSON')
  await json.fill('{"rule":{"kind":"user","subject":"user_290"},"allowed":["missing"]}')
  await click(page, 'Use plan')
  await see(dialog(page), /Check the selected functions/)
  const plan = { rule: { kind: 'experiment', key: 'extension-test-2' }, allowed: ['t_18'] }
  await json.fill(JSON.stringify(plan))
  await click(page, 'Use plan')
  await see(editor(page), 'If published')
  await click(page, 'Export plan')
  assert.deepEqual(JSON.parse(await json.inputValue()), plan)
  const download = page.waitForEvent('download')
  await click(page, 'Download')
  assert.deepEqual(JSON.parse(await readFile(await (await download).path(), 'utf8')), plan)
  await click(page, 'Close')
  await click(page, 'Save draft')
  await see(dialog(page), /Saving a draft leaves assignments unchanged/)
  await confirm(page, 'Save draft', 'Check sample size', 8)
  assert.equal(await page.locator('.reach b').innerText(), '61')
  await nav(page, 'Signal')
  await click(page, 'Find occurrence')
  await see(page, /Sample occurrence/)
  await click(page, 'Draft hotfix')
  assert.equal(await checkbox(page, 'restoreTabs()').isChecked(), false)
  await checkbox(page, 'loadExtensions()').check()
  await page.getByLabel('Verified JWT subject').fill('missing')
  await see(editor(page), /not in the eligible audience/)
  await page.getByLabel('Verified JWT subject').fill('user_290')
  await click(page, 'Review rollout')
  assert.equal(await reason(page).inputValue(), 'Signal EDITOR-42 · event demo-event-17')
  await confirm(page, 'Publish changes', '', 9)
  await nav(page, 'Activity')
  await see(page, 'Signal EDITOR-42 · event demo-event-17')
  await page.context().close()
  console.log('Verified plan validation and downloads, drafts, Signal evidence and manual hotfix targeting')
}

async function performance() {
  const page = await sandbox()
  const detail = page.getByRole('region', { name: 'Performance details' })
  const list = page.getByRole('complementary', { name: 'Published rollouts' })
  const revision = page.getByLabel('Published revision')
  const metric = async (label, expected) => {
    const row = detail.getByRole('row').filter({ has: page.getByRole('rowheader', { name: label, exact: true }) })
    await row.waitFor()
    assert.deepEqual(await row.getByRole('cell').allTextContents(), expected)
  }
  await see(editor(page), /120 calls · 0.83% failed/)
  await click(page, /View performance/)
  await see(detail, /Sample data/)
  assert.equal(await revision.inputValue(), '6')
  await metric('Calls', ['1,080', '120', ''])
  await metric('Failures', ['18', '1', ''])
  await metric('p95 latency', ['80 ms', '32 ms', '−48 ms'])
  await revision.selectOption('4')
  await see(detail, '+24 ms')
  await metric('Failures', ['2', '6', ''])
  await click(page, '1h')
  await see(detail, 'No calls recorded')
  await click(page, '7d')
  await see(detail, /Last 7 days/)
  await click(list, /Skip extension loading/)
  await see(detail, 'B · Override')
  await metric('Failure rate', ['0.38%', '1.32%', '+0.94 pp'])
  await click(list, /Recover Maya/)
  await see(detail, /no control group/)
  await see(detail, /Fewer than 100 calls for Hotfix/)
  await metric('Calls', ['11'])
  assert.equal(await detail.getByText('Base', { exact: true }).count(), 0)
  await click(list, /Last file on startup/)
  await click(page, 'Run 100 startups')
  await see(detail, /Local run/)
  await metric('Calls', ['90', '10', ''])
  await metric('Failures', ['4', '0', ''])
  await click(list, /Skip extension loading/)
  await see(detail, 'B · Override')
  await metric('Calls', ['42', '54', ''])
  await click(page, 'Back to sample data')
  await see(detail, /Sample data/)
  await metric('Calls', ['528', '684', ''])
  await click(list, /Last file on startup/)
  await click(page, 'View rollout')
  await click(page, '50%')
  await checkbox(page, 'loadExtensions()').check()
  await click(page, 'Review changes')
  await confirm(page, 'Publish changes', 'Expand canary and skip extensions', 8)
  await click(page, /View performance/)
  await see(detail, 'No calls recorded')
  await click(page, 'Run 100 startups')
  await see(detail, /Local run/)
  // 47 accounts outside this canary, 25 of them getting loadExtensions
  // from the other rollout. Both tested tiles use the 22 clean controls.
  await metric('Calls', ['22', '53', ''])
  await metric('Failures', ['1', '0', ''])
  await page.getByLabel('Measured function').selectOption('t_18')
  await see(detail, /25 accounts excluded from the current control group/)
  await metric('Calls', ['21', '53', ''])
  await click(list, /Skip extension loading/)
  await see(detail, /21 accounts excluded/)
  await metric('Calls', ['21', '55', ''])
  await layout(page)
  await page.context().close()
  console.log('Verified per-revision performance, actual compiled startup calls, shared grants and excluded controls')
}

async function homepage() {
  const page = await browser.newPage({ ...localTLS, viewport: { width: 390, height: 840 }, reducedMotion: 'reduce' })
  observe(page, base)
  await page.clock.install()
  await page.goto(new URL('?example=canary#demo', base).href)
  assert.equal(await page.getByRole('link', { name: 'Dashboard', exact: true }).getAttribute('href'), '/dashboard/')
  assert.equal(await page.getByRole('link', { name: /Signal performance/ }).getAttribute('href'), '/dashboard/#signal')
  await click(page, '10%')
  await page.getByRole('checkbox', { name: /loadExtensions/ }).check()
  const link = page.getByRole('link', { name: /Open in dashboard/ })
  await page.locator('a[href="/dashboard/#canary=10&tiles=t_17,t_18"]').waitFor()
  await link.click()
  await login(page)
  await version(page, 7)
  await see(editor(page), '4 changed')
  assert.equal(page.url(), url)
  assert.equal(await page.getByRole('slider').inputValue(), '10')
  assert.equal(await page.getByLabel('Assignment key').inputValue(), 'restore-canary')
  assert.ok(await checkbox(page, 'loadExtensions()').isChecked())
  await layout(page)
  await click(page, 'Cancel')
  await page.goto('about:blank')
  await page.goto(url + '#canary=100&tiles=missing')
  await version(page, 7)
  assert.equal(await page.getByLabel('Rollout name').count(), 0)
  assert.equal(page.url(), url)
  await page.goto('about:blank')
  await page.goto(url + '#signal')
  await see(page.getByRole('region', { name: 'Performance details' }), /Sample data/)
  assert.equal(page.url(), url)
  await page.close()
  console.log('Verified a playground canary prepopulates an unsaved draft and invalid links are ignored')
}

async function mobile() {
  for (const width of [320, 390, 768, 900, 1024]) {
    const page = await sandbox(width)
    if (width === 320 || width === 390) {
      // A slow font download must not let a new label push the slider
      // or actions away from the pointer during an edit.
      await see(editor(page), /120 calls/)
      const positions = () => page.evaluate(() => ['.plot', '#percent', '.detail-foot']
        .map(q => Math.round(document.querySelector(q).getBoundingClientRect().top + scrollY)))
      for (const font of ['system-ui, sans-serif', 'Verdana, sans-serif']) {
        await page.evaluate(font => { document.body.style.fontFamily = font }, font)
        const start = await positions()
        for (const value of ['50%', '100%', '10%']) {
          await click(page, value)
          assert.deepEqual(await positions(), start, font + ' at ' + width + 'px and ' + value)
        }
      }
      await page.evaluate(() => { document.body.style.removeProperty('font-family') })
    }
    await click(page, '25%')
    await click(page, 'Review changes')
    await reason(page).waitFor()
    await layout(page)
    await click(dialog(page), 'Cancel')
    await click(page, 'Discard')
    await nav(page, 'Functions')
    await layout(page)
    await nav(page, 'Activity')
    await button(page, 'Details').first().click()
    await layout(page)
    await nav(page, 'Signal')
    await see(page, /120 calls · 0.83% failed/)
    await click(page, 'Run 100 startups')
    await see(page, 'Run again')
    await layout(page)
    await click(page, 'Find occurrence')
    await button(page, 'Draft hotfix').waitFor()
    await layout(page)
    await page.context().close()
  }
  console.log('Verified responsive layouts from 320px to 1024px')
}

async function temporarySession() {
  const page = await browser.newPage(localTLS)
  observe(page, base)
  await page.addInitScript(() => Object.defineProperty(window, 'indexedDB', { value: undefined }))
  await page.clock.install()
  await page.goto(url)
  await login(page)
  await see(page, 'Temporary session')
  await click(page, /Sam.*Sandbox/)
  await see(session(page), /Reloading clears your changes/)
  assert.equal(await button(page, 'Reset sandbox').count(), 0)
  await page.keyboard.press('Escape')
  await click(page, 'Pause')
  await confirm(page, 'Pause', 'Pause for this tab', 8)
  await page.reload()
  await version(page, 7)
  await page.close()
  console.log('Verified storage fallback explicitly reports temporary changes')
}

async function localSample() {
  const dir = await mkdtemp(join(tmpdir(), 'mosaic-local-'))
  const log = openLog(join(dir, 'sample.sqlite'), sample, 'sample-v1', await seededEntries())
  const page = await browser.newPage()
  let server
  try {
    await assert.rejects(start(undefined, 0, {}), /MOSAIC_LOCAL_TOKEN/)
    const token = crypto.randomUUID()
    const local = { workspace: sample, store: log.store, port: 0 }
    await assert.rejects(serveDashboard(local), /Configure an operator/)
    const operator = { name: 'Local operator', role: 'operator', token }
    await assert.rejects(serveDashboard({ ...local, operators: [{ ...operator, token: '' }] }), /random/)
    server = await serveDashboard({ ...local, operators: [operator] })
    const read = await fetch(server.url + '/operator', {
      method: 'POST', headers: { 'X-Mosaic-Client': 'dashboard', 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'read' }),
    })
    assert.equal(read.status, 401)
    observe(page, server.url, true)
    await page.goto(server.url + '/dashboard/')
    await see(page, 'Open dashboard')
    assert.equal(await button(page, 'New rollout').count(), 0)
    await page.getByLabel('Operator or viewer token').fill('invalid')
    await click(page, 'Sign in')
    await see(page, 'Enter a valid operator or viewer token.')
    await page.getByLabel('Operator or viewer token').fill(token)
    await click(page, 'Sign in')
    await click(page, /Local operator.*Operator/)
    await see(session(page), /Changes stay in the local SQLite database/)
    assert.equal(await button(page, 'Reset sandbox').count(), 0)
    await click(session(page), 'Sign out')
    await see(page, 'Open dashboard')
    console.log('Verified the local SQLite sample requires an operator token')
  } finally {
    await page.close()
    await server?.close()
    log.close()
    await rm(dir, { recursive: true, force: true })
  }
}

async function configured() {
  const dir = await mkdtemp(join(tmpdir(), 'mosaic-dashboard-'))
  let server
  const context = await browser.newContext({ reducedMotion: 'reduce' })
  const page = await context.newPage()
  try {
    const { env, file, issue, config } = await dashboardFixture(dir)
    // Exercise deployment names longer than the friendly sample labels.
    await writeFile(file, JSON.stringify({ ...config, project: 'workspace-' + 'a'.repeat(66),
      environment: 'staging-' + 'b'.repeat(68) }))
    const catalog = JSON.parse(await readFile(join(dir, config.catalog), 'utf8'))
    for (let i = 1; i <= 62; i++) catalog.tiles.push({
      id: 'tile_' + i, name: 'loadPlugin' + i, revision: 'v1', effect: 'Use a compatible plugin loader',
    })
    await writeFile(join(dir, config.catalog), JSON.stringify(catalog))
    server = await start(file, 0, env)
    const { url } = server
    observe(page, url, true, [503])
    const response = await page.goto(url + '/')
    assert.equal(page.url(), url + '/dashboard/')
    assert.match(response.headers()['cache-control'], /private, no-store/)
    assert.match(response.headers()['content-security-policy'], /connect-src 'self'/)
    assert.match(await (await fetch(url + '/dashboard/licenses.txt')).text(), /lucide-react/)
    const signIn = async token => {
      await page.getByLabel('Operator or viewer token').fill(token)
      await click(page, 'Sign in')
    }
    await signIn(env.MOSAIC_ADMIN)
    await click(page, /Lena.*Operator/)
    await see(session(page), 'Signed in as Lena')
    await see(session(page), /You can publish/)
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 390, height: 844 })
    assert.ok(await page.evaluate(() => document.querySelector('.environment').getBoundingClientRect().right <
      document.querySelector('.bar .tools').getBoundingClientRect().left))
    await version(page, 0)
    await click(page, 'Create rollout')
    await page.getByLabel('Rollout name').fill('Private canary')
    await click(page, '100%')
    await see(editor(page).locator('.prospect b'), '2')
    assert.equal(await page.locator('.prospect button, .matrix button').count(), 0)
    const grid = await page.locator('.prospect .squares').elementHandle()
    const plot = await page.locator('.projection-line').elementHandle()
    const release = Promise.withResolvers()
    const requests = []
    const delayPreview = async route => {
      const query = route.request().postDataJSON()
      if (query.kind !== 'preview') return route.continue()
      requests.push(query.edit.draft.plan.rule.percent)
      const response = await route.fetch()
      const data = await response.json()
      assert.ok(!data.coverage.samples && !data.matches && !data.changes)
      await release.promise
      await route.fulfill({ response })
    }
    await page.route('**/operator', delayPreview)
    try {
      const sent = page.waitForRequest(r => r.url().endsWith('/operator') && r.postDataJSON().kind === 'preview')
      await click(page, '25%')
      await sent
      await click(page, '50%')
      await page.getByRole('slider').press('Home')
      assert.equal(await page.getByRole('slider').inputValue(), '0')
      assert.ok(await button(page, 'Review rollout').isDisabled())
      assert.ok(await button(page, 'Compare an account').isDisabled())
      assert.ok(await grid.evaluate(el => el.isConnected))
      assert.ok(await plot.evaluate(el => el.isConnected))
      assert.equal(await page.locator('.reach b').innerText(), '2')
      release.resolve()
      await button(page, 'Review rollout').and(page.locator(':enabled')).waitFor()
      assert.equal(await page.locator('.reach b').innerText(), '0')
      assert.deepEqual(requests, [25, 0])
      await version(page, 0)
    } finally {
      release.resolve()
      await page.unroute('**/operator', delayPreview)
    }
    await page.route('**/operator', route => route.fulfill({
      status: 503, json: { error: 'Temporarily unavailable' },
    }), { times: 1 })
    await click(page, '100%')
    await see(editor(page), 'Retry preview')
    await see(page.locator('.axis'), 'Preview')
    assert.equal(await page.locator('.reach b').innerText(), '0')
    assert.ok(await button(page, 'Review rollout').isDisabled())
    await click(page, 'Retry preview')
    await button(page, 'Review rollout').and(page.locator(':enabled')).waitFor()
    assert.equal(await page.locator('.reach b').innerText(), '2')
    await click(page, 'Hotfix')
    await page.getByLabel('Rollout name').fill('Recover a single account')
    await see(editor(page), 'Enter an account ID to preview the hotfix.')
    assert.ok(await button(page, 'Review rollout').isDisabled())
    await click(page, /Lena.*Operator/)
    page.once('dialog', event => event.dismiss())
    await click(session(page), 'Sign out')
    assert.equal(await page.getByLabel('Rollout name').inputValue(), 'Recover a single account')
    await page.getByLabel('Verified JWT subject').fill('user_290')
    await see(editor(page).locator('.prospect b'), '1')
    // Clearing the form ends the previous preview. A new subject must
    // never inherit that answer while its own request is still in flight.
    await page.getByLabel('Verified JWT subject').clear()
    const resume = Promise.withResolvers()
    const checkSubject = async route => {
      if (route.request().postDataJSON().kind !== 'preview') return route.continue()
      await resume.promise
      await route.continue()
    }
    await page.route('**/operator', checkSubject)
    try {
      const sent = page.waitForRequest(r => r.url().endsWith('/operator') && r.postDataJSON().kind === 'preview')
      await page.getByLabel('Verified JWT subject').fill('user_118')
      await sent
      await see(page.locator('.axis'), 'Now')
      assert.equal(await page.locator('.reach b').innerText(), '0')
      assert.ok(await button(page, 'Review rollout').isDisabled())
    } finally {
      resume.resolve()
    }
    await button(page, 'Review rollout').and(page.locator(':enabled')).waitFor()
    await page.unroute('**/operator', checkSubject)
    await page.getByLabel('Verified JWT subject').fill('user_290')
    await page.getByLabel('Search overrides').fill('tile_62')
    assert.equal(await editor(page).getByRole('checkbox').count(), 1)
    await checkbox(page, 'loadPlugin62()').check()
    await page.getByLabel('Search overrides').fill('')
    await click(page, '2 selected')
    assert.equal(await editor(page).getByRole('checkbox').count(), 2)
    // Unchecking in the selected-only view removes the checkbox immediately.
    await checkbox(page, 'loadPlugin62()').click()
    assert.equal(await editor(page).getByRole('checkbox').count(), 1)
    await click(page, 'Show all')
    assert.equal(await checkbox(page, 'loadPlugin62()').isChecked(), false)
    assert.equal(await editor(page).getByRole('checkbox').count(), 64)
    await click(page, 'Review rollout')
    await reason(page).waitFor()
    await layout(page)
    // The second tab's manual refresh has already read v0 when the first
    // one publishes v1. It must catch up without waiting for the poll.
    const viewer = await context.newPage()
    observe(viewer, url, true)
    await viewer.goto(url + '/dashboard/')
    await viewer.getByLabel('Operator or viewer token').fill(env.MOSAIC_VIEWER)
    await click(viewer, 'Sign in')
    await version(viewer, 0)
    const snapshot = Promise.withResolvers()
    const deliver = Promise.withResolvers()
    await viewer.route('**/operator', async route => {
      const response = await route.fetch()
      snapshot.resolve()
      await deliver.promise
      await route.fulfill({ response })
    }, { times: 1 })
    try {
      await click(viewer, 'Refresh workspace')
      await snapshot.promise
      await confirm(page, 'Publish changes', 'Confirmed support case', 1)
    } finally { deliver.resolve() }
    await version(viewer, 1)
    await viewer.close()
    assert.equal(await page.locator('.reach b').innerText(), '1')
    assert.equal(await page.locator('.matrix button').count(), 0)
    assert.equal(await button(page, 'Reset sandbox').count(), 0)
    assert.equal(await page.getByText(/user_118/).count(), 0)
    const select = async token => {
      const res = await fetch(url + '/selection', {
        method: 'POST', headers: { Authorization: 'Bearer ' + token, 'X-Mosaic-Release': 'editor@1' },
      })
      assert.equal(res.status, 200)
      return res.json()
    }
    const token = await issue('user_290')
    assert.deepEqual((await select(token)).tiles, [{ id: 't_17', revision: 'r_1' }])
    assert.equal(await select(await issue('user_118')), null)
    // An earlier workspace refresh must not repopulate a logged-out session.
    const started = Promise.withResolvers()
    const delay = Promise.withResolvers()
    await page.route('**/operator', async route => {
      const reply = await route.fetch()
      started.resolve()
      await delay.promise
      await route.fulfill({ response: reply })
    }, { times: 1 })
    await click(page, 'Refresh workspace')
    await started.promise
    await click(page, /Lena.*Operator/)
    await click(session(page), 'Sign out')
    const completed = page.waitForResponse('**/operator')
    delay.resolve()
    await (await completed).finished()
    await see(page, 'Open dashboard')
    await signIn(env.MOSAIC_VIEWER)
    await click(page, /Alex.*Viewer/)
    await see(session(page), 'Signed in as Alex')
    await see(session(page), /view-only access/)
    await layout(page)
    await page.keyboard.press('Escape')
    await see(page, 'View only')
    assert.equal(await button(page, 'New rollout').count(), 0)
    assert.equal(await button(page, 'Review audience').count(), 0)
    assert.equal(await button(page, 'Pause').count(), 0)
    assert.ok(await checkbox(page, 'restoreTabs()').isDisabled())
    await nav(page, 'Activity')
    await see(page, 'Confirmed support case')
    await page.reload()
    await signIn(env.MOSAIC_ADMIN)
    await click(page, 'Review audience')
    await see(dialog(page), /server file matches all 2 accounts/)
    assert.equal(await button(page, 'Update audience').count(), 0)
    await click(dialog(page), 'Done')
    const updateAudience = subjects => writeFile(join(dir, config.subjects), JSON.stringify(subjects))
    await updateAudience(['user_118', 'new-account'])
    await click(page, 'Review audience')
    await see(dialog(page), '1 joining · 1 leaving')
    await see(dialog(page), '1 back to base')
    await see(dialog(page), /hotfix will stay live/)
    assert.doesNotMatch(await dialog(page).innerText(), /new-account|user_118/)
    assert.equal((await select(token)).tiles.length, 1)
    await layout(page)
    await confirm(page, 'Update audience', 'Refresh the pilot list', 2)
    await see(editor(page), /account is outside the audience/)
    assert.equal(await select(token), null)
    await click(page, /^v2, 0 accounts, Audience updated/)
    await see(page, 'Refresh the pilot list')
    await see(page, '2 accounts eligible · 1 joined · 1 left')
    await updateAudience(['user_290', 'user_118', 'new-account'])
    await click(page, 'Review audience')
    await see(dialog(page), /hotfix will apply again/)
    await confirm(page, 'Update audience', 'Readmit the support account', 3)
    assert.equal((await select(token)).tiles.length, 1)
    await nav(page, 'Rollouts')
    await click(page, 'Pause')
    await confirm(page, 'Pause', 'Repair verified', 4)
    assert.equal(await select(token), null)
    assert.ok(await page.evaluate(async () =>
      !localStorage.length && !sessionStorage.length && !(await indexedDB.databases()).length))
    await layout(page)
    // Revocation can arrive from a background read while a confirmed
    // write response is still travelling back to this browser.
    await click(page, 'Resume')
    await reason(page).fill('Check session expiry during a write')
    const written = Promise.withResolvers()
    const respond = Promise.withResolvers()
    await page.route('**/operator', async route => {
      const { kind } = route.request().postDataJSON()
      if (kind === 'read') return route.fulfill({ status: 401, json: { error: 'Session expired' } })
      if (kind !== 'write') return route.continue()
      const response = await route.fetch()
      written.resolve()
      await respond.promise
      await route.fulfill({ response })
    })
    const late = page.waitForResponse(r => r.url().endsWith('/operator') && r.request().postDataJSON().kind === 'write')
    try {
      await click(dialog(page), 'Resume')
      await written.promise
      await page.evaluate(() => {
        const update = new BroadcastChannel('mosaic-operator')
        update.postMessage('updated')
        update.close()
      })
      await see(page, 'Open dashboard')
    } finally { respond.resolve() }
    await (await late).finished()
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
    assert.equal(await page.getByRole('navigation').count(), 0)
    await see(page, 'Open dashboard')
    console.log('Verified operator and viewer permissions, JWT selection, audience review, pause and account isolation')
  } finally {
    await context.close()
    await server?.close()
    await rm(dir, { recursive: true, force: true })
  }
}

async function operator(url, token, body) {
  const response = await fetch(url + '/operator', {
    method: 'POST', headers: { 'X-Mosaic-Client': 'dashboard', 'Content-Type': 'application/json',
      Authorization: 'Bearer ' + token }, body: JSON.stringify(body),
  })
  assert.equal(response.status, 200)
  return response.json()
}

async function savedPreview() {
  const dir = await mkdtemp(join(tmpdir(), 'mosaic-dashboard-preview-'))
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 390, height: 844 } })
  const deliver = Promise.withResolvers()
  let server
  try {
    const { file, config, env } = await dashboardFixture(dir)
    const subjects = Array.from({ length: 12_500 }, (_, i) => 'account_' + i)
    await writeFile(join(dir, config.subjects), JSON.stringify(subjects))
    server = await start(file, 0, env)
    const post = body => operator(server.url, env.MOSAIC_ADMIN, body)
    const initial = await post({ kind: 'read' })
    const live = await post({ kind: 'write', write: {
      expected: initial.version, operation: crypto.randomUUID(), reason: 'Start a canary',
      edit: { id: 'pilot', action: 'publish', draft: { name: 'Startup pilot',
        plan: { rule: { kind: 'canary', key: 'pilot', percent: 10 }, allowed: ['t_17'] } } },
    } })
    observe(page, server.url, true, [409])
    await page.clock.install()
    await page.goto(server.url + '/dashboard/')
    await page.getByLabel('Operator or viewer token').fill(env.MOSAIC_ADMIN)
    await click(page, 'Sign in')
    await see(page.locator('.prospect'), live.coverage.reach.toLocaleString('en-US'))
    const positions = () => page.evaluate(async () => {
      await document.fonts.ready
      return ['#percent', '.detail-foot'].map(q => Math.round(document.querySelector(q).getBoundingClientRect().top + scrollY))
    })
    const before = await positions()
    await click(page, '100%')
    await see(page.locator('.prospect'), '12,500')
    assert.deepEqual(await positions(), before)
    await layout(page)
    await click(page, 'Discard')
    await click(page, 'Pause')
    await confirm(page, 'Pause', 'Hold the pilot', 2)
    const resume = button(page, 'Resume')
    await resume.and(page.locator(':enabled')).waitFor()
    const grid = await page.locator('.prospect .squares').elementHandle()
    const reach = () => page.locator('.prospect b').innerText()
    const filled = () => page.locator('.prospect .squares .one').count()
    const count = await reach()
    const squares = await filled()
    assert.ok(squares > 0)
    await click(page, '100%')
    await see(page.locator('.prospect'), '12,500')
    const held = Promise.withResolvers()
    const hold = async route => {
      if (route.request().postDataJSON().kind === 'preview') await held.promise
      await route.continue()
    }
    await page.route('**/operator', hold)
    try {
      await click(page, 'Discard')
      assert.ok(await resume.isDisabled())
      assert.equal(await reach(), count)
      assert.equal(await filled(), squares)
    } finally { held.resolve() }
    await resume.and(page.locator(':enabled')).waitFor()
    await page.unroute('**/operator', hold)
    const pause = await post({ kind: 'read' })
    const withFix = await post({ kind: 'write', write: {
      expected: pause.version, operation: crypto.randomUUID(), reason: 'Fix an extension',
      edit: { id: 'fix', action: 'publish', draft: { name: 'Hotfix',
        plan: { rule: { kind: 'user', subject: subjects[0] }, allowed: ['t_18'] } } },
    } })
    await page.route('**/operator', async route => {
      if (route.request().postDataJSON().kind === 'preview') await deliver.promise
      await route.continue()
    })
    const pending = page.waitForRequest(r => r.url().endsWith('/operator') && r.postDataJSON().kind === 'preview')
    await page.clock.fastForward(15_100)
    await pending
    await version(page, 3)
    await see(editor(page), 'If published')
    assert.equal(await reach(), count)
    assert.equal(await filled(), squares)
    assert.ok(await resume.isDisabled())
    deliver.resolve()
    await resume.and(page.locator(':enabled')).waitFor()
    assert.ok(await grid.evaluate(el => el.isConnected))
    assert.equal(await reach(), count)
    // A write just after polling may race the next edit. The 409 should
    // trigger a read immediately without clearing the last preview.
    await click(page, '100%')
    await see(page.locator('.prospect b'), '12,500')
    await post({ kind: 'write', write: {
      expected: withFix.version, operation: crypto.randomUUID(), reason: 'Pause the unrelated fix',
      edit: { id: 'fix', action: 'pause' },
    } })
    const reread = page.waitForRequest(r => r.url().endsWith('/operator') && r.postDataJSON().kind === 'read')
    await page.getByRole('slider').press('Home')
    await reread
    await see(page.getByRole('alert'), /This workspace changed/)
    await version(page, 3)
    assert.equal(await reach(), '12,500')
    assert.ok(await button(page, 'Review & resume').isDisabled())
    await click(page, 'Discard')
    await version(page, 4)
    console.log('Verified stable five-digit counts and paused rollout previews during a team update')
  } finally {
    deliver.resolve()
    await page.close()
    await server?.close()
    await rm(dir, { recursive: true, force: true })
  }
}

try {
  await gate()
  if (!live) {
    await signup()
    await google()
    await accounts()
    await connectionLoss()
    await livePreview()
    await lifecycle()
    await plansAndSignal()
    await performance()
    await homepage()
    await mobile()
    await temporarySession()
    await localSample()
    await configured()
    await savedPreview()
    await connectedSignal()
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server?.close()
}

async function connectedSignal() {
  const dir = await mkdtemp(join(tmpdir(), 'mosaic-dashboard-signal-'))
  const page = await browser.newPage({ reducedMotion: 'reduce' })
  let server
  const delayed = Promise.withResolvers()
  const publication = Promise.withResolvers()
  const started = Promise.withResolvers()
  try {
    const { env, file, config } = await dashboardFixture(dir)
    const token = crypto.randomUUID()
    await writeFile(file, JSON.stringify({ ...config, signal: { org: 'demo', project: 'editor' } }))
    let mode = 'indexed'
    let calls = 120
    server = await start(file, 0, { ...env, SIGNAL_AUTH_TOKEN: token }, async (url, options) => {
      assert.equal(options.headers.Authorization, 'Bearer ' + token)
      const { searchParams } = new URL(url)
      const hours = Number(searchParams.get('hours'))
      if (hours === 168) { started.resolve(); await delayed.promise }
      if (mode === 'publishing') await publication.promise
      if (mode === 'denied') return new Response('private-note', { status: 403 })
      if (mode === 'limited') return new Response('private-note', { status: 429 })
      if (mode === 'serverError') return new Response('private-note', { status: 500 })
      if (mode === 'offline') throw new Error('private-note')
      const row = { route: searchParams.get('route'), requests: hours === 168 ? 990 : calls, errors: 2,
        p50Ms: 1, p95Ms: 4, p99Ms: 7, recentTraceId: 'abc123', extra: 'private-note' }
      const routes = mode === 'empty' ? [] : [{ ...row, op: 'mosaic.override' }]
      if (mode === 'indexed' || mode === 'mixed') routes.push({ ...row, op: 'mosaic.base', requests: 300, p95Ms: 6 })
      if (mode === 'mixed') routes.push({ ...row, op: 'private-note' })
      return Response.json({ project: 'editor', source: mode === 'recent' ? 'recent' : 'indexed',
        hours: mode === 'recent' ? 1 : hours, routes })
    })
    const post = body => operator(server.url, env.MOSAIC_ADMIN, body)
    const { version } = await post({ kind: 'read' })
    const live = await post({ kind: 'write', write: { expected: version, operation: crypto.randomUUID(), reason: 'Measure recovery',
      edit: { id: 'trial', action: 'publish', draft: { name: 'Startup canary',
        plan: { rule: { kind: 'canary', key: 'restore-canary', percent: 1 }, allowed: ['t_17'] } } } } })
    observe(page, server.url, true, [502, 503])
    await page.clock.install()
    await page.goto(server.url + '/dashboard/')
    await page.getByLabel('Operator or viewer token').fill(env.MOSAIC_VIEWER)
    await click(page, 'Sign in')
    await click(page, /View performance/)
    const detail = page.getByRole('region', { name: 'Performance details' })
    await see(detail, '−2 ms')
    const chart = await detail.getByRole('table').elementHandle()
    const controls = await page.getByLabel('Published revision').elementHandle()
    calls = 243
    await page.clock.fastForward(30_100)
    await see(detail, '243')
    assert.ok(await chart.evaluate(table => table.isConnected))
    assert.ok(await controls.evaluate(select => select.isConnected))
    for (const failure of ['limited', 'serverError', 'offline']) {
      mode = failure
      await page.clock.fastForward(30_100)
      await see(detail, /Showing the last reading/)
      await see(detail, '243')
      assert.ok(await chart.evaluate(table => table.isConnected))
      mode = 'indexed'
      await page.clock.fastForward(30_100)
      await detail.getByRole('alert').waitFor({ state: 'detached' })
      assert.ok(await chart.evaluate(table => table.isConnected))
    }
    await click(page, 'Integration')
    await see(dialog(page), /X-Mosaic-Performance: 1/)
    await see(dialog(page), /signalPerformance.*sampleRate/)
    await page.keyboard.press('Escape')
    assert.equal(await button(page, 'Run 100 startups').count(), 0)
    assert.equal(await page.getByText(/Sample data/).count(), 0)
    const link = await detail.getByRole('link', { name: 'Canary in Signal' }).getAttribute('href')
    assert.equal(new URL(link).searchParams.get('op'), 'mosaic.override')
    assert.equal(await detail.getByRole('link', { name: /Recent trace for/ }).count(), 2)
    await click(page, '7d')
    await started.promise
    await see(detail, /Updating…/)
    await see(detail, '243')
    assert.ok(await chart.evaluate(table => table.isConnected))
    assert.doesNotMatch(await detail.innerText(), /Reading Signal/)
    await click(page, '30d')
    await see(detail, /Last 30 days/)
    const stale = page.waitForResponse(r => r.url().endsWith('/operator') && r.request().postDataJSON().hours === 168)
    delayed.resolve()
    await (await stale).finished()
    await see(detail, /Last 30 days/)
    assert.doesNotMatch(await detail.innerText(), /990/)
    mode = 'mixed'
    await click(page, 'Refresh performance')
    await see(detail, /Unexpected operations were ignored/)
    await see(detail, '−2 ms')
    assert.doesNotMatch(await page.content(), /private-note/)
    mode = 'recent'
    await click(page, 'Refresh performance')
    await see(detail, /Only recent samples/)
    await see(detail, /No base calls/)
    await see(detail, /Last hour/)
    mode = 'empty'
    await click(page, 'Refresh performance')
    await see(detail, 'No calls recorded')
    mode = 'denied'
    await click(page, 'Refresh performance')
    await see(detail, /Enable performance read access/)
    assert.ok(!(await page.content()).includes(token))
    assert.doesNotMatch(await page.content(), /private-note/)
    mode = 'indexed'
    await click(page, 'Try again')
    await see(detail, '−2 ms')
    const previous = await detail.getByRole('table').elementHandle()
    const publish = (expected, percent) => post({ kind: 'write', write: {
      expected, operation: crypto.randomUUID(), reason: 'Another operator',
      edit: { id: 'trial', action: 'publish', draft: { name: 'Startup canary',
        plan: { rule: { kind: 'canary', key: 'restore-canary', percent }, allowed: ['t_17'] } } },
    } })
    mode = 'publishing'
    const expanded = await publish(live.version, 50)
    await page.clock.fastForward(15_100)
    await see(page.locator('.context'), 'v2')
    await see(detail, /Showing v1 · restoreTabs/)
    assert.equal(await page.getByLabel('Published revision').inputValue(), '2')
    await see(detail, '243')
    assert.ok(await previous.evaluate(table => table.isConnected))
    calls = 375
    mode = 'indexed'
    publication.resolve()
    await see(detail, '375')
    assert.ok(await previous.evaluate(table => table.isConnected))
    assert.ok(await controls.evaluate(select => select.isConnected))
    assert.doesNotMatch(await detail.innerText(), /Showing v1/)
    mode = 'limited'
    const unrelated = await post({ kind: 'write', write: {
      expected: expanded.version, operation: crypto.randomUUID(), reason: 'Independent rollout',
      edit: { id: 'other', action: 'publish', draft: { name: 'Extension trial',
        plan: { rule: { kind: 'experiment', key: 'another-key' }, allowed: ['t_18'] } } },
    } })
    await page.clock.fastForward(15_100)
    await see(page.locator('.context'), 'v3')
    await see(detail, /Showing the last reading/)
    await see(detail, '375')
    assert.ok(await previous.evaluate(table => table.isConnected))
    mode = 'denied'
    await click(page, 'Refresh performance')
    await see(detail, /Enable performance read access/)
    assert.equal(await detail.getByRole('table').count(), 0)
    mode = 'indexed'
    await click(page, 'Try again')
    await see(detail, '375')
    await page.setViewportSize({ width: 320, height: 860 })
    await layout(page)
    await click(page, 'View rollout')
    assert.equal(await button(page, 'Pause').count(), 0)
    const slider = await page.getByRole('slider').elementHandle()
    await publish(unrelated.version, 100)
    await page.clock.fastForward(15_100)
    await see(page.locator('.context'), 'v4')
    assert.equal(await slider.evaluate(el => el.isConnected && el.value), '100')
    assert.ok(await page.getByRole('slider').isDisabled())
    await see(page.locator('.reach'), '2')
    console.log('Verified viewer reports, recent data, empty and denied states, retry and out-of-order Signal reads')
  } finally {
    publication.resolve()
    delayed.resolve()
    await page.close()
    await server?.close()
    await rm(dir, { recursive: true, force: true })
  }
}
