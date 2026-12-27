import { createClientOnlyFn, createStart } from '@tanstack/react-start'
import { mosaicFetch } from 'mosaic:client'

// Apply the document's selection to every browser-initiated server function.
export const startInstance = createStart(() => ({
  serverFns: { fetch: createClientOnlyFn(mosaicFetch) },
}))
