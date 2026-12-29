// Integration tests for the actual production client + server artifacts.
// No Vite development server, application secrets or external API required.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright-core'
import { listen } from '../examples/tanstack/serve.mjs'

let browser, server, origin
before(async () => {
  server = listen(0)
  await server.ready()
  origin = new URL(server.url).origin
  browser = await chromium.launch({ channel: 'chrome' })
})
after(async () => {
  await browser?.close()
  await server?.close(true)
})

const fixtures = {
  base: { first: 'Olive oil', ids: [], checklist: ['Verify'] },
  warehouse: { first: 'Coffee beans', ids: ['t_01', 't_03'], checklist: ['Verify', 'Print'] },
  operator: { first: 'Fresh pasta', ids: ['t_01', 't_03', 't_02', 't_04'], checklist: ['Verify', 'Print', 'Add'] },
}

async function session(t, profile, context) {
  if (!context) {
    context = await browser.newContext()
    t.after(() => context.close())
  }
  const response = await context.request.post(origin + '/session', {
    form: { profile }, headers: { Origin: origin }, maxRedirects: 0,
  })
  assert.equal(response.status(), 303)
  return context
}

function privateHeaders(response) {
  const headers = response.headers()
  assert.equal(headers['cache-control'], 'private, no-store')
  assert.match(headers.vary, /Cookie/i)
  assert.equal(headers['x-content-type-options'], 'nosniff')
  assert.equal(headers['cross-origin-resource-policy'], 'same-origin')
}

async function render(context, profile) {
  const response = await context.request.get(origin, { headers: { Accept: 'text/html' } })
  assert.equal(response.status(), 200)
  privateHeaders(response)
  const html = await response.text()
  const snapshot = html.match(/name="mosaic-snapshot" content="([^"]+)"/)?.[1]
  const { first, ids, checklist } = fixtures[profile]
  assert.match(html, new RegExp('<ol><li>' + first))
  assert.equal(html.includes('Add gel packs'), checklist.includes('Add'))
  assert.equal(html.includes('Print the carrier'), checklist.includes('Print'))
  assert.doesNotMatch(html, /\.user\.cold|\.org\.depot|binding|t_0[1-4]/)
  if (!ids.length) return assert.equal(snapshot, 'base')
  assert.match(snapshot, /^[a-f0-9]{64}$/)
  const prefix = origin + '/_mosaic/' + snapshot + '/'
  const result = await context.request.get(prefix + 'manifest.json')
  assert.equal(result.status(), 200)
  privateHeaders(result)
  const manifest = await result.json()
  assert.equal(manifest.snapshot, snapshot)
  assert.equal(manifest.release, 'fulfillment@1')
  assert.deepEqual(manifest.tiles.map(tile => tile.id), ids)
  assert.doesNotMatch(JSON.stringify(manifest), /"key"|"scope"|"binding"|\.user\.|\.org\.|"factory"|"source"/)
  const paths = []
  for (const tile of manifest.tiles) {
    const path = prefix + tile.id + '/' + tile.hash + '.js'
    paths.push(path)
    const chunk = await context.request.get(path)
    privateHeaders(chunk)
    assert.equal(chunk.status(), 200)
    assert.match(chunk.headers()['content-type'], /^text\/javascript/)
    assert.equal(createHash('sha256').update(await chunk.body()).digest('hex'), tile.hash)
    assert.doesNotMatch(await chunk.text(), /\.user\.cold|\.org\.depot|sourceMappingURL|\/Users\//)
  }
  return { paths, prefix }
}

test('static client tree excludes tile source, selectors, manifests and private helpers', async () => {
  const root = resolve('examples/tanstack/dist/client')
  const files = await readdir(root, { recursive: true, withFileTypes: true })
  const assets = files.filter(entry => entry.isFile())
  assert.ok(assets.length > 1)
  for (const file of assets) {
    const content = await readFile(resolve(file.parentPath, file.name), 'utf8')
    assert.doesNotMatch(file.name, /\.map$|\.user\.|\.org\./)
    assert.doesNotMatch(content, /gel packs|Print the carrier|Pickup in |t_0[1-4]|\.user\.cold|\.org\.depot|insulated packaging|depot|desk=/)
  }
})

test('production SSR isolates concurrent sessions, denies copied URLs and revokes old snapshots', async t => {
  const [a, b, same, guest] = await Promise.all(['operator', 'warehouse', 'operator', 'base'].map(role => session(t, role)))
  const [operator, warehouse, other] = await Promise.all([
    render(a, 'operator'), render(b, 'warehouse'), render(same, 'operator'), render(guest, 'base'),
  ])
  assert.notEqual(operator.prefix, other.prefix)
  for (const ctx of [b, same, guest]) {
    for (const url of [operator.prefix + 'manifest.json', ...operator.paths]) {
      const response = await ctx.request.get(url)
      assert.equal(response.status(), 404)
      privateHeaders(response)
      assert.equal(await response.text(), '')
    }
  }
  await session(t, 'warehouse', a)
  assert.equal((await a.request.get(operator.paths[0])).status(), 404)
  assert.equal((await b.request.get(warehouse.paths[0])).status(), 200)
  await render(a, 'warehouse')
})

