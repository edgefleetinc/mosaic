import { startTransition } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { StartClient } from '@tanstack/react-start/client'
import { hydrateMosaic } from 'mosaic:client'
import { onFailure } from './diagnostics'

void hydrateMosaic(() => {
  startTransition(() => {
    hydrateRoot(document, <StartClient />)
  })
}, { onFailure })
