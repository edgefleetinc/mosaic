# Target a hotfix, test a change and preview a canary

Run `npm ci && npm run dev` at the repository root or open the [animated examples](https://mosaic.edgecode.dev/#demo). The homepage starts with the hotfix applied, then shows a canary and an A/B split. Choose **Try it yourself** to edit the rules. With reduced motion the manual controls open immediately. [Expo](../expo/README.md) and [Electron](../electron/README.md) use the same startup functions, rules, JWT verifier and Signal recorder.

## Trace the hotfix

On the homepage choose **Targeted hotfix → Roll back** in the manual controls to start this test. The Expo and Electron examples already start with the original function.

1. A truncated list in `savedTabs` makes [`restoreTabs()`](restore.ts) throw. The app catches a real `SyntaxError` and records it with the [local Signal transport](diagnostics.ts). Type a draft in Leo's session.
2. **Apply fix for Maya** sets a rule for the verified subject `user_290`. Maya's session refreshes. Leo's does not. The server maps the matching subject to alias `s1` and the single grant `t_17 / r_1`. [The alternative](restore.user.s1.ts) returns the last file without modifying saved data.
3. **Roll back** disables the rule. The next request with Maya's original JWT returns `null`. The same input throws again. The second local event has a different ID. Leo keeps his draft and three tabs.

The example deliberately replays the broken input. A real host should also repair the saved data, then remove the workaround. A Signal event alone never grants permission to change a session.

## Verify the identity on your server

[`selection.mjs`](selection.mjs) uses `jose.jwtVerify`. Only after signature, algorithm, issuer, audience, token type, time and required claims pass does it use `payload.sub`. Decoding an unverified token is unsafe. This example expects a single issuer of ES256 access tokens with `typ: at+jwt`. Pin the settings your provider documents. For multiple issuers use an issuer-scoped internal account ID.

This server integration uses the example's issuer-independent resolver. Substitute your configured issuer, JWKS endpoint and API audience. Implement `lookup` in the host, checking the current session, membership, project, environment, release and the specific IDs that operator policy permits. Return `null` for base or a plan in the format below.

```js
import { createRemoteJWKSet } from 'jose'
import { resolveSelection } from './selection.mjs'

const issuer = 'https://id.example.com/'
const key = createRemoteJWKSet(new URL('https://id.example.com/.well-known/jwks.json'))

export async function selection(request, lookup) {
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
  const headers = { 'Cache-Control': 'private, no-store', Vary: 'Authorization' }
  if (!token) return new Response(null, { status: 401, headers })
  try {
    const data = await resolveSelection(token, {
      key, issuer, audience: 'editor-api',
      getPlan: userId => lookup(request, userId),
    })
    return Response.json(data, { headers })
  } catch {
    return new Response(null, { status: 401, headers })
  }
}
```

Here is the rule to store on the server for Maya. The rule stays server-side. Each authenticated client receives only its own selection. Read current rules on every refresh so a still-valid JWT can pick up a rollback.

```json
{
  "rule": { "kind": "user", "subject": "user_290" },
  "allowed": ["t_17"]
}
```

The [catalog](catalog.json) pins the release and revisions. The response carries `release`, `user` (the opaque alias), `tiles` (ID and revision only) and `expiresAt` in Unix milliseconds. Expiry is capped at five minutes and at the JWT expiry. A successful lookup with no grant returns JSON `null`. Fail closed on verification errors. In production distinguish an unavailable identity or assignment service from a rejected credential in your service monitoring. Keep tokens out of URLs, analytics and exception payloads.

## Preview a plan

Choose **Canary**. With healthy workspaces, `restoreTabs` reduces file reads and `loadExtensions` skips optional startup work. Try 1% with the first tile, then add the second at 10%. Maya is in bucket 0 and Leo is in bucket 7. Both functions have the same alias but independent grants. `workspaceTitle` stays on base at every percentage.

The preview checks the draft against 100 [synthetic subjects](subjects.json), including Maya and Leo. It counts unique subjects added, retained with different tiles or revisions, and removed. A 1% rule selects two of these 100 people because the percentage sets a threshold on stable buckets. No grant is written until **Apply preview**. **Discard** restores the draft. **Roll back** sets the canary to zero. Switching examples resets the demo plan.

Choose **Open in dashboard** on the site to compare this canary with existing rules in a [separate sample workspace](../../dashboard/README.md#try-a-rollout). After Edgecode sign-in, the dashboard opens an unsaved draft. Review overlapping grants, compare an individual account or export the plan for offline use.

Use **Copy plan** on the site or desktop and save the JSON as `draft.json`. From the repository root, compare it to the [example 10% plan](canary.json).

```sh
npm run preview:rollout -- examples/rollouts/canary.json
npm run preview:rollout -- draft.json --previous examples/rollouts/canary.json
```

To use your own files, run the workspace binary. Supply a trusted catalog with a `tiles` array of `{ id, revision, name? }`, a JSON array of eligible subject strings for one issuer, and a plan. Both plans use the same catalog. Without `--previous`, the comparison starts on base. Use `--json` for aggregate counts in CI.

```sh
./node_modules/.bin/mosaic preview catalog.json subjects.json draft.json --previous live.json --json
```

The CLI runs offline and reads JSON only. Keep account lists and single-user plans in protected storage outside version control. The report prints public tile metadata and aggregate grant counts. Small cohorts can still be identifying. Limit report access. The CLI neither publishes code nor stores assignments.

To embed the comparison in your own operator UI, use the same functions as the [demo](demo.mjs). This snippet runs from this directory in a Node.js 24 ES module.

```js
import { createRollout } from '@edgecode/mosaic/rollout'
import catalog from './catalog.json' with { type: 'json' }
import subjects from './subjects.json' with { type: 'json' }
import draft from './canary.json' with { type: 'json' }

const live = createRollout({
  rule: { kind: 'canary', key: 'restore-canary', percent: 1 },
  allowed: ['t_17'],
}, catalog.tiles)
const next = createRollout(draft, catalog.tiles)
const { total, affected, added, changed, removed } = await next.preview(subjects, live)
console.log({ total, affected, added, changed, removed })
// 100 total, 10 affected, 8 added, 2 changed, 0 removed
```

The API also returns `mask` in first-seen order for the [audience grid](CanaryEditor.tsx). Treat it as sensitive membership information. Only pass eligible subjects and trusted tiles for the relevant release and alias. Preview describes assignments. At runtime `inspectOverride(restoreTabs)` from `@edgecode/mosaic` returns the winning public tile's ID, revision and scope, or `null` for base, without calling the function. The [two views](useRollout.ts) bind the same export to independent sessions with `bindContext`.

## Run an A/B test

Choose **A/B test** and **Sign in again**. The [experiment](policies.mjs) hashes a stable key with each verified subject. Buckets 0–49 receive B, the last-file variant. The rest receive A, the original implementation. Both sessions get new signed tokens and keep their arms. The app counts actual lookups in a small in-memory file map. That count illustrates a tradeoff and says nothing about real startup latency or statistical significance.

Choose a distinct key per experiment and hold it fixed across devices and logins. Measure actual exposure after the selected code runs. Define outcomes such as startup success, time to first edit and reopened files before comparing cohorts. Use your own analytics and privacy policy.

## Deployment boundary

All startup variants are public and precompiled. The browser demo issues disposable tokens in the tab. Electron keeps issuance in the demo main process. Expo uses an isolated loopback fixture. Never ship the demo issuer, profile switcher or operator endpoints in a production app. Keep operator writes authenticated, versioned and audited on your server. Refresh on account changes and when the server signals a rollback. Use the [private TanStack flow](../tanstack/README.md) for code that must stay out of other browsers' bundles.
