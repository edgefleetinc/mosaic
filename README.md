<img src="assets/mosaic.svg" width="88" height="88" alt="Mosaic">

# Edgecode Mosaic

Change one function for a single signed-in user, a canary group or one side of an A/B test. **Mosaic compiles reviewed TypeScript overrides with Vite or Metro.** Your app keeps its imports. Your server chooses who gets each change.

[Rollout dashboard](https://mosaic.edgecode.dev/dashboard/) · [Signal performance](https://mosaic.edgecode.dev/dashboard/#signal) · [Targeted hotfix](https://mosaic.edgecode.dev/#demo) · [Canary editor](https://mosaic.edgecode.dev/?example=canary#demo) · [A/B test](https://mosaic.edgecode.dev/?example=ab#demo) · [Plugin guide](packages/mosaic/README.md)

**Experimental and MIT licensed.** The package is available in this workspace. It has no npm release yet.

## Run locally

Use Node.js 24 and npm. The animated examples run entirely in your browser without an account. Only the dashboard requires sign-in.

```sh
git clone https://github.com/edgefleetinc/mosaic.git
cd mosaic
npm ci
npm run dev
```

| Try it | From the repository root |
| --- | --- |
| [Manage assignments with the SQLite dashboard](dashboard/README.md#connect-an-app) | Set `MOSAIC_LOCAL_TOKEN` in your environment, then run `npm run dashboard` |
| [Preview two changes for 10% of accounts](examples/rollouts/README.md#preview-a-plan) | `npm run preview:rollout -- examples/rollouts/canary.json` |
| [Expo Go on an iOS simulator or Android emulator](examples/expo/README.md) | `npm run demo:expo` |
| [Expo web export and local API](examples/expo/README.md) | `npm run demo:expo:web` |
| [Sandboxed Electron window](examples/electron/README.md) | `npm run demo:electron` |
| [Private modules with TanStack Start and Node](examples/tanstack/README.md) | `npm run demo:tanstack` |

## Recover one workspace

Watch the [targeted hotfix](https://mosaic.edgecode.dev/#demo). Maya opens her last file without reading a damaged tab list. Leo still opens all three tabs. Both use the same build. The example continues automatically through a canary and an A/B test.

1. Choose **Try it yourself** and **Targeted hotfix**. Reduced motion opens the manual controls directly. Type a draft in Leo’s session.
2. To reproduce the original issue, choose **Roll back**. Maya’s call to [`restoreTabs`](examples/rollouts/restore.ts) produces a local Signal event.
3. Choose **Apply fix for Maya**. The server verifies the access token, matches its `sub` to the hotfix rule and grants just `t_17`. Maya opens the last file. The damaged list remains available for recovery. Leo keeps his three tabs and draft.

This is the entire [override](examples/rollouts/restore.user.s1.ts). The filename uses a project-local alias. The actual user ID stays in the server rule.

```ts
// restore.user.s1.ts
import type { Workspace } from './restore'

export function restoreTabs(workspace: Workspace): string[] {
  return [workspace.lastFile]
}
```

At the call site, keep `import { restoreTabs } from './restore'`. Other exports, including `workspaceTitle`, retain their original implementations.

## Decide how much changes

In **Canary**, both accounts start with healthy workspaces. Choose `restoreTabs()` to open just the last file, `loadExtensions()` to start without extensions, or both. Choose any whole percentage from 0 to 100. The preview shows who would join, switch code or return to base. **Apply preview** changes the two live sessions. **Discard** leaves them alone.

At 1%, Maya qualifies and Leo stays on base. At 10%, Leo joins her. Stable buckets preserve earlier participants as you expand. Actual account counts vary with the input population. Copy the plan and [check it locally](examples/rollouts/README.md#preview-a-plan) before storing it in your own application.

In **A/B test**, compare the file reads for restoring every tab versus only the last file. Sign in again to check that fresh tokens keep each account in its original group. Use your own exposure and outcome data to evaluate an experiment.

## Manage overlapping rollouts

Open the [dashboard](https://mosaic.edgecode.dev/dashboard/) and choose **Continue with Google** or enter your Edgecode email and password. You can also create an Edgecode account there. The sandbox keeps your sample changes in this browser. In **Last file on startup**, try 50% and enable `loadExtensions()`. The pilot reaches 53 of 100 sample accounts. Combined reach rises from 61 to 78. The dashboard also flags 21 accounts in the A/B control group that would receive the tested code. Inspect one account, review the changes and restore a prior revision without disturbing the other rollouts.

## Measure a rollout with Signal

Open [Signal performance](https://mosaic.edgecode.dev/dashboard/#signal) and select **Skip extension loading**. In the 24-hour sample, the override lowers p95 from 116 ms to 35 ms while the failure rate rises from 0.38% to 1.32%. Check the failures before expanding the experiment. For **Last file on startup**, compare the 25% publication at v4 with the 10% publication at v6. Each keeps its own observations.

Choose **Run 100 startups** to execute your current sandbox rollouts against synthetic workspaces in the browser. Four failed tab restores in the initial setup explain why only 96 startups reach extension loading. Publish a different percentage or function and run it again. The sandbox sends no telemetry.

[Connect your app to Signal](dashboard/README.md#signal) to see sampled calls, failures and latency from your own release. The self-hosted dashboard uses verified JWT selections, versioned SQLite history and separate operator and viewer roles. Signal access is read-only.

## Choose how to deliver the code

| Delivery | Supported here | What the client receives |
| --- | --- | --- |
| Prebundled | Vite, Expo with Metro, Electron renderer | All registered public variants. A short-lived selection activates specific IDs and revisions. |
| Private | Vite, Node and TanStack Start | The base app plus only the authorized modules. The server rechecks the session and assignment for every download. |

An override is called a **tile**. One tile can replace several named exports together. Use separate tiles to control them independently. Private tiles can also wrap the next implementation or add UI at an explicit slot. The [TanStack walkthrough](examples/tanstack/README.md) covers a packing workflow with team defaults, a per-user cold-packing check and a matching server-side export.

Activating or revoking **already built** code takes effect on the next selection refresh. Shipping a new implementation still requires a build. A recipient can inspect delivered code. Keep secrets, permissions and business enforcement on the server.

## Integrate and verify

- [Connect a JWT issuer and preview rollouts](examples/rollouts/README.md). The examples use disposable keys, synthetic accounts and in-memory controls. Replace them before deployment.
- [Configure bundlers, session lifecycle and private delivery](packages/mosaic/README.md).
- [Attach Edgecode Signal](docs/signal.md). The demo records events locally. A hosted project is optional.
- [Run the test matrix](CONTRIBUTING.md) or read the [specification](docs/spec.md), including Swift and Kotlin feasibility.
- [Report a vulnerability privately](SECURITY.md).

## License

[MIT](LICENSE). You can use, modify, self-host and redistribute Mosaic commercially. The license does not grant trademark rights or imply endorsement.

If your team uses Mosaic commercially, please [contribute a fix, test or improvement upstream](CONTRIBUTING.md). Contributions are voluntary. You can keep your application code and private overrides to yourself.

<img src="assets/edgefleet.png" width="28" alt=""> An [EdgeFleet](https://github.com/edgefleetinc) project · [Edgecode](https://edgecode.dev)
