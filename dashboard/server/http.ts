import { createHash, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import type { IncomingMessage } from 'node:http'
import { readFile } from 'node:fs/promises'
import { once } from 'node:events'
import { verifyAccessToken } from '../../examples/rollouts/selection.mjs'
import type { JWTVerifyGetKey } from 'jose'
import type { Query, SignalSource, Store, Workspace } from '../model.ts'
import { check, Problem, text } from '../model.ts'
import { createManager } from '../engine.ts'

export type Operator = { name: string, role: 'operator' | 'viewer', token: string }
export type Identity = { issuer: string, audience: string, key: JWTVerifyGetKey }

function digest(value: string) {
  return createHash('sha256').update(value).digest()
}

async function json(request: IncomingMessage) {
  check(request.headers['content-type']?.split(';')[0] === 'application/json', 'JSON required.')
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of request) {
    length += chunk.length
    if (length > 16_384) throw new Problem('Request too large.', 413)
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Query }
  catch { throw new Problem('Invalid JSON.') }
}

export async function serveDashboard(options: {
  workspace: Workspace, store: Store, port: number, operators?: Operator[], identity?: Identity, origin?: string,
  readAudience?: () => Promise<string[]>,
  signal?: SignalSource,
}) {
  const { workspace, store, port, operators, identity, origin, signal } = options
  check(Number.isInteger(port) && port >= 0 && port <= 65535, 'Invalid dashboard port.')
  if (origin) check(new URL(origin).origin === origin && origin.startsWith('https://'), 'An HTTPS origin is required.')
  if (workspace.sample) check(!identity && !origin, 'The sandbox requires a local origin and cannot issue selections.')
  else check(identity && operators?.some(o => o.role === 'operator'), 'Configure JWT verification and an operator.')
  const people = operators ?? [{ name: 'Local operator', role: 'operator' as const, token: '' }]
  check(new Set(people.map(o => o.token)).size === people.length && new Set(people.map(o => o.name)).size === people.length,
    'Give every operator a distinct name and token.')
  const managers = people.map(person => {
    check(person.role === 'viewer' || person.role === 'operator', 'Invalid operator role.')
    if (!workspace.sample) check(typeof person.token === 'string' && /^[a-zA-Z0-9_.~-]{32,256}$/.test(person.token),
      'Set a random, URL-safe operator token of at least 32 characters.')
    const manager = createManager(workspace, store, {
      actor: text(person.name, 'Operator name'), writable: person.role === 'operator', signal, readAudience: options.readAudience,
    })
    return { credential: digest(person.token), manager }
  })
  const security = [
    "default-src 'self'", "connect-src 'self'", "object-src 'none'", "form-action 'none'",
    "frame-ancestors 'none'", "base-uri 'none'",
  ].join('; ')
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store, no-transform')
    res.setHeader('Vary', 'Authorization, Origin')
    res.setHeader('Content-Security-Policy', security)
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    function send(body: unknown, status = 200) {
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))
    }
    try {
      const address = server.address()
      if (!address || typeof address === 'string') throw new Problem('Unavailable.', 503)
      const base = origin ?? 'http://127.0.0.1:' + address.port
      if (!origin && req.method === 'GET' && req.headers.host === 'localhost:' + address.port) {
        throw new Problem('Open ' + base + '/dashboard/ to use this local service.', 403)
      }
      if (req.headers.host !== new URL(base).host ||
          (req.headers.origin !== undefined && req.headers.origin !== base)) throw new Problem('Invalid origin.', 403)
      const path = req.url
      if (!path || path.includes('?')) throw new Problem('Not found.', 404)
      if (req.method === 'GET' && (path === '/' || path === '/dashboard')) {
        res.writeHead(302, { Location: '/dashboard/' }).end()
        return
      }
      if (req.method === 'GET' && (path === '/dashboard/' || path === '/dashboard/licenses.txt' ||
          /^\/dashboard\/assets\/[\w-]+\.(js|css|woff2|svg)$/.test(path))) {
        const file = path === '/dashboard/' ? 'index.html' : path.slice('/dashboard/'.length)
        const mime = { js: 'text/javascript', css: 'text/css', woff2: 'font/woff2', svg: 'image/svg+xml', html: 'text/html', txt: 'text/plain' }
        const body = await readFile(new URL('../dist/' + file, import.meta.url)).catch(() => null)
        if (!body) throw new Problem('Missing dashboard asset.', 404)
        res.writeHead(200, { 'Content-Type': mime[file.split('.').pop() as keyof typeof mime] }).end(body)
        return
      }
      if (req.method !== 'POST') throw new Problem('Not found.', 404)
      const token = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1] ?? ''
      if (path === '/selection' && identity) {
        if (req.headers['x-mosaic-release'] !== workspace.release) throw new Problem('Different release.', 409)
        const verified = await verifyAccessToken(token, identity).catch(() => null)
        if (!verified) throw new Problem('Invalid access token.', 401)
        const { tiles, measurements } = await managers[0].manager.selection(verified.userId,
          req.headers['x-mosaic-performance'] === '1')
        if (verified.expiresAt <= Date.now()) throw new Problem('Expired access token.', 401)
        send(tiles.length || measurements?.length ? {
          release: workspace.release, expiresAt: verified.expiresAt, tiles,
          ...(tiles.length && { user: workspace.alias }), ...(measurements?.length && { measurements }),
        } : null)
        return
      }
      if (path !== '/operator') throw new Problem('Not found.', 404)
      if (req.headers['x-mosaic-client'] !== 'dashboard') throw new Problem('Invalid dashboard request.', 403)
      const hash = digest(token)
      const person = managers.find(item => timingSafeEqual(hash, item.credential))
      if (!person) throw new Problem('Enter a valid operator or viewer token.', 401)
      send(await person.manager.request(await json(req)))
    } catch (error) {
      if (error instanceof Problem) send({ error: error.message }, error.status)
      else send({ error: 'Dashboard service unavailable.' }, 503)
    }
  })
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Could not start Mosaic.')
  return {
    url: origin ?? 'http://127.0.0.1:' + address.port,
    close: () => new Promise<void>((done, fail) => server.close(error => error ? fail(error) : done())),
  }
}
