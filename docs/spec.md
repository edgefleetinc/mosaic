# Edgecode Mosaic specification

Draft · v0.2 · [Signal integration](signal.md) · [Working TanStack Start example](../examples/tanstack/README.md)

## Implementation status

The Vite prototype implements public replacement and private delivery with Node, React and TanStack Start. It compiles an explicit file list, uses the host's request-time grants and embeds browser modules in the private server build. The [plugin guide](../packages/mosaic/README.md) documents the current API. A persistent assignment registry, publishing, audited rollback, private map uploads and independent tile builds remain design targets.

## Product boundary

Mosaic is a standalone, MIT-licensed Edgecode project. The design keeps the compiler, artifact registry, assignment service and rollback workflow self-hostable. No EdgeFleet service is required. The host owns authentication, data access and the base application. Developers own the tiles they publish. A user can request a change, and an agent can prepare a patch, but only reviewed, trusted application code runs in the host process. A tile has the host's privileges. Type checking and signing do not sandbox it.

The first use case is a team shipping a small change for one customer on a shared deployment. Success means ordinary imports still work, a second customer sees the original behavior, and support can explain and reverse the first customer's change. When Signal is enabled, support can start from a single occurrence.

## Authoring model

The [dispatch desk](../examples/tanstack/src/shipping) keeps packing logic separate from file-based routes. File selectors such as `depot` and `cold` are synthetic aliases for this example. Use project-local aliases in production and map them on the server. Never put an email, account ID or customer name into a path.

```text
src/shipping/orders.tsx
src/shipping/orders.org.depot.tsx
src/shipping/orders.user.cold.tsx
src/shipping/notes.org.depot.append.tsx
src/shipping/notes.user.cold.append.tsx
```

```ts
// The queue uses the same imports in the browser and server function.
import { instructions, rank, type Order } from './orders'
```

```ts
// The user tile wraps the team's pickup-time ranking.
import { original } from 'mosaic:original'
import type { Order } from './orders'
import { coldPacking } from './packing'
const next = original<typeof import('./orders')>()

export function rank(order: Order) {
  return next.rank(order) - coldPacking(order.chilled).minutes
}
```

The user's tile omits `Status`, so it inherits the team's pickup label. A separate tile adds a required check only when the route renders the chilled slot. The host grants the wrapper together with the pickup-time implementation.

| Operation | Authoring rule | Resolution |
| --- | --- | --- |
| Replace | Same named function or React component in a sibling selector file | First matching export wins in user, organization, base order |
| Wrap | Import the next implementation from `mosaic:original` inside a tile | Bind to the next lower priority implementation for that export. Reject cycles and self-imports |
| Append | Default component in a selector file ending in `.append.tsx` registered against a declared slot | Render base children, organization additions, then user additions. Sort ties by stable tile ID |

The host declares a slot with `<MosaicSlot name="chilled" />` and registers the corresponding append file with `slot: "chilled"` in Vite. The slot stem needs no base file. Only append files use a default component. Additions require an insertion point. A new export in a replacement file is a build error. Reject duplicate replacements at equal priority. A wrapper may call the next implementation zero or more times and owns the consequences. Restrict the MVP to pure synchronous functions and React components without module-level effects. Exclude mutations, security decisions, default-export replacements, arbitrary statements and implicit interception of calls within the defining module.

## Compiler and runtime

1. Register `mosaic()` from `@edgecode/mosaic/vite` in Vite. List the eligible sibling files and slots. Keep them outside route generation, reject public globs and direct imports of siblings, and normalize aliases and relative imports through Vite's resolver. Keep tile modules out of public output. Fail on a bypass in a supported import form.
2. Use the host TypeScript project to distinguish runtime exports from types. Check each override against the original callable or component type with assignment checks under strict settings. Reject unsupported constructs at eligible boundaries with a file, export and remedy. Generate stable target IDs from project-relative module and export names. A rename requires an explicit migration.
3. Generate virtual modules for affected imports. Leave unrelated modules alone. Export stable dispatch functions and React boundaries. Preserve synchronous calls by loading the selected implementations before rendering. Render the chosen component as a React element so its hooks remain isolated. Changing a selection remounts that subtree.
4. Emit a public base bundle and private, immutable tile artifacts for browser and server. Share the host React instance. Keep the selector index server-only. The MVP compiles all candidate tiles in one build. Changing an assignment requires no build. Compiling new tiles independently against a published host contract is a later milestone.
5. Bind the application's authenticated principal to one project, environment and active organization on the server. Resolve a snapshot per request after checking membership. A client-supplied user ID never grants access. Pin the snapshot in request-local context across awaits and streaming. Never set a process-wide current user. Reject unsupported SSR runtimes without request isolation.
6. Pass the same snapshot to browser bootstrap before hydration. Serve personalized HTML, manifests and private chunks with private, no-store caching. Authorize every private chunk fetch, including transitive dependencies. Use an authenticated same-origin endpoint and immutable URLs bound to the selected snapshot. An opaque URL alone grants nothing. Exclude private responses from shared caches and service workers.
7. On account or organization change, cancel pending loads, discard the old document and start a fresh authenticated bootstrap. Ignore late results from an earlier session. If the browser cannot reproduce the server snapshot, discard personalized markup and restart once in base-only mode. Block repeated retries.

Bundled distribution to every user is acceptable only for explicitly public variants. A recipient can inspect code delivered to their device. Keep secrets and privileged business rules server-side.

## Snapshot and lifecycle

