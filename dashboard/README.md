# Mosaic rollout dashboard

[Open the sandbox](https://mosaic.edgecode.dev/dashboard/) · [Connect an app](#connect-an-app) · [Signal](#signal) · [Plugin guide](../packages/mosaic/README.md)

Choose one or more functions that shipped with your app. Preview which accounts will change, compare a specific session and publish or undo just that rule. **Reach counts assignments.** [Signal](#signal) measures sampled function calls, exceptions and latency for each publication. Track business outcomes separately.

**Every dashboard requires sign-in.** On the [hosted dashboard](https://mosaic.edgecode.dev/dashboard/), choose **Continue with Google** or enter your Edgecode email and password. **Create account** registers an Edgecode account. If you use Google with Signal, choose the same Google account here. A password created only in Signal stays in Signal. Your name and **Sandbox** appear at the top right. Open that menu to see your email, where changes are saved, and **Sign out**. A hosted session lasts at most 24 hours. Sign-out closes the dashboard in your other tabs too.

The hosted sandbox keeps a separate sample for each account in this browser. Signing out leaves saved changes on the device. **Reset sandbox** restores the sample. Browser storage is accessible to someone with access to your browser profile. Use fictional data only. For the local sample or a team dashboard, enter the relevant operator or viewer token. The menu shows your role. Reloading a token-based dashboard signs you out.

| Workspace | Where changes live | Who it affects |
| --- | --- | --- |
| Edgecode sign-in at `mosaic.edgecode.dev/dashboard/` | IndexedDB in this browser, or memory if storage is unavailable | 100 synthetic accounts. The site has no operator API and sends no Signal events. |
| `npm run dashboard` with `MOSAIC_LOCAL_TOKEN` | Local SQLite file in `.mosaic/sample.sqlite` | The same sample, independent of the browser sandbox. No app selections. Keep it on loopback. |
| `npm run dashboard -- --config /absolute/path/dashboard.json` | Your SQLite database | Your configured release, eligible subjects and authenticated app. Starts with everyone on base. |

## Try a rollout

Drag the percentage slider or toggle a function. In the sandbox, reach, overlap, function counts and the amber **Preview** point update as you edit. The solid line shows saved history. Choose **Discard** to return to the saved values. Only publishing a change affects live assignments.

In a connected workspace the server calculates aggregate counts so the audience stays private. The dashboard keeps the last counts on screen during a drag and enables **Review** once the latest input is confirmed. Saved changes sync across tabs. A visible team dashboard also checks for changes every 15 seconds. If someone publishes while you are editing or reviewing, Mosaic keeps your work on screen and warns you before you continue.

1. Open the [sandbox](https://mosaic.edgecode.dev/dashboard/) and choose **Last file on startup**. The 10% pilot and two other live rules reach 61 unique accounts. Six accounts qualify through multiple rules. Choose **1% → Compare an account → Leo**. The simulation runs the same compiled exports as the [playground](https://mosaic.edgecode.dev/#demo). Leo would open three files instead of one.
2. Choose **50%** and enable **loadExtensions()**. The pilot matches 53 accounts. Combined reach increases to 78. Seventeen accounts join and 30 already receiving overrides change code. Another 21 accounts in group A would now skip extensions, making the A/B comparison unreliable. Try unchecking that function before you proceed.
3. Choose **Review changes**, check the function counts and add a reason. **Publish changes** updates the sample workspace. Click a point in **Reach by revision** to see its before and after details. **Restore v6** returns only the startup pilot to its earlier 10% rule. **Activity** keeps both revisions.
4. Open **Functions → restoreTabs()** to see how two rules grant the same fix to Maya. Pause the pilot. Then review pausing **Recover Maya’s workspace** and choose **Compare an account**. Maya would hit the original crash. Leo's tabs would still open. Cancel the second pause.
5. Use **Reset sandbox** in the footer to restore the original sample and erase your changes in this browser. Use synthetic data only, including names, reasons and imported IDs.

From the [canary example](https://mosaic.edgecode.dev/?example=canary#demo), choose **Try it yourself** to edit the rollout. **Open in dashboard** starts an independent, unsaved rule after sign-in with the same percentage, functions and assignment key. Existing live rules still contribute. The link carries only the sample percentage and public tile IDs. **New rollout → Import** accepts the same [JSON plan](../examples/rollouts/canary.json) as the CLI. **Export plan** includes the selected rule and tile IDs. Protect hotfix exports because they include the subject.

## How assignments work

| Strategy | Selection |
| --- | --- |
| Hotfix | The exact, case-sensitive `sub` from one verified issuer. Confirm the account with your support team first. |
| Canary | A stable bucket below a percentage from 0 through 100. Increasing the percentage retains earlier participants. Actual counts depend on the audience. |
| A/B test | A stable 50/50 bucket split. B receives the checked functions. A gets no grant from this rule. |

Assign distinct keys to independent experiments. After first publication the strategy and key stay fixed. To change those, create another rollout. The [same SDK matcher](../packages/mosaic/src/rollout.js) powers the preview and the selection endpoint.

- A **draft** grants nothing. Save it for later or publish it after review. A **live** rule is eligible on the next selection refresh. **Pause** suspends its grants. **Resume** reactivates them. **Archive** hides paused or draft rules from the default list.
- Each eligible subject receives the union of matching live tile IDs once, in catalog order. Pausing a rule leaves other grants intact. A new source granting identical code can change the overlap count without changing any account's code. The dashboard warns when another rule assigns a tested function to A.
- **Added** counts accounts moving off base. **Changed** counts accounts that keep overrides but gain or lose functions. **Back to base** counts accounts losing all grants. The overview counts distinct accounts. The chart shows the last 24 workspace revisions, including drafts and pauses. In a configured workspace the squares represent rounded percentages. Only the synthetic grid identifies individual squares.
- Each write requires a reason and records actor, time, resulting rule and impact. **Roll back** selects an earlier compatible state of just one rollout. Check its status, since restoring a live revision resumes delivery. The new revision preserves the previous history. The dashboard rejects stale versions and supports retries with the same operation ID. On conflict, reload and review again.

## Connect an app

Use Node.js 24 and run `npm ci` in the repository root. The dashboard is an experimental, single-workspace service for **prebundled** Vite, Expo/Metro and Electron variants. It controls grants for already compiled code. It neither builds code nor accepts source uploads. The [private TanStack Start example](../examples/tanstack/README.md) uses its own server resolver and per-request authorization.

For the local sample, generate a random URL-safe token in your password manager (32–256 characters, e.g. 32 bytes encoded as unpadded base64url). Pass it through the `MOSAIC_LOCAL_TOKEN` environment variable to `npm run dashboard`. Open [the local sample](http://127.0.0.1:4319/dashboard/) and enter the same token. Keep it out of shell history and source files.

To use your own data, stop the sample and prepare a protected directory **outside the checkout and public asset paths**. Store the following as `dashboard.json`. File paths are relative to that file. The configured server uses the named tokens below, independent of `MOSAIC_LOCAL_TOKEN`.

```json
{
  "project": "Editor",
  "environment": "staging",
  "alias": "s1",
  "catalog": "catalog.json",
  "subjects": "subjects.json",
  "database": "editor-staging-1.sqlite",
  "jwt": {
    "issuer": "https://id.example.com/",
    "audience": "editor-api",
    "jwks": "https://id.example.com/.well-known/jwks.json"
  },
  "operators": [
    { "name": "Release engineer", "role": "operator", "tokenEnv": "MOSAIC_RELEASE_TOKEN" },
    { "name": "Support", "role": "viewer", "tokenEnv": "MOSAIC_SUPPORT_TOKEN" }
  ]
}
```

1. Set `alias` to the opaque selector shared by the eligible variants, such as `s1` in `restore.user.s1.ts`. Copy your reviewed release's [catalog](../examples/rollouts/catalog.json). The server reads `release` and up to 64 unique tiles with `id`, `revision`, `name` and `effect`. Give separately controlled functions separate tile IDs. Keep their revisions in sync with your build.
2. Supply a JSON array of eligible subject strings from a single issuer in `subjects.json`, for example `["user_290", "user_118"]`. The service accepts 1–50,000 entries and deduplicates them. The first start saves this audience in SQLite. Your host still enforces current membership, entitlements and session revocation.
3. Configure your actual JWT issuer, API audience and trusted HTTPS JWKS URL or local public JWKS file. The [verifier](../examples/rollouts/selection.mjs) requires ES256 access tokens with `typ: at+jwt`, valid signature, issuer, audience, expiry and a nonempty `sub`. It checks `nbf` when present. Use a compatible issuer or adapt and test the verifier in your own deployment.
4. Create a separate, unpredictable operator token for each person in your secret manager. Inject it into the named `MOSAIC_` environment variable. Use 32 random bytes encoded as base64url without padding. Keep secrets out of config files, command arguments and version control. Provide at least one `operator`. A `viewer` can inspect subjects, read history, export plans and view Signal evidence but cannot write. Grant either role only to trusted staff.
5. From the repository root, run `npm run dashboard -- --config /absolute/path/dashboard.json --port 4319`. Visit `http://127.0.0.1:4319/dashboard/` and enter your operator token. It stays in memory until sign-out or page reload. The UI supports up to 64 unarchived rollouts. Configure a small pilot, review a known target and a control, then publish.

### Update the eligible audience

Replace the configured subjects file on the server with a complete new list. **Review audience** shows an operator how many accounts would join and leave, which function counts would change, and which live hotfixes would stop or start applying. An unchanged account keeps its bucket. A subject that leaves receives no grants on its next selection refresh. Pause any live hotfix that should stay off if its target returns.

Add a reason and choose **Update audience** to save the reviewed list and its activity entry together. An edit to the file or a restart alone leaves assignments unchanged. If the file or workspace changes during review, review it again. The service keeps the current list and records aggregate membership changes in Activity. To reverse a change, put the previous list back on the server and review it as a new update. Keep protected versions of the source file for this purpose.

### Serve the current selection

Have your authenticated backend forward the user's verified access token to **POST /selection** on the loopback service after your own session and membership checks. Do not forward operator tokens. The release header must match the build. Credentials stay out of URLs. This example assumes Node.js 24 and a dashboard bound to the default local address.

```js
import { readSelection } from '@edgecode/mosaic/bundled'

export async function getSelection(accessToken) {
  const release = 'editor@1'
  const response = await fetch('http://127.0.0.1:4319/selection', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + accessToken,
      'X-Mosaic-Release': release,
    },
    redirect: 'error',
    signal: AbortSignal.timeout(3000),
  })
  if (!response.ok) throw new Error('Mosaic selection unavailable')
  return readSelection(await response.json(), release)
}
```

Return the result from your app's selection route with `Cache-Control: private, no-store`. By default a valid token with no eligible grants returns JSON `null`. A grant contains the release, alias, selected IDs and revisions, plus `expiresAt` in Unix milliseconds capped at five minutes and the JWT expiry. [Performance measurement](#signal) can also return a base selection with zero grants. A rejected token returns 401. A different release returns 409. On errors, clear stale grants and fall back to the base implementation.

Use [`createBundledContext`](../packages/mosaic/README.md) with the same release and available tiles. Call `context.refresh` at login, after assignment changes, on resume and before expiry. Call `context.clear()` on logout or an account switch. Keep the selection request in the authenticated host, such as Electron's main process. This service has no push channel. A rollback affects the next refresh and cannot retract downloaded code or undo prior side effects.

For a runnable integration test, run `npm run build && npm run build:dashboard && npm run test:dashboard` with Chrome installed. The [test](../test/dashboard.mjs) creates a disposable issuer and a real SQLite workspace, publishes from the UI and verifies one signed user receives a grant while a second stays on base. It checks the original token again after removing the target, restoring eligibility and pausing the rule.

### Operate the service

- The service listens only on `127.0.0.1`. Keep the dashboard on a private network. For a trusted HTTPS reverse proxy set `"origin": "https://rollouts.example.com"` in the config, preserve that Host header and use that same origin for backend calls. Restrict `/operator` and `/dashboard/` to staff and `/selection` to your app backend. Use TLS, rate limits, short timeouts and sanitized logs. Avoid caching responses. The included token roles are a starting point for a small team.
- Protect the subjects file, SQLite file, audit records, backups and operator devices. The database contains the approved audience. Hotfix IDs and reasons appear in the history. Keep sensitive details and personal data out of names and reasons. The service never sends the full subject list or membership masks to configured dashboards. Exact lookups can reveal eligibility. The log is append-only through the application, with no independent tamper protection. Use a local filesystem with SQLite locking and set your own retention policy.
- The database is bound to the workspace, exact release and catalog, selector alias, JWT settings and optional Signal project. Restart with a **new database path** for changes to that scope. Review and import compatible plans for the new release explicitly. Keep the previous database available for older builds if needed. Rotating operator tokens or refreshing keys at the same JWKS address leaves assignments in place.

## Signal

Open [Signal performance](https://mosaic.edgecode.dev/dashboard/#signal) or choose **View performance** on a published rollout. Select a rollout, revision, function and time window. The list summarizes the first selected function on each rollout’s latest publication. The detail view can show any function from an earlier publication, including after a pause or rollback.

Connected Signal reports refresh every 30 seconds while the tab is visible and when you return to it. The report stays visible while the next reading loads. Editing a rollout changes the assignment preview only. Signal continues to show calls measured against the published revision.

**Try it without a Signal project.** The hosted sandbox starts with illustrative data. Choose **Run 100 startups** to execute the compiled code for all 100 sample accounts. Five saved tab lists are damaged. With the original assignments, the canary restores 10 workspaces with no exceptions. Four of the 90 base calls fail and skip extension loading. Publish a larger canary, run it again and check which calls changed. Timings depend on your browser. Local results stay on that screen and the sample sends nothing to Signal.

### Connect your release

1. Set `"signal": { "org": "example", "project": "editor" }` in the [dashboard config](#connect-an-app) using your Signal slugs. The project is part of the database binding. If adding Signal to a previously unbound workspace, start a separate database and review the plans before switching selection traffic. Keep the original database for its history.
2. Inject a project-scoped CLI read token as `SIGNAL_AUTH_TOKEN` on the dashboard server. Enable **performance read** for route summaries and **issue read** for exact occurrences. Both operator and viewer roles can see the returned aggregates. Keep the token out of public builds and app clients.
3. Configure the host’s existing Sentry-compatible SDK with the Signal project DSN, the catalog release (such as `editor@1`) and the exact dashboard environment. Review the SDK’s event processors, request metadata, user context and breadcrumbs for sensitive data. Use a scope with only approved metadata. Give independently measured functions separate tiles.
4. Upgrade the bundled client and the backend’s `readSelection` together. Add `'X-Mosaic-Performance': '1'` alongside `'X-Mosaic-Release'` in the [server-side selection request](#serve-the-current-selection). Forward the validated response intact. A measured control has `tiles: []`, opaque `measurements` and no selector. It stays on base. Treat `tiles.length` as the grant count. Never authorize an override from a measurement key.
5. Enable the hooks in the context your Vite or Metro plugin uses. This example samples 10% of calls in each group. Use the same rate for both groups and keep it stable during the comparison. Estimate volume before enabling it on frequently called functions.

```ts
// src/context.ts
import * as Sentry from '@sentry/browser'
import { createBundledContext } from '@edgecode/mosaic/bundled'
import { signalPerformance, signalReporter } from '@edgecode/mosaic/signal'
import catalog from '../catalog.json'

export const context = createBundledContext({
  release: catalog.release,
  available: catalog.tiles,
  onExecution: signalPerformance(Sentry, { sampleRate: 0.1 }),
  onFailure: signalReporter(Sentry),
})
```

Keep the usual [refresh and logout lifecycle](../packages/mosaic/README.md#public-variants). Verify in a test environment with two eligible accounts on opposite sides of a canary. Set `sampleRate: 1` for the test, refresh both selections and invoke the function in both sessions. In **Signal**, refresh the report and check the base and canary counts. Follow the group links to inspect Signal’s timeline or a recent trace. A new publication starts with no data. The old one remains selectable.

### Read the comparison

- **Calls** count sampled synchronous function executions. A thrown exception counts as a failure. Returned error values, React renders, asynchronous completion, private TanStack delivery and conversion outcomes are outside this measurement. Multiple exports in one tile share a report. A single account can call a function repeatedly.
- **Canary and A/B** show the override minus base. Failure rate changes use percentage points. Median, p95 and p99 differences use milliseconds. A hotfix has no control group. Check the affected account directly. A missing group has no comparison. Few calls can make tail latency and failure rates unstable.
- **Overlap** matters. Each granting rollout receives a sample for a shared override. Do not sum those rollouts. Anyone receiving any tested tile through another rollout is excluded from that rollout’s base group. Other differences between populations may remain. Membership changes apply at the next refresh and can affect comparisons within one revision.
- **Time and source** describe what Signal returned. Retention can shorten the selected window. The recent sample covers up to the last hour if indexed history is unavailable or empty. It can be incomplete. No results may also mean sampling, filters, missing instrumentation or an SDK delivery problem. Check the release and environment before drawing conclusions. See the [wire contract](../docs/signal.md#rollout-performance) for details.

### Find an occurrence

Try **Signal → Find occurrence** with `EDITOR-42` and `demo-event-17` in the sandbox. The [reader](server/signal.ts) checks the project, issue, exact event, environment, release and bounded tile reference. Signal’s CLI exposes the `component` and `service` tags used by `signalReporter`. An older event missing the reference or a substituted latest event cannot resolve to a tile.

The matching rollouts are the current users of that tile. They cannot prove which rule caused an earlier event or identify the account. **Draft hotfix** only copies an event reference into the reason. Confirm the subject and choose the functions independently. Signal can neither authorize a change nor trigger rollback. Rollout management and selection work during a Signal outage.
