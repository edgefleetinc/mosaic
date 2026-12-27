<img src="assets/mosaic.svg" width="88" height="88" alt="Mosaic">

# Edgecode Mosaic

Give one customer a different view or workflow while everyone else keeps the standard application. Mosaic is an open-source Vite plugin prototype for **per-user and per-organization code overrides** in a shared deployment.

[Try the live demo](https://mosaic.edgecode.dev/) · [Run TanStack Start](examples/tanstack/README.md) · [Plugin guide](packages/mosaic/README.md) · [Specification](docs/spec.md)

**Experimental.** Each customization is a **tile**. A tile can replace a function or React component, delegate to the next implementation, or add UI at a slot. Tiles run with application privileges and need the same review as host code. The package lives in this workspace and has no npm release.

## Run locally

Use Node.js 24 and npm.

```sh
git clone https://github.com/edgefleetinc/mosaic.git
cd mosaic
npm ci
npm run demo:tanstack
```

Open [127.0.0.1:3100](http://127.0.0.1:3100/) and switch packing desks. The production build runs locally with synthetic sessions. Use `npm run dev` to work on the two public examples.

## Deliver a workflow to one packer

The [TanStack Start example](examples/tanstack/README.md) serves one React application from Node. The server checks the session and active assignment for every personalized document, manifest and private module. In DevTools, filter Network by `/_mosaic/` and watch the files change.

| Desk | First order | Code delivered in addition to the base |
| --- | --- | --- |
| Standard | Olive oil · #301 | None |
| Dispatch team | Coffee beans · pickup in 17 min | 2 modules replace the ranking, instructions and labels, and add a packing reminder |
| Cold packing | Fresh pasta · pickup in 30 min | 2 more modules wrap the ranking and instructions, and require a gel-pack check |

Allow 25 minutes for insulated packaging and the pasta must start in 5 minutes. The packer keeps the team's pickup labels. The [user tile](examples/tanstack/src/shipping/orders.user.cold.tsx) delegates through `mosaic:original`.

```ts
const next = original<typeof import('./orders')>()

export function rank(order: Order) {
  return next.rank(order) - coldPacking(order.chilled).minutes
}
```

Try packing the pasta without checking the box. Then confirm the gel packs, pack the order, and see the extra step disappear. **Export CSV** runs a [TanStack server function](examples/tanstack/src/shipping/queue.ts) that recomputes the remaining queue with the same rules. Follow the [walkthrough](examples/tanstack/README.md) to change the rule, inspect a manifest and verify access denial from a second session.

The example profile switcher is for local use only. [Connect your own authentication and grants](packages/mosaic/README.md#private-delivery) before deploying a host. Keep the server build private. Authorized recipients can inspect downloaded code. Keep secrets, authorization and business enforcement on the server.

## Change the order of a support queue

An inbox sorts tickets by age. A support team needs the shortest response deadline first. Its on-call engineer also wants production outages to jump the queue.

| View | Ranking implementation | Badge implementation | First ticket |
| --- | --- | --- | --- |
| Default | [Oldest first](site/src/examples/queue.tsx) | Time open | Invoice export is empty |
| Support team | [Deadline first](site/src/examples/queue.org.o2.tsx) | Time remaining | Login link expired |
| On call | [Outages first](site/src/examples/queue.user.u7.tsx) | Inherited from team | Checkout is down |

The same application imports `rank` and `Status` from `./queue` for every profile. Only the ranking function changes for the on-call engineer.

```ts
// queue.user.u7.tsx
import type { Ticket } from './queue'

export function rank(t: Ticket) {
  return t.outage ? -Infinity : t.dueIn
}
```

The [second example](site/src/examples/followUp.tsx) prioritizes sales follow-ups by time since contact, deal size, or renewal status. Try changing the profile after clearing a row. The remaining tasks are reordered without losing your progress.

These two examples use `publicTiles`. Everyone receives all variants and selector aliases.

## Verify the build

Run `npm test` for the compiler, request isolation, delivery and local Signal recording tests. With Chrome installed, run `npm run build && npm run test:site` for the public workflows and `npm run build:tanstack && npm run test:tanstack` for production SSR, hydration, switching accounts and recovery.

## Roadmap

The prototype builds all eligible modules together. Assignment changes use the existing build. Next steps include mapped Signal occurrences, audited assignment changes and rollback. Electron, Expo, Swift and Kotlin are future targets.

- [Product and engineering specification](docs/spec.md) covers resolution, runtime isolation and acceptance criteria.
- [Edgecode Signal integration](docs/signal.md) covers optional failure events, recording tests and the planned stack and trace workflow. Self-hosters can run without a Signal account.
- [Contributing](CONTRIBUTING.md) explains how to review the design and prepare future npm packages.
- [Security](SECURITY.md) explains how to report a vulnerability privately.

## License

[MIT](LICENSE). You can use, modify, self-host and redistribute Mosaic commercially. The license does not grant trademark rights or imply endorsement.

<img src="assets/edgefleet.png" width="28" alt=""> An [EdgeFleet](https://github.com/edgefleetinc) project · [Edgecode](https://edgecode.dev)
