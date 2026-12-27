# Mosaic for Vite

This private workspace package is a public-variant prototype. Use the repository checkout with Vite 8, TypeScript 5.9 and React 19. It has no npm release.

## Register tiles

Place TypeScript files next to the base module using the same extension. Export synchronous functions directly. Capitalized functions are rendered as React components. Consumers keep their normal imports. Only the names supplied by a tile change. If an export has no user implementation, the dispatcher checks the organization and finally the base.

```ts
import { defineConfig } from 'vite'
import { mosaic } from '@edgecode/mosaic/vite'

export default defineConfig({
  plugins: [mosaic({
    context: 'src/context.ts',
    publicTiles: [
      { file: 'src/examples/queue.org.o2.tsx', id: 't_1', revision: 'r_1' },
      { file: 'src/examples/queue.user.u7.tsx', id: 't_2', revision: 'r_1' },
    ],
  })],
})
```

Paths are relative to Vite's root. Provide a TypeScript project there. Each entry needs an opaque, unique tile ID and a revision. Update the revision when the implementation changes. The context module supplies a synchronous getter.

```ts
import type { MosaicContext } from '@edgecode/mosaic'

export const context: MosaicContext = {
  current: () => ({ org: 'o2', user: 'u7' }),
}
```

The host owns the current selection and triggers a render when switching profiles. Keep the context independent of the overridden modules. The [demo](../../site/src/context.ts) uses browser-only state. Never use shared mutable selection for SSR.

## Optional Signal reporting

Assign `onFailure: signalReporter(Sentry)` on the context using `signalReporter` from `@edgecode/mosaic/signal` and your configured Sentry SDK namespace. The adapter emits a generic event with tile ID, revision, operation, phase and outcome for synchronous function errors. It omits arguments and the raw exception. Mosaic rethrows the original error. Configure SDK scrubbing and deduplication in the host because its integrations can add context or capture an uncaught error separately. The demo sends no telemetry.

## Limits

Use only synthetic or intentionally public variants. Anyone can inspect every registered tile, including its alias. Access control and private delivery are outside this prototype. Keep private code out of the public site and dev server entirely. The import guard rejects direct imports and Vite module globs for the sibling naming convention. It cannot protect arbitrary files, copied assets or a public directory.

Use named exports, pure synchronous functions and React function components. Avoid overloads, classes, barrels, default exports and self-imports at an override boundary. Calls internal to the base file keep local bindings. TypeScript checks assignability at build time. Private artifacts, authenticated SSR, wrapping, slots, render error handling, source map upload and release management are future work.
