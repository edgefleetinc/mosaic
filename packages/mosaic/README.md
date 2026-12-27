# Mosaic for Vite

Mosaic is an experimental workspace package for Vite 8, TypeScript 5.9 and React 19. Use Node.js 24 and run `npm ci` at the repository root. The package is unpublished. The [TanStack Start walkthrough](../../examples/tanstack/README.md) is the quickest way to try the complete private flow.

Pick one mode per build.

| Mode | Selection | What a browser can download |
| --- | --- | --- |
| `publicTiles` | Host's synchronous context | All registered variants, helpers and selector aliases |
| `privateTiles` | Node server, with current host authorization | The base bundle plus the modules authorized for that session |

The public client still contains the paths and export names of affected base modules, such as `orders.tsx`, `rank` and `Status`. Keep those names public. The selector index, private implementations and private helper code stay in the server build until the server authorizes delivery of specific modules.

## Private delivery

**1. Register the source files.** Place typed siblings next to the base file, outside public assets and file-based route discovery. Register the plugin before TanStack Start and React. Use the same release ID for both builds. Give each entry a unique, opaque ID and a revision. Update its revision when the code or a bundled helper changes.

```ts
import { mosaic } from '@edgecode/mosaic/vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [
    mosaic({
      release: 'example@42',
      privateTiles: [
        { file: 'src/shipping/orders.org.o2.tsx', id: 't_1', revision: 'r1' },
        { file: 'src/shipping/orders.user.u7.tsx', id: 't_2', revision: 'r2' },
        { file: 'src/shipping/notes.user.u7.append.tsx', id: 't_3', revision: 'r1', slot: 'chilled' },
      ],
    }),
    tanstackStart(),
    react(),
  ],
})
```

Paths are relative to Vite's root. Include `"@edgecode/mosaic/virtual"` in `compilerOptions.types` alongside your existing types. Keep selector aliases synthetic in source control. Never put actual identifiers, names or emails in filenames.

**2. Author only the exports that change.** Import from the original path everywhere in the host. Use named synchronous functions, and capitalize React components. A user export wins over the organization's implementation, then the base. Use `original<T>()` inside a private tile to access the next lower layer. A type-only import of the base is safe.

```ts
// src/shipping/orders.user.u7.tsx
import { original } from 'mosaic:original'
import type { Order } from './orders'

const next = original<typeof import('./orders')>()

export function rank(order: Order) {
  return next.rank(order) - (order.chilled ? 25 : 0)
}
```

The example assumes the lower `rank` returns minutes until pickup. Enforce prerequisites like that when assigning tiles. TypeScript can check signatures, but cannot check units. A tile importing `mosaic:original` is classified as a wrapper for reporting.

**3. Add UI at an explicit slot.** An append file exports a single synchronous default component with no required props. No base file is needed for that stem. Each slot renders its ordinary children, then organization additions, then user additions. Ties use ascending tile IDs.

```tsx
// src/shipping/notes.user.u7.append.tsx
export default function ColdNote() {
  return <li><label><input type="checkbox" required /> Add gel packs</label></li>
}
```

```tsx
// In the host's packing form
import { MosaicSlot } from 'mosaic:runtime'

<ul>
  <li>Verify the delivery address.</li>
  {order.chilled && <MosaicSlot name="chilled" />}
</ul>
```

**4. Bind each request to a server-authorized selection.** The following integration sketch assumes your application provides `getSession` and `getActiveGrant`. See the [runnable server](../../examples/tanstack/src/server.ts) for the local fixture.

```ts
// src/server.ts
import start from '@tanstack/react-start/server-entry'
import { withMosaic } from 'mosaic:server'
import { getSession, getActiveGrant } from './auth.server'

export default withMosaic(start, {
  async resolve(request) {
    const session = await getSession(request)
    if (!session) return null
    const grant = await getActiveGrant(session)
    if (!grant) return null
    return {
      user: grant.userAlias,
      org: grant.organizationAlias,
      binding: session.mosaicBinding,
      version: grant.version,
      allowed: grant.tileIds,
    }
  },
})
```

- Resolve the authenticated session, active membership and explicit project/environment grant on **every** private request. A matching filename alone cannot grant access. Never derive grants from query parameters or unverified headers.
- Use a random, opaque `binding` stored server-side for this session and active membership. Keep it stable across requests, rotate on login or account changes and revoke on logout. Change the nonempty string `version` whenever the assignment changes.
- A null result or resolver failure renders the ordinary app and denies private files. Base-only document recovery skips Mosaic's assignment lookup. Keep data access, server actions, sensitive validation and login enforcement in the host. Any client can request base mode.
- Start a fresh document when the session or organization changes. In an SPA, call `discardMosaic()` from `mosaic:client` before the transition and navigate with a full reload. Notify other open tabs through your host's session lifecycle. Revoking access prevents future downloads. It cannot recall code that already arrived.

