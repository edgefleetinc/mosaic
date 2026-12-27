# Edgecode Mosaic specification

Draft · v0.1 · [Signal integration](signal.md)

## Product boundary

Mosaic is a standalone, MIT-licensed Edgecode project. Hosts can run the compiler, artifact registry, assignment service and rollback workflow on their own infrastructure. No EdgeFleet service is required. The host owns authentication, data access and the base application. Developers own the tiles they publish. A user can request a change, and an agent can prepare a patch, but only reviewed, trusted application code runs in the host process. A tile has the host's privileges. Type checking and signing do not sandbox it.

The first use case is a team shipping a small change for one customer on a shared deployment. Success means ordinary imports still work, a second customer sees the original behavior, and support can explain and reverse the first customer's change. When Signal is enabled, support can start from a single occurrence.

## Authoring model

Proposed files for an application with one formatting override and an extra dashboard widget follow. Selector keys such as u7 are opaque, project-local aliases mapped on the server. Never put an email, account ID or customer name into a path. Use synthetic aliases in source control.

```text
src/contacts/format.ts
src/contacts/format.user.u7.ts
src/contacts/format.org.o2.ts
src/dashboard/Dashboard.tsx
src/dashboard/widgets.user.u7.append.tsx
```

```ts
// src/contacts/format.ts
export function displayName(first: string, last: string) {
  return first + " " + last
}
export const initials = (first: string, last: string) => first[0] + last[0]

// src/contacts/format.user.u7.ts
export function displayName(first: string, last: string) {
  return last + ", " + first
}

// Existing consumer
import { displayName, initials } from "./contacts/format"
```

With u7 signed in to o2, calling displayName("Ada", "Lovelace") returns "Lovelace, Ada". The initials export still comes from the organization if it supplies one, otherwise from the base. No consumer import changes. An organization override can affect a different export in the same file.

| Operation | Authoring rule | Resolution |
| --- | --- | --- |
| Replace | Same named function or React component in a sibling selector file | First matching export wins in user, organization, base order |
| Wrap | Import the next implementation from `mosaic:original` inside a tile | Bind to the next lower priority implementation for that export. Reject cycles and self-imports |
| Append | Default component in a selector file ending in `.append.tsx` registered against a declared slot | Render base children, organization additions, then user additions. Sort ties by stable tile ID |

The host declares a slot with `<MosaicSlot name="dashboard.widgets" />` and maps it to the dashboard/widgets stem in plugin configuration. The slot stem needs no base file. Only append files use a default component. Additions require an insertion point. A new export in a replacement file is a build error. Reject duplicate replacements at equal priority. A wrapper may call the next implementation zero or more times and owns the consequences. Restrict the MVP to pure synchronous functions and React components without module-level effects. Exclude mutations, security decisions, default-export replacements, arbitrary statements and implicit interception of calls within the defining module.

## Compiler and runtime

1. Register `mosaic()` from `@edgecode/mosaic/vite` in Vite. Configure eligible source roots and slot stems. Discover siblings, exclude them from route generation, public globs and direct application imports, and normalize aliases and relative imports through Vite's resolver. Keep tile modules out of public output. Fail on a bypass in a supported import form.
2. Use the host TypeScript project to distinguish runtime exports from types. Check each override against the original callable or component type with assignment checks under strict settings. Reject unsupported constructs at eligible boundaries with a file, export and remedy. Generate stable target IDs from project-relative module and export names. A rename requires an explicit migration.
3. Generate virtual modules for affected imports. Leave unrelated modules alone. Export stable dispatch functions and React boundaries. Preserve synchronous calls by loading the selected implementations before rendering. Render the chosen component as a React element so its hooks remain isolated. Changing a selection remounts that subtree.
4. Emit a public base bundle and private, immutable tile artifacts for browser and server. Share the host React instance. Keep the selector index server-only. The MVP compiles all candidate tiles in one build. Changing an assignment requires no build. Compiling new tiles independently against a published host contract is a later milestone.
5. Bind the application's authenticated principal to one project, environment and active organization on the server. Resolve a snapshot per request after checking membership. A client-supplied user ID never grants access. Pin the snapshot in request-local context across awaits and streaming. Never set a process-wide current user. Reject unsupported SSR runtimes without request isolation.
6. Pass the same snapshot to browser bootstrap before hydration. Serve personalized HTML, manifests and private chunks with private, no-store caching. Authorize every private chunk fetch, including transitive dependencies. Use an authenticated same-origin endpoint and immutable URLs bound to the selected snapshot. An opaque URL alone grants nothing. Exclude private responses from shared caches and service workers.
7. On account or organization change, cancel pending loads, discard the old document and start a fresh authenticated bootstrap. Ignore late results from an earlier session. If the browser cannot reproduce the server snapshot, discard personalized markup and restart once in base-only mode. Block repeated retries.

