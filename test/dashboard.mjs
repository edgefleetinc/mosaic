import { strict as assert } from 'node:assert'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium, firefox, webkit } from 'playwright-core'
import { preview } from 'vite'
import { start } from '../dashboard/server/main.ts'
import { dashboardFixture } from './dashboard-fixture.mjs'

// A live URL exercises only the static browser sandbox in disposable profiles.
// The operator and JWT tests always use a private temporary directory on loopback.
const live = process.argv[2]
const headers = await readFile('site/dist/_headers', 'utf8')
const policy = headers.split('/dashboard/*')[1]?.match(/Content-Security-Policy: (.+)/)?.[1]
assert.match(policy ?? '', /connect-src 'none'/)
assert.match(policy, /frame-ancestors 'none'/)
for (const file of await readdir('site/dist', { recursive: true })) {
  assert.doesNotMatch(file, /\.(?:map|sqlite|ts|tsx|pem|env)$/)
  if (/\.(?:js|html)$/.test(file)) {
    const asset = await readFile(join('site/dist', file), 'utf8')
    assert.ok(!/X-Mosaic-Client|["'`/]\/operator["'`?]|SIGNAL_AUTH_TOKEN|MOSAIC_ADMIN|node:sqlite|\.sqlite\b/.test(asset), file)
  }
}
const server = live ? null : await preview({
  root: 'site', preview: { host: '127.0.0.1', port: 0, open: false, headers: { 'Content-Security-Policy': policy } },
})
const base = live ?? server.resolvedUrls.local[0]
const url = new URL('/dashboard/', base).href
const browser = await (process.env.MOSAIC_TEST_BROWSER === 'webkit' ? webkit.launch()
  : process.env.MOSAIC_TEST_BROWSER === 'firefox' ? firefox.launch() : chromium.launch({ channel: 'chrome' }))
const errors = []
const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' })
const click = (page, name) => button(page, name).click()
const see = (page, text) => page.getByText(text, { exact: typeof text === 'string' }).first().waitFor()
const dialog = page => page.getByRole('dialog')
const reason = page => dialog(page).getByLabel(/Reason for this change/)
const nav = (page, name) => click(page.getByRole('navigation'), name)
const editor = page => page.getByRole('region', { name: 'Rollout details' })
const checkbox = (page, name) => page.getByRole('checkbox', { name, exact: true })
const version = (page, n) => see(page.locator('.context'), 'v' + n)

function observe(page, host, operator = false) {
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', msg => {
    if (msg.type() !== 'error' || (operator && msg.text().includes('401'))) return
    errors.push(msg.text().slice(0, 160))
  })
  page.on('request', request => {
    const { pathname, origin, search } = new URL(request.url())
    if (origin !== new URL(host).origin || pathname.startsWith('/cdn-cgi/') ||
        (request.method() !== 'GET' && !(operator && request.method() === 'POST' && pathname === '/operator' && !search))) {
      errors.push('Unexpected request to ' + origin + pathname)
    }
  })
  page.on('response', response => {
    if (response.status() >= 400 && !(operator && response.status() === 401 && response.url().endsWith('/operator'))) {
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

async function sandbox(width = 1280) {
  const context = await browser.newContext({ viewport: { width, height: 880 }, reducedMotion: 'reduce' })
  const page = await context.newPage()
  observe(page, base)
  const response = await page.goto(url)
  assert.equal(response.status(), 200)
  assert.equal(response.headers()['content-security-policy'], policy)
  if (live) {
    assert.match(response.headers()['cache-control'] ?? '', /no-transform/)
    assert.equal(response.headers()['referrer-policy'], 'no-referrer')
  }
  await version(page, 7)
  assert.equal(await page.locator('script').count(), 1)
  assert.ok(await page.locator('.wordmark img').evaluate(async img => { await img.decode(); return img.naturalWidth > 0 }))
  assert.equal(await page.locator('.reach b').innerText(), '61')
  assert.equal(await page.locator('.matrix button').count(), 100)
  assert.equal(await page.locator('.matrix .squares .many').count(), 6)
  assert.equal(await page.locator('.plot button').count(), 7)
  assert.equal(await button(page, 'Review audience').count(), 0)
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

async function lifecycle() {
  const page = await sandbox()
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
  await click(page, 'Restore')
  await confirm(page, 'Roll back to v7', 'Restore the draft', 13)
  await see(editor(page), 'draft')
  page.once('dialog', event => event.accept())
  await click(page, 'Reset sandbox')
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

async function homepage() {
  const page = await browser.newPage({ viewport: { width: 390, height: 840 }, reducedMotion: 'reduce' })
  observe(page, base)
  await page.goto(new URL('?example=canary#demo', base).href)
  assert.equal(await page.getByRole('link', { name: 'Dashboard', exact: true }).getAttribute('href'), '/dashboard/')
  await click(page, '10%')
  await page.getByRole('checkbox', { name: /loadExtensions/ }).check()
  const link = page.getByRole('link', { name: /Open in dashboard/ })
  await page.locator('a[href="/dashboard/#canary=10&tiles=t_17,t_18"]').waitFor()
  await link.click()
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
  await page.close()
  console.log('Verified a playground canary prepopulates an unsaved draft and invalid links are ignored')
}

async function mobile() {
  for (const width of [320, 390, 768, 900, 1024]) {
    const page = await sandbox(width)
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
    await click(page, 'Find occurrence')
    await button(page, 'Draft hotfix').waitFor()
    await layout(page)
    await page.context().close()
  }
  console.log('Verified responsive layouts from 320px to 1024px')
}

async function temporarySession() {
  const page = await browser.newPage()
  observe(page, base)
  await page.addInitScript(() => Object.defineProperty(window, 'indexedDB', { value: undefined }))
  await page.goto(url)
  await see(page, 'Temporary session')
  await click(page, 'Pause')
  await confirm(page, 'Pause', 'Pause for this tab', 8)
  await page.reload()
  await version(page, 7)
  await page.close()
  console.log('Verified storage fallback explicitly reports temporary changes')
}

async function configured() {
  const dir = await mkdtemp(join(tmpdir(), 'mosaic-dashboard-'))
  let server
  const page = await browser.newPage({ reducedMotion: 'reduce' })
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
    observe(page, url, true)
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
    await see(page, 'Lena')
    await page.setViewportSize({ width: 390, height: 844 })
    assert.ok(await page.evaluate(() => document.querySelector('.environment').getBoundingClientRect().right <
      document.querySelector('.bar .tools').getBoundingClientRect().left))
    await version(page, 0)
    await click(page, 'Create rollout')
    await click(page, 'Hotfix')
    await page.getByLabel('Rollout name').fill('Recover a single account')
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
    await confirm(page, 'Publish changes', 'Confirmed support case', 1)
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
    await click(page, 'Sign out')
    const completed = page.waitForResponse('**/operator')
    delay.resolve()
    await (await completed).finished()
    await see(page, 'Open dashboard')
    await signIn(env.MOSAIC_VIEWER)
    await see(page, /Alex · View only/)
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
    console.log('Verified operator and viewer permissions, JWT selection, audience review, pause and account isolation')
  } finally {
    await page.close()
    await server?.close()
    await rm(dir, { recursive: true, force: true })
  }
}

try {
  await lifecycle()
  await plansAndSignal()
  await homepage()
  await mobile()
  if (!live) {
    await temporarySession()
    await configured()
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server?.close()
}
