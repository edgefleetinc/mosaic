import { mosaic } from '@edgecode/mosaic/vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [
    mosaic({
      release: 'fulfillment@1',
      // Keep private inputs outside src/routes and the public directory.
      privateTiles: [
        { file: 'src/shipping/orders.user.cold.tsx', id: 't_02', revision: 'r1' },
        { file: 'src/shipping/notes.user.cold.append.tsx', id: 't_04', revision: 'r1', slot: 'chilled' },
        { file: 'src/shipping/orders.org.depot.tsx', id: 't_01', revision: 'r1' },
        { file: 'src/shipping/notes.org.depot.append.tsx', id: 't_03', revision: 'r1', slot: 'packing' },
      ],
    }),
    tanstackStart(),
    react(),
  ],
})