The Node adapter selects only tiles whose alias and explicit grant match. It binds the release, session binding, grant version, user and organization aliases, and ordered module descriptors to a SHA-256 snapshot. The host supplies a distinct unpredictable binding per active session and membership. Identical permissions in two sessions still produce distinct snapshots. An empty selection renders `base` and requires no private requests.

The browser reads the snapshot from `<MosaicHead />` and fetches `/_mosaic/<snapshot>/manifest.json`. A synthetic one-tile response follows. The target is the base module path relative to the Vite root. Append tiles also carry a slot name and an empty exports array.

```json
{
  "schema": 1,
  "release": "fulfillment@1",
  "snapshot": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  "tiles": [
    {
      "id": "t_01",
      "revision": "r1",
      "target": "src/shipping/orders.tsx",
      "operation": "replace",
      "exports": ["rank", "instructions", "Status"],
      "hash": "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789"
    }
  ]
}
```

Browser modules live at `/_mosaic/<snapshot>/<id>/<hash>.js` on the same origin. Each contains its own static helpers. Mosaic validates the manifest and release, imports the modules, and checks the session's snapshot again before activation. The current adapter relies on authenticated same-origin delivery and TLS. The digest identifies the bytes and is verified in the integration test. Independent runtime integrity checks belong to phase 4.

The TanStack adapter uses `mosaicFetch` for browser-initiated server functions. A private `X-Mosaic-Snapshot` is a precondition checked against a fresh selection. A mismatch returns 409 before the action runs. The `base` value only disables overrides. This preserves base-only recovery for the current document, and a refresh can resolve the latest assignment.

### Target operating workflow

The host currently owns grants and revocation. The following operations describe the proposed registry and CLI.

- **Build and preview.** Run contract checks and the host's tests with synthetic personas. Preview the resolved export chain and diff against base. A preview never changes a production assignment.
- **Publish.** Require project and environment publish permission. Validate the base release, private artifacts and [Signal readiness](signal.md) when enabled. Atomically update the assignment only if its previous version still matches. Record actor, reason, previous and new versions, timestamp and artifact digests in an audit log. Retries with the same operation ID must be idempotent.
- **Resolve.** Unknown, expired or incompatible selections use the next compatible implementation before execution. If the registry is unavailable, start with base only. Report the reason. If a tile throws, report and propagate a function error without replay. A component boundary may render the next lower component once per layer. Omit a failed addition. Handle SSR render failures at the request boundary before streaming or terminate a started stream.
- **Roll back.** Restore a previous compatible assignment or disable it. Preserve unrelated assignments and history. New requests observe the change immediately after commit. Open documents keep already loaded code until reload. Deny subsequent private fetches against a superseded assignment, including lazy chunks. On denial during hydration, discard the document and retry once in base-only mode. Rollback cannot retract downloaded code.
- **Upgrade.** Recheck active tiles against a new host release in CI. Block promotion on incompatible tiles until repaired or explicitly disabled. Retain artifacts and maps for the supported rollback window.

Proposed CLI verbs are `mosaic inspect`, `preview`, `check`, `publish` and `rollback`. Inspect explains each winning export, inherited implementation, slot order and rejection reason. Production writes require an explicit project, environment, assignment, expected version and authenticated operator. Signal read access cannot authorize a write.

## Delivery and acceptance

| Phase | Scope | Evidence required |
| --- | --- | --- |
| 1. Compiler | Vite, TypeScript, React, replacement and inheritance | Execute a real production build with relative and alias imports. Assert both personas' actual return values, untouched exports, type-only exclusions, incompatible signature rejection and absence of private modules from public chunks. Capture a synthetic failure with a local Signal recording transport |
| 2. Shared deployment | TanStack Start on Node, wrapping, slots, private delivery | Interleave two authenticated SSR requests across awaits, hydrate both without mismatch, switch accounts during a slow load, deny cross-account artifact fetches and verify slot order and wrapper delegation |
| 3. Operable MVP | Signal, preview, publish and rollback | Pass every [Signal acceptance check](signal.md#acceptance), simulate a stale concurrent publish, a missing chunk and a host upgrade, and prove an unaffected account stays on base |
| 4. Independent delivery | Compile one new tile against host SDK and pinned dependencies | Publish without rebuilding the base, verify integrity before activation, reject incompatible host contracts and revert one revision |

Signal instrumentation starts with phase 1. The project release suite exercises both a self-hosted deployment with no outbound telemetry and an integrated Signal deployment. Only maintainers need live Signal credentials for release verification. Phases 1–3 together define the MVP. Use synthetic accounts and fixtures throughout.

## Platform roadmap

Keep the contract, assignment semantics, diagnostic IDs and Signal fields portable. Each adapter controls which operations it supports and rejects unsupported ones at build time.

- **Electron** can reuse the Vite renderer. Keep Node integration off, isolate contexts and limit preload APIs. No remote main-process overrides.
- **Expo / React Native** needs Metro discovery and a generated registry. Start with precompiled variants. Treat compatible OTA releases as whole application updates subject to store policy. Exercise offline startup and account switching.
- **Swift / SwiftUI** can generate typed registries with macros and a build tool. **Kotlin / Compose** can use KSP and explicit dispatch boundaries. Both start with compiled implementations and a constrained schema for composing approved native widgets. Arbitrary downloaded native code is out of scope.
- **Other JS stacks** can consume the manifest and implement compiler adapters. Verify module resolution, server isolation and rendering independently before claiming support.

Open decisions before independent delivery include the host ABI format, dependency sharing, key rotation and artifact retention period. Untrusted user-generated code would require a separate isolation design.
