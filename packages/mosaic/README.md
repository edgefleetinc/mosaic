# Mosaic for Vite and Metro

Mosaic is an experimental workspace package for Vite 8 or Metro 0.88, TypeScript 5.9 and React 19. Use Node.js 24 and run `npm ci` at the repository root. The package is unpublished. Try [Expo](../../examples/expo/README.md), [Electron](../../examples/electron/README.md) or the [TanStack Start private flow](../../examples/tanstack/README.md).

Pick one mode per build.

| Mode | Selection | What a browser can download |
| --- | --- | --- |
| `publicTiles` | Vite or Metro and a client-side context | All registered variants, helpers and selector aliases |
| `privateTiles` | Node server, with current host authorization | The base bundle plus the modules authorized for that session |

The public client still contains the paths and export names of affected base modules, such as `orders.tsx`, `rank` and `Status`. Keep those names public. The selector index, private implementations and private helper code stay in the server build until the server authorizes delivery of specific modules.

## Public variants

Register only the reviewed TypeScript files you want to make selectable. This Vite configuration targets the browser or an Electron renderer. For Metro pass the same options to [`withMosaic(config, options)`](../../examples/expo/README.md#add-it-to-an-expo-project). Keep Vite out of the native bundle.

```ts
// vite.config.ts
import { defineConfig } from 'vite'
import { mosaic } from '@edgecode/mosaic/vite'
import catalog from './catalog.json'

export default defineConfig({
  plugins: [mosaic({ context: 'src/context.ts', publicTiles: catalog.tiles })],
})
```

Use a [catalog](../../examples/rollouts/catalog.json) with `file` paths relative to the bundler's project root. Set the same release ID on the server and client. Name the tile `restore.user.s1.ts` beside `restore.ts` and export just [the replacement](../../examples/rollouts/restore.user.s1.ts). Keep importing from `./restore`. The unit of assignment is one tile. For independent changes, separate the affected functions into distinct base modules and siblings.

```ts
// src/context.ts
import { createBundledContext } from '@edgecode/mosaic/bundled'
import catalog from '../catalog.json'

export const context = createBundledContext({
  release: catalog.release, available: catalog.tiles, timeout: 5000,
})
```

```ts
// At login or on an assignment refresh, before using the selected code
import { context } from './context'
import { inspectOverride } from '@edgecode/mosaic'
import { restoreTabs } from './restore'

await context.refresh(async signal => {
  const response = await fetch('/selection', { method: 'POST', credentials: 'same-origin', signal })
  if (!response.ok) throw new Error('Selection unavailable')
  return response.json()
})
const active = inspectOverride(restoreTabs)
// null for base, or { id: 't_17', revision: 'r_1', scope: 'user' }
```

The server verifies the session, checks current grants and returns JSON `null` for ordinary base or a selection with a future `expiresAt` in Unix milliseconds. An opted-in performance control can have a selection with `tiles: []` and no alias. Its status remains `base`. A matching alias and exact ID and revision are required. See the [JWT walkthrough](../../examples/rollouts/README.md#verify-the-identity-on-your-server) and [executable resolver](../../examples/rollouts/selection.mjs).

- `refresh` synchronously clears the previous selection and aborts earlier loads. The default timeout is 10 seconds. The context ignores late results. A malformed, stale, unavailable or incompatible response falls back to base. Pass `available` for all-or-nothing catalog validation.
- Call `context.clear()` on logout. Refresh at login, account and membership changes, app resume and explicit rollback. Neither revocation nor expiry can undo completed work. Keep a context per client session. Never share mutable selection state across SSR requests.
- Use `useSyncExternalStore(context.subscribe, context.getSnapshot)` to observe `loading`, `base`, `ready`, `expired` and `fallback`. Gate startup on selection if base code must not run during loading. Expiry returns subsequent calls to base.
- `inspectOverride(fn)` reads the current selection for a compiled public export. Base or unregistered functions return `null`. For two simultaneous sessions in one JS runtime, `bindContext(fn, secondContext)` returns a separately bound function. The [example](../../examples/rollouts/useRollout.ts) uses it for the control session.
- A plain `MosaicContext` with `current: () => ({ user: 's1' })` selects all matching public exports by alias. Only use that form when the whole alias is the desired scope. The bundled context uses explicit grants. A user override wins over an organization override, then base.

## Plan and inspect rollouts

Use `createRollout({ rule, allowed }, available)` from `@edgecode/mosaic/rollout` with a trusted catalog of eligible IDs and revisions and the operator's exact list of tile IDs. An unknown or duplicate ID rejects the plan. A disabled rule or an empty list selects nobody.

| Rule | Subjects receiving the selected tiles |
| --- | --- |
| `{ kind: 'user', subject: 'user_290' }` | Exact verified subject |
| `{ kind: 'canary', key: 'restore-canary', percent: 10 }` | Buckets below 10, stable as the threshold expands |
| `{ kind: 'experiment', key: 'restore-ab' }` | B arm of a stable 50/50 split. A keeps base. |
| `null` | Nobody |

`await rollout.resolve(verifiedSubject)` returns the allowed IDs and revisions or `null`. Enforce current permissions independently before granting code. To compare against a previous plan, call `await rollout.preview(subjects, previousRollout)`. It deduplicates by subject, reports affected, added, changed and removed counts, and returns a mask in first-seen order. Keep the mask on an authorized surface. See [the JSON format and local CLI](../../examples/rollouts/README.md#preview-a-plan). The [Electron bridge](../../examples/electron/README.md) restricts session reads to the trusted main frame.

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

## Failure handling and Signal

To compare prebundled synchronous functions, enable [dashboard measurement](../../dashboard/README.md#signal) and add `onExecution: signalPerformance(Sentry, { sampleRate: 0.1 })` to `createBundledContext`. Import `signalPerformance` from `@edgecode/mosaic/signal`. Pass an explicit fraction from 0 to 1. The hook samples both successful calls and exceptions at that rate. Selection, inspection and creating a React element emit no call. Unmeasured selections keep their usual behavior. A custom `onExecution` observer receives only `routes`, `arm`, `durationMs` and `failed`.

Pass `onFailure: signalReporter(Sentry)` to `withMosaic` and `hydrateMosaic`, or to your public context. Import `signalReporter` from `@edgecode/mosaic/signal` and supply the host's configured Sentry-compatible SDK. The [example recorder](../../examples/tanstack/src/diagnostics.ts) works offline. See the [Signal contract](../../docs/signal.md) for supported fields and remaining work.

- A stale session, incompatible manifest, load failure or timeout (default 10 seconds, configurable in milliseconds with `hydrateMosaic`'s `timeout`) starts one fresh document with `?__mosaic_base=1`. The server removes this flag before routing, and the browser clears it before mounting. A manual refresh retries normal selection. Repeated bootstrap failure stops there.
- A failing module initializer skips that layer. Private client component boundaries fall back to the next component or omit a failed addition. Handle SSR render failures at the host request and stream boundaries.
- Function exceptions propagate without retry. Mosaic reports the innermost failing tile, omitting blame for an exception that came from the delegated base. The adapter sends generic events with bounded tags. Scrub and deduplicate additional SDK captures in the host.

## Limits

Treat every tile as reviewed application code. Use pure synchronous functions and React function components. Avoid overloads, classes, default replacements, re-export barrels, side effects, self-imports and mutable module state. Internal calls in the defining file retain local bindings. Private tiles support static relative TypeScript helpers, React, its JSX runtime and `mosaic:original`. Use separate helper files for public code. Unsupported dependencies, dynamic imports and direct tile imports fail the build.

The server includes all configured private factories. Changing grants requires no rebuild. New code requires another build. The same-origin delivery path trusts the host and TLS. Digest-addressed filenames identify the emitted bytes. Independent signature verification, persistent assignment storage, audit history, source map upload and production rollback tooling remain future work.

## License

[MIT](LICENSE). Commercial use is welcome. If your team improves Mosaic, please consider [contributing the change upstream](https://github.com/edgefleetinc/mosaic/blob/main/CONTRIBUTING.md). Contributions are voluntary.
