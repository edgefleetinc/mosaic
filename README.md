<img src="assets/mosaic.svg" width="88" height="88" alt="Mosaic">

# Edgecode Mosaic

Give one customer a different view or workflow while everyone else keeps the standard application. Mosaic is an open-source Vite plugin prototype for **per-user and per-organization code overrides** in a shared deployment.

[Try the live demo](https://mosaic.edgecode.dev/) · [Plugin guide](packages/mosaic/README.md) · [Specification](docs/spec.md)

**Prototype for public variants.** One build contains every registered implementation and selector. Use synthetic or public examples only. The package is available in this workspace and has not been published to npm.

## Run locally

Use Node.js 24 and npm from a clean checkout.

```sh
npm ci
npm test
npm run dev
```

Run `npm run build` and `npm run preview` to try the production bundle. Run `npm run test:site` with Chrome installed to exercise both workflows.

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

Each customization is a **tile**. A tile can replace a function or React component. Tiles run with application privileges and must go through the same review as the host code.

## Roadmap

Next, prove that two concurrent TanStack Start requests stay isolated through server rendering and hydration. Then verify private delivery, diagnosis and rollback before shipping the first release. Electron, Expo, Swift and Kotlin are future targets.

- [Product and engineering specification](docs/spec.md) covers resolution, runtime isolation and acceptance criteria.
- [Edgecode Signal integration](docs/signal.md) describes the planned mapped stack and trace workflow. The prototype records function failures with tile and revision tags. Self-hosters can run without a Signal account.
- [Contributing](CONTRIBUTING.md) explains how to review the design and prepare future npm packages.
- [Security](SECURITY.md) explains how to report a vulnerability privately.

## License

[MIT](LICENSE). You can use, modify, self-host and redistribute Mosaic commercially. The license does not grant trademark rights or imply endorsement.

<img src="assets/edgefleet.png" width="28" alt=""> An [EdgeFleet](https://github.com/edgefleetinc) project · [Edgecode](https://edgecode.dev)
