# Mosaic with Expo and Metro

Use Expo Go for SDK 58 on an iOS simulator or Android Studio emulator. Run these commands at the repository root with Node.js 24.

```sh
npm ci
npm run demo:expo
```

The [launcher](start.mjs) starts a synthetic API on `127.0.0.1:4318` and Metro on port 8081. Use the Expo terminal's **i** or **a** shortcut. You can also open `exp://127.0.0.1:8081` in Expo Go. For an Android emulator using that URL, make port 8081 reachable from the emulator, for example with `adb reverse tcp:8081 tcp:8081`. [The client](session.ts) reaches the API through `10.0.2.2` on Android and `127.0.0.1` on iOS. This loopback fixture targets emulators and simulators. Keep it off the public network.

For a browser-only run, use `npm run demo:expo:web` instead. Open [127.0.0.1:4318](http://127.0.0.1:4318/). This serves the compiled Expo web export and API together.

## Try the three strategies

- **Targeted hotfix** starts with a locally captured startup exception. Type in Leo's draft, apply Maya's fix, then roll it back. Only Maya requests a fresh selection for the change.
- **Canary** lets you pick either or both startup functions. Use the percentage buttons and ±1 controls. The bar previews affected synthetic accounts. Compare it with the current rule at the top. Apply, inspect each account's file reads and extensions, then roll back.
- **A/B test** opens identical workspaces with two implementations. Sign in again and compare the assignments.

The [shared walkthrough](../rollouts/README.md) covers JWT verification, previewing a plan and checking the current dispatch decision.

## Add it to an Expo project

The [Metro config](metro.config.js) wraps Expo's resolver. The example watches the shared directory outside the app root and pins React resolution to Expo's version. An app with the files under `src` can use a smaller CommonJS config.

```js
// metro.config.js
const { getDefaultConfig } = require('expo/metro-config')
const { withMosaic } = require('@edgecode/mosaic/metro')

module.exports = withMosaic(getDefaultConfig(__dirname), {
  context: 'src/context.ts',
  publicTiles: [
    { file: 'src/restore.user.s1.ts', id: 't_17', revision: 'r_1' },
    { file: 'src/extensions.user.s1.ts', id: 't_18', revision: 'r_1' },
  ],
})
```

Metro 0.88 supports the virtual modules used here. Mosaic runs contract checks when Metro reads its config. Restart Metro after changing the catalog, file names or exported signatures. A custom resolver runs first. If it resolves `./restore` to `restore.ios.ts`, register `restore.ios.user.s1.ts` for that platform.

Create a [bundled context](../rollouts/context.ts) and refresh it using your authenticated API before invoking affected functions. Keep the module exporting `context` independent of the overrides. Use the app's current access token from its existing login flow.

```ts
import { context } from './context'
import { restoreTabs, type Workspace } from './restore'

export async function start(token: string, workspace: Workspace) {
  await context.refresh(async signal => {
    const response = await fetch('https://api.example.com/selection', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token }, signal,
    })
    if (!response.ok) throw new Error('Selection unavailable')
    return response.json()
  })
  return restoreTabs(workspace)
}
```

Call `context.clear()` on logout. If account changes can overlap startup, cancel the old screen's work too. Subscribe through `useSyncExternalStore(context.subscribe, context.getSnapshot)` for UI updates. Base code must handle offline startup safely.

The [local server](api.mjs) owns disposable keys and separates the two sessions in each demo from other open instances. Replace it with your real issuer and a server-side grant lookup. The `/demo/*` routes and `X-Mosaic-Demo` header are strictly for the example. Both variants ship inside the reviewed app. A new implementation requires a compatible app build or a normal update through your approved distribution channel.

## Verify

From the root, run `npm run build:expo && npm run test:expo`. The build emits iOS and Android Hermes bundles and a Metro web export. Tests inspect the native bundles for reviewed code and the absence of fixture signing code, then exercise the real web export and API, including a connection failure. Use Expo Go for native interaction checks.