Bundled distribution to every user is acceptable only for explicitly public variants. A recipient can inspect code delivered to their device. Keep secrets and privileged business rules server-side.

## Snapshot and lifecycle

The following example is the browser-visible subset. The server retains assignment history, source references, authorization and the binding to the Signal project. The manifest lists only selected tiles. The base release identifies the host build, the snapshot identifies the ordered composition, and a revision identifies immutable tile bytes.

```json
{
  "schema": 1,
  "release": "contacts@42",
  "snapshot": "s_91",
  "tiles": [
    {
      "id": "t_17",
      "revision": "r_3",
      "target": "contacts/format#displayName",
      "operation": "replace",
      "artifact": "/_mosaic/s_91/t_17/r_3.js"
    }
  ]
}
```

- **Build and preview.** Run contract checks and the host's tests with synthetic personas. Preview the resolved export chain and diff against base. A preview never changes a production assignment.
- **Publish.** Require project and environment publish permission. Validate the base release, private artifacts and [Signal readiness](signal.md) when enabled. Atomically update the assignment only if its previous version still matches. Record actor, reason, previous and new versions, timestamp and artifact digests in an audit log. Retries with the same operation ID must be idempotent.
- **Resolve.** Unknown, expired or incompatible selections use the next compatible implementation before execution. If the registry is unavailable, start with base only. Report the reason. If a tile throws, report and propagate a function error without replay. A component boundary may render the next lower component once per layer. Omit a failed addition. Handle SSR render failures at the request boundary before streaming or terminate a started stream.
- **Roll back.** Restore a previous compatible assignment or disable it. Preserve unrelated assignments and history. New requests observe the change immediately after commit. Open documents keep already loaded code until reload. Deny subsequent private fetches against a superseded assignment, including lazy chunks. On denial, discard the document and bootstrap a fresh authorized snapshot once, then fail closed to base. Rollback cannot retract downloaded code.
- **Upgrade.** Recheck active tiles against a new host release in CI. Block promotion on incompatible tiles until repaired or explicitly disabled. Retain artifacts and maps for the supported rollback window.

Proposed CLI verbs are `mosaic inspect`, `preview`, `check`, `publish` and `rollback`. Inspect explains each winning export, inherited implementation, slot order and rejection reason. Production writes require an explicit project, environment, assignment, expected version and authenticated operator. Signal read access cannot authorize a write.

## Delivery and acceptance

| Phase | Scope | Evidence required |
| --- | --- | --- |
| 1. Compiler | Vite, TypeScript, React, replacement and inheritance | Execute a real production build with relative and alias imports. Assert both personas' actual return values, untouched exports, type-only exclusions, incompatible signature rejection and absence of private modules from public chunks. Capture a synthetic failure with a local Signal recording transport |
| 2. Shared deployment | TanStack Start on Node, wrapping, slots, private delivery | Interleave two authenticated SSR requests across awaits, hydrate both without mismatch, switch accounts during a slow load, deny cross-account artifact fetches and verify slot order and wrapper delegation |
| 3. Operable MVP | Signal, preview, publish and rollback | Pass every [Signal acceptance check](signal.md#acceptance), simulate a stale concurrent publish, a missing chunk and a host upgrade, and prove an unaffected account stays on base |
| 4. Independent delivery | Compile one new tile against host SDK and pinned dependencies | Publish without rebuilding the base, verify integrity before activation, reject incompatible host contracts and revert one revision |

Signal instrumentation starts with phase 1. The project release suite exercises both a self-hosted deployment with no outbound telemetry and an integrated Signal deployment. Only maintainers need live Signal credentials for release verification. Phases 1–3 together define the MVP. Use synthetic accounts and fixtures throughout. Implement independently, using the [LayerMint build-time variant plugin](https://github.com/layermint/layermint-packages/tree/98aa7cbb3434ef74351f520a5fb6925f9d6deffe) as a reference for export fallback and resolution diagnostics.

## Platform roadmap

Keep the contract, assignment semantics, diagnostic IDs and Signal fields portable. Each adapter controls which operations it supports and rejects unsupported ones at build time.

- **Electron** can reuse the Vite renderer. Keep Node integration off, isolate contexts and limit preload APIs. No remote main-process overrides.
- **Expo / React Native** needs Metro discovery and a generated registry. Start with precompiled variants. Treat compatible OTA releases as whole application updates subject to store policy. Exercise offline startup and account switching.
- **Swift / SwiftUI** can generate typed registries with macros and a build tool. **Kotlin / Compose** can use KSP and explicit dispatch boundaries. Both start with compiled implementations and a constrained schema for composing approved native widgets. Arbitrary downloaded native code is out of scope.
- **Other JS stacks** can consume the manifest and implement compiler adapters. Verify module resolution, server isolation and rendering independently before claiming support.

Open decisions before independent delivery include the host ABI format, dependency sharing, key rotation and artifact retention period. Untrusted user-generated code would require a separate isolation design.