**5. Hydrate the selected modules.** Render `<MosaicHead />` from `mosaic:runtime` once inside the document head, alongside `<HeadContent />`. In the client entry, defer React hydration until Mosaic has loaded and confirmed the selection.

```tsx
// src/client.tsx
import { startTransition } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { StartClient } from '@tanstack/react-start/client'
import { hydrateMosaic } from 'mosaic:client'

void hydrateMosaic(() => {
  startTransition(() => {
    hydrateRoot(document, <StartClient />)
  })
})
```

Use `getMosaicTiles()` from `mosaic:runtime` inside a request or hydrated component to inspect the selected modules in composition order. It returns read-only IDs, revisions, targets, operations, export names and slots. It excludes selectors, bindings and source. Selection does not imply that an export ran successfully.

**6. Keep TanStack server functions consistent.** Use the [Start configuration](../../examples/tanstack/src/start.ts) to send the document's selection with each browser-initiated server function. For custom loaders that call your own same-origin endpoints, use `mosaicFetch` directly in the browser.

```ts
// src/start.ts
import { createClientOnlyFn, createStart } from '@tanstack/react-start'
import { mosaicFetch } from 'mosaic:client'

export const startInstance = createStart(() => ({
  serverFns: { fetch: createClientOnlyFn(mosaicFetch) },
}))
```

`mosaicFetch` sets `X-Mosaic-Snapshot` and rejects cross-origin requests and redirects. The server recomputes authorization normally. A request marked `base` uses the base implementations even if the session has private tiles. A stale private snapshot receives **409** before the host action runs. Ask the user to reload and review their action. Never replay a write automatically. Plain fetches without this header use the latest server selection. Account identity and permission checks remain the host's responsibility, especially for two accounts sharing the base view.

**7. Deploy both builds together.** Run a Vite production build. Private mode rejects the dev server. Serve the client output statically **before** the wrapped handler. Every response through `withMosaic` gets `Cache-Control: private, no-store`, including anonymous and base-only responses. Put cacheable assets outside this handler as in the [example adapter](../../examples/tanstack/serve.mjs).

Keep server output and source maps private. Reserve `/_mosaic/` for the Node handler and `__mosaic_base` for recovery. Use same-origin HTTPS with secure session cookies, allow same-origin scripts and fetches in CSP, and bypass static caching, prerendering and service workers for personalized responses. Never expose a private source tree under the public application's dev or static server.

## Public variants

For explicitly public implementations, register a context module exporting a synchronous getter.

```ts
mosaic({
  context: 'src/context.ts',
  publicTiles: [
    { file: 'src/examples/queue.org.o2.tsx', id: 't_1', revision: 'r1' },
    { file: 'src/examples/queue.user.u7.tsx', id: 't_2', revision: 'r1' },
  ],
})
```

```ts
// src/context.ts
import type { MosaicContext } from '@edgecode/mosaic'

export const context: MosaicContext = {
  current: () => ({ org: 'o2', user: 'u7' }),
}
```

The host owns the selection and triggers a render on changes. Keep the context independent of overridden modules. The [homepage](../../site/src/context.ts) uses browser-only state. Never use shared mutable selection for SSR. Public mode supports replacement and inheritance.

## Failure handling and Signal

Pass `onFailure: signalReporter(Sentry)` to `withMosaic` and `hydrateMosaic`, or to your public context. Import `signalReporter` from `@edgecode/mosaic/signal` and supply the host's configured Sentry-compatible SDK. The [example recorder](../../examples/tanstack/src/diagnostics.ts) works offline. See the [Signal contract](../../docs/signal.md) for supported fields and remaining work.

- A stale session, incompatible manifest, load failure or timeout (default 10 seconds, configurable in milliseconds with `hydrateMosaic`'s `timeout`) starts one fresh document with `?__mosaic_base=1`. The server removes this flag before routing, and the browser clears it before mounting. A manual refresh retries normal selection. Repeated bootstrap failure stops there.
- A failing module initializer skips that layer. Private client component boundaries fall back to the next component or omit a failed addition. Handle SSR render failures at the host request and stream boundaries.
- Function exceptions propagate without retry. Mosaic reports the innermost failing tile, omitting blame for an exception that came from the delegated base. The adapter sends generic events with bounded tags. Scrub and deduplicate additional SDK captures in the host.

## Limits

Treat every tile as reviewed application code. Use pure synchronous functions and React function components. Avoid overloads, classes, default replacements, re-export barrels, side effects, self-imports and mutable module state. Internal calls in the defining file retain local bindings. Private tiles support static relative TypeScript helpers, React, its JSX runtime and `mosaic:original`. Use separate helper files for public code. Unsupported dependencies, dynamic imports and direct tile imports fail the build.

The server includes all configured factories. Changing grants requires no rebuild. New code requires another build. The same-origin delivery path trusts the host and TLS. Digest-addressed filenames identify the emitted bytes. Independent signature verification, server-side assignment storage, audit history, source map upload and rollback tooling remain future work.