function checkPage(page) {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error' && !message.text().includes('Failed to load resource')) errors.push(message.text())
  })
  page.setDefaultTimeout(7000)
  return () => assert.deepEqual(errors, [])
}

async function downloadQueue(page) {
  const [file, response] = await Promise.all([
    page.waitForEvent('download'),
    page.waitForResponse(r => r.url().includes('/_serverFn/')),
    page.getByRole('button', { name: 'Export CSV' }).click(),
  ])
  assert.equal(file.suggestedFilename(), 'packing-queue.csv')
  assert.equal(response.status(), 200)
  privateHeaders(response)
  assert.equal(response.request().headers()['x-mosaic-snapshot'],
    await page.locator('meta[name=mosaic-snapshot]').getAttribute('content'))
  const csv = await readFile(await file.path(), 'utf8')
  assert.doesNotMatch(csv, /binding|t_0[1-4]|depot|_mosaic/)
  const lines = csv.trimEnd().split('\r\n')
  assert.equal(lines.shift(), '"Order","Item","Pickup in minutes","Instructions"')
  assert.deepEqual(lines.map(line => line.split('","')[1]),
    await page.locator('ol li').evaluateAll(rows => rows.map(row => row.firstChild.textContent)))
  return lines
}

async function recovered(page) {
  await page.waitForResponse(response => response.request().resourceType() === 'document' &&
    new URL(response.url()).searchParams.get('__mosaic_base') === '1')
  await page.waitForFunction(() => document.querySelector('meta[name=mosaic-snapshot]')?.content === 'base' &&
    !new URL(location.href).searchParams.has('__mosaic_base'))
  await page.waitForLoadState('networkidle')
}

test('real React hydration preserves SSR order, host state and private hooks across profile changes', async t => {
  const ctx = await session(t, 'operator')
  const page = await ctx.newPage()
  const verify = checkPage(page)
  const requests = []
  page.on('request', req => {
    if (req.url().includes('/_mosaic/') && req.url().endsWith('.js')) requests.push(req.url().split('/').at(-2))
  })
  for (const [role, button] of [['operator'], ['warehouse', 'Dispatch team'], ['base', 'Standard']]) {
    const { first, ids, checklist } = fixtures[role]
    requests.length = 0
    const navigation = button
      ? await Promise.all([page.waitForEvent('response', r => r.request().resourceType() === 'document' && r.status() === 200),
        page.getByRole('button', { name: button }).click()]).then(([response]) => response)
      : await page.goto(origin)
    await page.waitForLoadState('networkidle')
    const ssr = await navigation.text()
    assert.match(ssr, new RegExp('<ol><li>' + first))
    assert.ok((await page.locator('ol li').first().innerText()).startsWith(first))
    assert.equal(await page.locator('button[aria-pressed=true]').getAttribute('value'), role)
    assert.equal(await page.locator('aside div').count(), ids.length)
    assert.deepEqual((await page.locator('ul li').allTextContents()).map(s => s.split(' ')[0]), checklist)
    assert.deepEqual([...requests].sort(), [...ids].sort())
    const rows = await downloadQueue(page)
    assert.ok(rows[0].includes(first))
    if (role === 'operator') {
      assert.match(rows[0], /Start in 5 minutes/)
      assert.deepEqual(await page.locator('aside strong').allTextContents(), ['replace', 'append', 'wrap', 'append'])
      assert.equal(await page.locator('section p').innerText(), 'Reserve 25 minutes for insulated packaging. Start in 5 minutes.')
      await page.getByRole('button', { name: 'Pack Fresh pasta' }).click()
      assert.equal(await page.locator('ol li').count(), 3)
      await page.getByRole('checkbox').check()
      assert.equal(await page.locator('label').innerText(), 'Gel packs confirmed')
    }
    await page.getByRole('button', { name: 'Pack ' + first }).click()
    assert.equal(await page.locator('ol li').count(), 2)
    assert.equal((await downloadQueue(page)).length, 2)
    if (role === 'operator') {
      assert.equal(await page.getByRole('checkbox').count(), 0)
      assert.match(await page.locator('section p').innerText(), /next carrier arrives in 17 minutes/)
    }
    verify()
  }
})

test('a stale document cannot export a newly selected account’s queue', async t => {
  const ctx = await session(t, 'operator')
  const page = await ctx.newPage()
  await page.goto(origin, { waitUntil: 'networkidle' })
  await session(t, 'warehouse', ctx)
  const [result] = await Promise.all([
    page.waitForResponse(response => response.url().includes('/_serverFn/')),
    page.getByRole('button', { name: 'Export CSV' }).click(),
  ])
  assert.equal(result.status(), 409)
  privateHeaders(result)
  await page.getByRole('alert').waitFor()
  await page.getByRole('link', { name: 'Reload to check your session.' }).click()
  await page.waitForLoadState('networkidle')
  assert.match((await downloadQueue(page))[0], /Coffee beans/)
})

