import { serve } from 'srvx/node'
import { staticMiddleware } from 'srvx/static'
import { fileURLToPath, pathToFileURL } from 'node:url'
import start from './dist/server/server.js'

export function listen(port) {
  // Only the public client directory can be served statically.
  return serve({
    hostname: '127.0.0.1',
    port,
    middleware: [staticMiddleware({ dir: fileURLToPath(new URL('./dist/client/', import.meta.url)) })],
    fetch: start.fetch,
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  listen(Number(process.env.PORT ?? 3100))
}
