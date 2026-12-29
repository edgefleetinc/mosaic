# Mosaic and Edgecode Signal

Draft · v0.4 · [Mosaic specification](spec.md)

An engineer should be able to start with a single Signal occurrence, identify the exact host and tile code that ran, reproduce it with synthetic data and verify a scoped rollback. Signal is the reference observability integration. Maintainers must verify it before releasing Mosaic. Operators opt in per environment. Without that configuration, skip SDK hooks, uploads and Signal publish checks, emit no Mosaic telemetry, and keep local audit and rollback available. Running the application never depends on Signal availability.

## Existing Signal surface

[Edgecode Signal](https://signal.edgecode.dev) accepts Sentry-compatible events. Use the existing Sentry-compatible SDK transport, issue occurrences, tags, breadcrumbs, tracing, JavaScript debug IDs, private maps, release deployments and project-scoped CLI/MCP reads. The [SDK adapter](../packages/mosaic/src/signal.js) accepts an existing client or scope. It sends generic error events with phase and outcome, plus tile ID, revision and operation when known. Pass `onFailure: signalReporter(Sentry)` in the public context or to both `withMosaic` and `hydrateMosaic` in private mode.

The prototype records resolution, module loading, private client render recovery and synchronous invocation failures. A server action rejected after a selection change emits a warning. The [TanStack example](../examples/tanstack/src/diagnostics.ts) prints events locally. The [SDK tests](../test/signal.test.mjs) inspect captured envelopes with a local transport. No live Signal project is required. The release pipeline, deeper host tracing, mapped exception and historical rollback workflows below are proposed.

The delivery snapshot is bound to a session. Scrub the `X-Mosaic-Snapshot` header, private URLs and session bindings from host logs and SDK integrations. The planned `mosaic.snapshot` tag refers to a separate opaque composition revision shared across identical selections. The current adapter omits it.

## Rollout performance

[Connect a prebundled app](../dashboard/README.md#signal) or [sign in to the browser sandbox](https://mosaic.edgecode.dev/dashboard/#signal). The dashboard distinguishes assignment reach from observed executions. A call can return successfully, throw, or never happen. Missing observations stay missing. Mosaic does not infer experiment winners, conversion, unique users or crash-free sessions.

1. **Resolve once.** The authenticated backend opts in with `X-Mosaic-Performance: 1` on `POST /selection`. Given a verified eligible subject and configured Signal project, the server computes grants and measurements from one approved audience and one snapshot of live rules. It derives an opaque route key from each publication’s random version and the tile ID and revision. Pausing stops adding keys on refresh. Publishing, resuming or restoring a live version creates a new key. A refreshed audience or an unrelated write leaves other live publication keys intact. Existing sessions can continue to report to the prior revision until refresh or expiry.
2. **Attribute both groups.** An override gets one key for every matching source that grants that tile. An eligible nonparticipant in a canary or experiment gets the same keys for base only if no other rule grants any tested tile. A targeted hotfix has no base cohort. A measured base selection has no alias and an empty grant list. The SDK bounds and copies the measurement hints separately. Hints never select an implementation.
3. **Measure execution.** The [dispatcher](../packages/mosaic/src/client.js) snapshots matching keys, times the synchronous call and reports its return or throw without retrying it. It skips inspection, React components, expired sessions and mismatched tiles. A report groups all synchronous exports of one tile. Use one tile per independently measured function. Private delivery uses a separate resolver and currently supports failure reporting only.
4. **Sample and send.** `signalPerformance` makes one sampling decision per call at the supplied rate (0–1), regardless of outcome. Each distinct matching route gets one Sentry-compatible transaction named `mosaic/<32 lowercase hex characters>`, with trace operation `mosaic.base` or `mosaic.override`, status `ok` or `internal_error`, timing and fresh correlation IDs. The adapter omits selectors, rule names, keys used for assignment, inputs, return values and exception text. A separate `signalReporter` can still record an override issue. The host controls SDK data enrichment, release, environment, transport, filtering and quotas. A sampled call shared by three rollouts can consume three transactions.
5. **Read both groups together.** The [server](../dashboard/server/signal.ts) authenticates to Signal’s project-scoped CLI `routes` endpoint using a server-only token with performance read access. It filters by the exact route, release, environment and requested hours. Only an operator or viewer can request a published revision and one of its tiles. The reader checks project, source, effective window, route, operations, counts and ordered percentiles. It returns only aggregate metrics and links to Signal. Outages and denied reads leave assignments and rollback available. The hosted sandbox uses only local sample data and needs no Signal credentials.

An indexed window may be shorter than requested due to retention. When Signal supplies a recent sample instead, the UI shows that source and its one-hour window. Each side uses the same source. If a client sends an unexpected operation on a known route, Mosaic ignores that group and flags the partial report. Signal can return at most 50 groups. Check the instrumentation before relying on a partial comparison. Links use the requested preset so Signal can apply its retention limit. The UI computes failure rate as failures divided by observed calls, and subtracts base from override for each displayed difference. Percentiles come directly from Signal. Keep samples from different revisions, functions, windows and arms separate. The numbers describe the calls the SDK reported. Rate limits, sampling, early failures, overlapping rollouts and repeated calls can skew them.

Run `npm test` to exercise [a local round trip](../test/performance.test.mjs) from signed selections through the real SDK transport interface to a fixture of Signal's project API. The [dashboard tests](../test/dashboard.mjs) cover published versions, delayed and denied reads, empty results and browser execution of the compiled example functions. Use an isolated project to verify hosted ingest, indexing and retention for your release.

## Look up an event in the dashboard

The [dashboard](../dashboard/README.md#signal) has a synthetic example and an optional server-side reader. An operator or viewer supplies an issue ID and exact event ID. Mosaic checks the returned occurrence against the environment, release, tile ID and revision, then lists live rollouts using that tile. It never substitutes a different occurrence. The server retains the read token and drops arbitrary telemetry from responses. The hosted sandbox never calls Signal.

Signal’s CLI omits arbitrary custom tags. The SDK adapter also writes `component=mosaic.<tile>.<revision>.` and `service=mosaic.<phase>.<outcome>` for tile failures. A reference over 80 characters uses `mosaic.sha256.<digest>` when Web Crypto is available. Missing references remain unresolved. The reader matches the bounded component against its catalog and only exposes recognized phase and outcome values. Untagged base exceptions require a separate investigation.

The event does not establish a subject or the historical assignment. **Draft hotfix** starts an unsaved rule with an occurrence reference. Confirm the account and select reviewed functions separately. The service can also preview a pause or restore of an existing rule. An authorized operator must review and confirm each write. The API contract is covered with a fixture. Verification in a real Signal project and the historical workflow below remain release work.

### Upgrading an existing integration

The new `signalReporter` sets `component` and `service` on Mosaic tile failure events. These event tags take precedence over host scope tags with the same names. Check any grouping and alerts that rely on them. The adapter leaves the global scope alone. Older events that carry only `mosaic.tile` and `mosaic.revision` cannot be matched through the current CLI. Use Signal to investigate them directly.

Use the Signal project **slug** from the returned `project` field for both occurrence and route reads. Mosaic rejects a missing or different project before it uses the response. Existing apps can keep their original selection behavior while upgrading. Enable the performance request header only after both ends understand base selections with measurement keys.

## Reproduce a targeted recovery locally

The [rollout example](../examples/rollouts/README.md) runs the same functions in the browser, Expo and Electron. A malformed saved tab list causes a real startup exception in the base function. The host catches it and records an SDK event through a [local transport](../examples/rollouts/diagnostics.ts) with integrations disabled. The displayed ID is a shortened local event ID. No event is uploaded. The transport shows only the exception type, event ID and count.

On the homepage, select **Try it yourself → Targeted hotfix → Roll back** to reproduce the original exception. Type a draft in the control session. Apply the targeted change and verify `t_17 / r_1` is selected only in the affected session. Compare actual file reads and confirm that the event count is stable and the control remains on base. The host owns base errors, while `signalReporter` reports Mosaic resolution and override failures with bounded metadata.

For a real client, pass `onFailure: signalReporter(yourScope)` to `createBundledContext` and use the host's existing SDK for base exceptions. Configure release and environment, redact request data, and keep per-session state isolated. Never send JWTs, subject lists, rollout masks, control inputs or the user-to-alias mapping to Signal. A canary preview measures planned reach. A/B decisions require separate exposure and outcome metrics.

## Proposed build and deployment workflow

1. Bind a Mosaic project and environment to an explicit Signal organization and project. Reuse the host's initialized SDK and DSN. Local development may use a recording transport. Never initialize a second global SDK.
2. CI creates one Signal release matching the host SDK release, for example `fulfillment@1`. Build client, server and all candidate tile chunks with private source maps. Inject debug IDs with Sentry CLI before computing final artifact digests. Verify references, map pairs and deployed bytes after injection. Never serve maps publicly.
3. Upload maps to the bound project under the host release, finalize it and record the environment deployment after deployment succeeds. Store the release, environment, debug IDs, artifact digests, tile revision, source commit and CI receipts in the Mosaic registry. A failed upload blocks promotion. An assignment change reuses those receipts and does not create a new app release.
4. Use a separate CI credential for uploads. Support engineers read issues with a project-scoped Signal token and may opt into performance access. Keep both credentials out of client bundles, manifests, logs and agent prompts. Rollback requires separate Mosaic permission and remains available during Signal outages.

## Extended runtime contract (planned)

Attach standard release and environment fields to all events. Apply the fields below only to the affected request or execution. Use a scoped SDK integration and enrich captured exceptions before the scope unwinds. Avoid global user state. Skip unknown fields instead of guessing.

| Error tag | Example | Meaning |
| --- | --- | --- |
| `mosaic.snapshot` | `s_91` | Opaque composition revision shared by identical selections within the project |
| `mosaic.tile` | `t_17` | Stable opaque tile ID from the registry |
| `mosaic.revision` | `r_3` | Immutable tile revision |
| `mosaic.operation` | `replace` | replace, wrap or append |
| `mosaic.phase` | `render` | resolve, load, hydrate, invoke or render |
| `mosaic.outcome` | `fallback` | failed, fallback or rejected |
| `mosaic.platform` | `web` | Adapter platform |

- Attribute a fault to the innermost failing tile boundary. Preserve the original exception and stack. Mark delegated base failures as base failures and omit tile attribution when uncertain. A selected tile alone does not establish causation. Capture once across nested wrappers and the host integration. Preserve Signal's normal issue grouping. Inspect individual occurrences because one issue can span revisions.
- Add bounded breadcrumbs for selection, load and fallback. Create child spans named `mosaic.resolve`, `mosaic.load` and `mosaic.render` under the host trace where available. Use stable descriptions and sample with the host. Avoid a span per hot function invocation. Do not rely on arbitrary span attributes surviving export.
- Use opaque IDs in diagnostic metadata. Exclude raw selectors, identity, request bodies, props, arguments, return values, source and credentials. Strip sensitive paths, query strings and sensitive content from exception text before transmission. Treat even opaque filename selectors such as u7 and o2 as raw selectors. Replace those paths in maps and stack metadata with aliases such as tiles/t_17/render.tsx before upload. Keep the original path mapping only in Mosaic. Verify SDK defaults and host breadcrumbs with captured envelopes. Keep the assignment-to-person mapping in Mosaic under separate authorization.
- Isolate SDK errors and bound diagnostic work. Runtime telemetry failures, sampling, partial acceptance and rate limiting must not delay boot, change resolution, retry user work or trigger automatic rollback. Use Mosaic's own audit records for exact assignment counts. Signal samples cannot establish exposure rates.

## Operator workflow

1. In Signal, select the occurrence, inspect its mapped frame and copy the issue and event IDs. Read its tags in the dashboard. The [Signal CLI](https://signal.edgecode.dev/signal.mjs) runs on Node.js 22 or later. With a project read token it can retrieve that occurrence using `node signal.mjs issue WEB-1 --event EVENT_ID --json`. Use `node signal.mjs trace TRACE_ID --json` only if a sampled trace and performance permission exist.
2. In Mosaic, look up the snapshot, tile and revision under the bound project, environment and release. Verify against the registry before showing source or assignment details. Treat all Signal fields as untrusted hints. Missing or expired evidence stays explicitly unresolved. Never substitute the latest occurrence.
3. Inspect the winning export and fallback chain. Reproduce using the recorded build and a synthetic principal. For assisted repair, preview `node signal.mjs thread WEB-1 --event EVENT_ID --repo .` in the registered host repository. Sending context requires the operator's explicit review and confirmation. No automatic agent writes or publishing.
4. Mosaic lists authorized candidate assignments from its snapshot history at the event time. Shared snapshots cannot identify a single user. Require independent confirmation of the affected assignment from an authenticated support case or reproduction. If ambiguous, stop without writing. An authorized operator selects the confirmed assignment in Mosaic, previews the diff and rolls back with an expected version. Record the occurrence reference in the audit entry. Verify the restored selection on a fresh request and compare the unaffected account. A quiet Signal dashboard alone cannot prove recovery.

## Acceptance

First run the same build, assignment, fallback and rollback flow with Signal disabled and assert no Signal requests or credentials are needed. Then use an isolated Signal project and synthetic data. Preserve sanitized evidence for each check.

- Publish a production fixture with private maps. Force a tile exception. Verify one occurrence with the expected tags, correct original file and line, host release and environment. With tracing sampled at 100% in the fixture, retrieve the linked trace and confirm the child span.
- Trigger the same fault in a second revision. Select the older event and resolve the older revision correctly. Verify a delegated base error is not blamed on its wrapper.
- Interleave two accounts and inspect captured SDK envelopes for mixed scopes, raw selectors and secrets. Verify project boundaries, read-only access and denial of unauthorized rollback.
- Simulate missing maps, a failed upload, offline ingest, rate limits and a missing trace. Confirm publish gating, uninterrupted runtime, manual diagnosis and rollback work as specified.
- Give two assignments the same snapshot and verify ambiguous evidence cannot initiate rollback. Roll back one confirmed assignment, deny its old lazy chunk request while permitting the other assignment, reload both accounts and verify outputs, active versions and the audit entry. Retain the old mapped occurrence for diagnosis within the configured retention window.

## Later Signal work

Propose dedicated tile and revision filters, links between occurrence and Mosaic inspection, and release comparisons with measured exposure denominators. These require separate Signal design and authorization. No automated rollback or cross-project access is assumed.
