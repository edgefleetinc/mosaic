import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import { mosaic } from '@edgecode/mosaic/vite'

const stems = ['queue', 'followUp']
const publicTiles = stems.flatMap(stem => ['org.o2', 'user.u7'].map(scope => ({
  file: `src/examples/${stem}.${scope}.tsx`,
  id: `${stem}_${scope.split('.')[0]}`,
  revision: 'r_1',
})))

// Display the exact six public source files, independently of minification.
const examples = [...stems.map(stem => `src/examples/${stem}.tsx`), ...publicTiles.map(t => t.file)]

export default defineConfig({
  plugins: [
    mosaic({ context: 'src/context.ts', publicTiles }),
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
