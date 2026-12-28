import { serve } from 'srvx/node'
import { staticMiddleware } from 'srvx/static'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createDemo } from '../rollouts/demo.mjs'

// Development only. Both issuing tokens and editing grants are unrestricted
// for these synthetic accounts. Never expose this fixture on a public server.
export async function listen(port, serveWeb = false) {
  // Keep controls on two open simulators or tabs independent. A playground
  // has its own signing key and plan. IDs only select a disposable fixture.
  const demos = new Map()
  const middleware = serveWeb
    ? [staticMiddleware({ dir: fileURLToPath(new URL('./dist/', import.meta.url)) })] : []
  const server = serve({
    hostname: '127.0.0.1', port, middleware, maxRequestBodySize: 1024,
    // The test runner owns the output stream and closes ephemeral servers.
    ...(port === 0 && { silent: true, gracefulShutdown: false }),
    async fetch(request) {
      const { pathname, hostname } = new URL(request.url)
      const headers = { 'Cache-Control': 'private, no-store', Vary: 'Origin, Authorization' }
      if (pathname === '/favicon.ico') return new Response(null, { status: 204 })
      const origin = request.headers.get('origin')
      if (!['127.0.0.1', '10.0.2.2'].includes(hostname)) return new Response(null, { status: 403 })
      if (origin) {
        const permitted = serveWeb ? [new URL(server.url).origin]
          : ['http://localhost:8081', 'http://127.0.0.1:8081']
        if (!permitted.includes(origin)) return new Response(null, { status: 403 })
        headers['Access-Control-Allow-Origin'] = origin
        headers['Access-Control-Allow-Methods'] = 'POST'
        headers['Access-Control-Allow-Headers'] = 'Authorization, X-Mosaic-Demo'
      }
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
      if (request.method !== 'POST') return new Response(null, { status: 405, headers })

      const id = request.headers.get('x-mosaic-demo')
      if (!id) return new Response(null, { status: 404, headers })
      if (id === 'new' && pathname === '/demo/policy') {
        const demo = await createDemo()
        try { demo.setPolicy(await request.json()) }
        catch { return new Response(null, { status: 400, headers }) }
        const key = crypto.randomUUID()
        if (demos.size >= 32) demos.delete(demos.keys().next().value)
        demos.set(key, demo)
        return Response.json({ id: key }, { headers })
      }
      const demo = demos.get(id)
      if (!demo) return new Response(null, { status: 410, headers })
      if (pathname === '/selection') {
        const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
        try {
          return Response.json(await demo.resolve(token), { headers })
        } catch {
          return new Response(null, { status: 401, headers })
        }
      }

      const profile = pathname.match(/^\/demo\/login\/(maya|leo)$/)?.[1]
      if (profile) return Response.json({ token: await demo.login(profile) }, { headers })
      if (pathname === '/demo/policy' || pathname === '/demo/preview') {
        try {
          const input = await request.json()
          if (pathname === '/demo/preview') return Response.json(await demo.preview(input), { headers })
          demo.setPolicy(input)
          return Response.json({ id }, { headers })
        } catch { return new Response(null, { status: 400, headers }) }
      }
      return new Response(null, { status: 404, headers })
    },
  })
  await server.ready()
  return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await listen(4318, true)
}
