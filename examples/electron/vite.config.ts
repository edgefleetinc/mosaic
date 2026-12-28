import { defineConfig } from 'vite'
import { mosaic } from '@edgecode/mosaic/vite'
import catalog from '../rollouts/catalog.json' with { type: 'json' }

// Apply the plugin only to the renderer.
export default defineConfig({
  base: './',
  plugins: [mosaic({
    context: '../rollouts/context.ts',
    publicTiles: catalog.tiles.map(t => ({ ...t, file: '../rollouts/' + t.file })),
  })],
})
