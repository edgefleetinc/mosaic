import { HeadContent, Outlet, Scripts, createRootRoute } from '@tanstack/react-router'
import { MosaicHead } from 'mosaic:runtime'
import '../style.css'

export const Route = createRootRoute({
  head: () => ({
    links: [{ rel: 'icon', href: 'data:,' }],
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'Dispatch desk · Mosaic + TanStack Start' },
    ],
  }),
  component: () => (
    <html lang="en">
      <head><HeadContent /><MosaicHead /></head>
      <body><Outlet /><Scripts /></body>
    </html>
  ),
})