test('a session switch during a slow tile cannot activate stale code', async t => {
  const ctx = await session(t, 'operator')
  const page = await ctx.newPage()
  const verify = checkPage(page)
  const arrived = Promise.withResolvers()
  const resume = Promise.withResolvers()
  await page.route('**/_mosaic/**/t_02/*.js', async route => {
    const response = await route.fetch()
    arrived.resolve(response.status())
    await resume.promise
    await route.fulfill({ response })
  })
  await page.goto(origin, { waitUntil: 'commit' })
  assert.equal(await arrived.promise, 200)
  await session(t, 'warehouse', ctx)
  const recovery = recovered(page)
  resume.resolve()
  await recovery
  assert.equal(page.url(), origin + '/')
  assert.equal(await page.locator('input').count(), 0)
  assert.match((await downloadQueue(page))[0], /Olive oil/)
  await page.getByRole('button', { name: 'Pack Olive oil' }).click()
  assert.equal(await page.locator('ol li').count(), 2)
  await page.reload({ waitUntil: 'networkidle' })
  assert.match(await page.locator('ol li').first().innerText(), /^Coffee beans/)
  verify()
})

test('a missing tile, invalid manifest and incompatible release each make one base-only bootstrap', async t => {
  for (const fault of ['chunk', 'release', 'invalid']) {
    const ctx = await session(t, 'operator')
    const page = await ctx.newPage()
    const verify = checkPage(page)
    const documents = []
    const reports = []
    const downloads = []
    page.on('console', msg => {
      if (msg.text().startsWith('Mosaic ')) reports.push(JSON.parse(msg.text().slice(7)))
    })
    page.on('request', req => {
      if (req.resourceType() === 'document') documents.push(req.url())
      if (req.url().includes('/_mosaic/') && req.url().endsWith('.js')) downloads.push(req.url())
    })
    if (fault === 'chunk') {
      await page.route('**/_mosaic/**/t_02/*.js', route => route.fulfill({ status: 404, body: '' }))
    } else {
      await page.route('**/_mosaic/**/manifest.json', async route => {
        const response = await route.fetch()
        const manifest = await response.json()
        if (fault === 'release') manifest.release = 'old'
        else manifest.tiles.at(-1).id = 'invalid/id'
        await route.fulfill({ response, json: manifest })
      })
    }
    const recovery = recovered(page)
    await page.goto(origin, { waitUntil: 'commit' })
    await recovery
    assert.equal(page.url(), origin + '/')
    assert.deepEqual(documents, [origin + '/', origin + '/?__mosaic_base=1'])
    assert.equal(reports.length, 1)
    assert.equal(reports[0].tags['mosaic.phase'], 'load')
    assert.equal(reports[0].tags['mosaic.outcome'], 'fallback')
    assert.doesNotMatch(JSON.stringify(reports), /depot|cold|binding|\/_mosaic|invalid\/id/)
    if (fault === 'chunk') {
      assert.equal(reports[0].tags['mosaic.tile'], 't_02')
      assert.equal(reports[0].tags['mosaic.operation'], 'wrap')
    } else assert.deepEqual(downloads, [])
    assert.equal(await page.getByRole('checkbox').count(), 0)
    await page.getByRole('button', { name: 'Pack Olive oil' }).click()
    assert.equal(await page.locator('ol li').count(), 2)
    verify()
  }
})

test('a failed interactive addition is removed without losing the queue or the team checklist', async t => {
  const ctx = await session(t, 'operator')
  const page = await ctx.newPage()
  const events = []
  page.on('console', message => {
    if (message.text().startsWith('Mosaic ')) events.push(JSON.parse(message.text().slice(7)))
  })
  // Inject a client render fault only after successful hydration and a click.
  await page.route('**/_mosaic/**/t_04/*.js', route => route.fulfill({
    contentType: 'text/javascript',
    body: `export default function (React) {
      return { default: function Note() {
        const [checked, setChecked] = React.useState(false)
        if (checked) throw Error('synthetic rendering fault')
        return React.createElement('li', null, React.createElement('label', null,
          React.createElement('input', { type: 'checkbox', required: true, checked, onChange: () => setChecked(true) }),
          'Add gel packs before packing'))
      } }
    }`,
  }))
  await page.goto(origin, { waitUntil: 'networkidle' })
  assert.deepEqual(events, [])
  await page.getByRole('checkbox').click()
  await page.getByRole('checkbox').waitFor({ state: 'detached' })
  assert.equal(await page.locator('ul li').count(), 2)
  assert.equal(await page.locator('ol li').count(), 3)
  assert.match(await page.locator('ul').innerText(), /Print the carrier/)
  assert.deepEqual(events.map(event => event.tags), [{
    'mosaic.tile': 't_04', 'mosaic.revision': 'r1', 'mosaic.operation': 'append',
    'mosaic.phase': 'render', 'mosaic.outcome': 'fallback',
    component: 'mosaic.t_04.r1.', service: 'mosaic.render.fallback',
  }])
  assert.doesNotMatch(JSON.stringify(events), /synthetic rendering fault|cold|binding/)
  await page.getByRole('button', { name: 'Pack Fresh pasta' }).click()
  assert.equal(await page.locator('ol li').count(), 2)
})
