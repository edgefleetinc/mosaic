<img src="assets/mosaic.svg" width="88" height="88" alt="Mosaic">

# Edgecode Mosaic

Give one customer a different view or workflow while everyone else keeps the standard application. Mosaic is an open-source Vite plugin prototype for **per-user and per-organization code overrides** in a shared deployment.

[Try the live demo](https://edgefleetinc.github.io/mosaic/) · [Plugin guide](packages/mosaic/README.md) · [Specification](docs/spec.md)

**Prototype for public variants.** One build contains every registered implementation and selector. Use synthetic or public examples only. The package is available in this workspace and has not been published to npm.

## Run locally

Use Node.js 24 and npm from a clean checkout.

```sh
npm ci
npm test
npm run dev
```

Run `npm run build` and `npm run preview` to try the production bundle. Switch between Default, Organization and User to see the same imports resolve to different outputs.

## One import, two experiences

A team wants to display family names first for one account. The developer adds a sibling file that replaces a single export.

```ts
// contacts/format.ts
export function displayName(first: string, last: string) {
  return first + " " + last
}

// contacts/format.user.u7.ts
export function displayName(first: string, last: string) {
  return last + ", " + first
}
```

The application keeps importing from `./contacts/format`. The host supplies the synthetic selector `u7` through the plugin context. That account sees **Lovelace, Ada**. Everyone else sees **Ada Lovelace**. The other exports stay available.

Each customization is a **tile**. A tile can replace a function or React component. Wrapping and named slots are planned. Tiles run with application privileges and must go through the same review as the host code.

## Roadmap

Next, prove that two concurrent TanStack Start requests stay isolated through server rendering and hydration. Then verify private delivery, diagnosis and rollback before shipping the first release. Electron, Expo, Swift and Kotlin are future targets.

- [Product and engineering specification](docs/spec.md) covers resolution, runtime isolation and acceptance criteria.
- [Edgecode Signal integration](docs/signal.md) describes the planned mapped stack and trace workflow. The prototype records function failures with tile and revision tags. Self-hosters can run without a Signal account.
- [Contributing](CONTRIBUTING.md) explains how to review the design and prepare future npm packages.
- [Security](SECURITY.md) explains how to report a vulnerability privately.

## License

[MIT](LICENSE). You can use, modify, self-host and redistribute Mosaic commercially. The license does not grant trademark rights or imply endorsement.

<img src="assets/edgefleet.png" width="28" alt=""> An [EdgeFleet](https://github.com/edgefleetinc) project · [Edgecode](https://edgecode.dev)
