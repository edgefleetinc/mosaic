import { defineConfig } from 'vite'
import { mosaic } from '@edgecode/mosaic/vite'

export default defineConfig({
  base: './',
  plugins: [mosaic({
    context: 'src/context.ts',
    publicTiles: [
      { file: 'src/contacts.org.o2.tsx', id: 't_1', revision: 'r_1' },
      { file: 'src/contacts.user.u7.tsx', id: 't_2', revision: 'r_1' },
    ],
  })],
})
