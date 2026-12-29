import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig, type PreviewServer, type ViteDevServer } from 'vite'
import { mosaic } from '@edgecode/mosaic/vite'
import catalog from '../examples/rollouts/catalog.json' with { type: 'json' }

const folder = '../examples/rollouts/'
const publicTiles = catalog.tiles.map(t => ({ ...t, file: folder + t.file }))
// Show only the reviewed public examples, independently of minification.
const examples = ['restore.ts', 'restore.user.s1.ts', 'extensions.user.s1.ts', 'selection.mjs', 'policies.mjs', 'catalog.json']
  .map(file => folder + file)

// Vite serves the public example locally. The deployed Worker handles sign-in.
function dashboardLink(server: ViteDevServer | PreviewServer) {
  server.middlewares.use((req, res, next) => {
    const path = req.url?.split('?')[0]
    if (path === '/dashboard' || path === '/dashboard/' || path === '/dashboard/index.html') {
      res.writeHead(302, { Location: 'https://mosaic.edgecode.dev/dashboard/' }).end()
    } else next()
  })
}

export default defineConfig({
  // The homepage CSP allows same-origin files, including small fonts and SVGs.
  build: {
    assetsInlineLimit: 0,
    rolldownOptions: {
      input: ['index.html', 'dashboard/index.html', 'sign-in/index.html'].map(name => fileURLToPath(new URL(name, import.meta.url))),
      output: {
        entryFileNames: chunk => chunk.facadeModuleId?.endsWith('/dashboard/index.html')
          ? 'dashboard/assets/[name]-[hash].js' : 'assets/[name]-[hash].js',
      },
    },
  },
  plugins: [
    { name: 'mosaic-dashboard-link', configureServer: dashboardLink, configurePreviewServer: dashboardLink },
    mosaic({ context: folder + 'context.ts', publicTiles }),
    {
      name: 'mosaic-social-card',
      buildStart() {
        this.emitFile({
          type: 'asset', fileName: 'social.png',
          source: readFileSync(new URL('../assets/social.png', import.meta.url)),
        })
      },
      apply: 'build',
    },
    {
      name: 'mosaic-demo-source',
      resolveId(id) { if (id === 'virtual:examples') return '\0' + id },
      handleHotUpdate(ctx) {
        if (examples.some(file => ctx.file === new URL(file, import.meta.url).pathname)) {
          const module = ctx.server.moduleGraph.getModuleById('\0virtual:examples')
          if (module) ctx.server.moduleGraph.invalidateModule(module)
        }
      },
      load(id) {
        if (id !== '\0virtual:examples') return
        const source = Object.fromEntries(examples.map(file => [
          file.split('/').pop(), readFileSync(new URL(file, import.meta.url), 'utf8'),
        ]))
        return `export default ${JSON.stringify(source)}`
      },
    },
  ],
})
