# Private delivery with TanStack Start

A warehouse ships orders by order number. The dispatch team needs the next pickup first. One packer handles chilled food and needs 25 extra minutes per cold shipment. Change the order, keep the dispatch team's labels, and require a gel-pack check only for that packer.

## Run it

Use Node.js 24. From the repository root, run

```sh
npm ci
npm run demo:tanstack
```

Open [127.0.0.1:3100](http://127.0.0.1:3100/). Change the port with `PORT=3101 npm run demo:tanstack`. This runs production client and server builds on loopback. Stop with Ctrl+C. Rebuild after editing a tile. Private mode disables Vite's development server because it can serve source files directly.

This is a local fixture. Anyone who can reach the example can choose any synthetic desk. Keep its profile switcher and in-memory sessions out of production.

## Watch a single build serve three desks

In DevTools, open **Network**, disable **Preserve log**, and filter by `/_mosaic/`. Use the buttons above the queue. Each switch replaces the synthetic session and loads a fresh document.

| Desk | First order | Private JavaScript | What to try |
| --- | --- | ---: | --- |
| Standard | Olive oil · #301 | 0 files | Pack it. Coffee beans are next by order number. |
| Dispatch team | Coffee beans · pickup in 17 min | 2 files | Check the pickup labels and the carrier-label reminder. |
| Cold packing | Fresh pasta · pickup in 30 min | 4 files | Try packing it before checking the box. Confirm gel packs, then pack it. Coffee beans come next and the extra check disappears. |

The packer needs to start in **5 minutes** (30 − 25), ahead of the 17-minute pickup. The **What code loaded?** panel reads `getMosaicTiles()` from the actual selection. It lists lower layers first. The two manifest reads are intentional. The browser confirms that the session still authorizes the same selection after all modules arrive.

**Export the remaining queue.** Click **Export CSV** before and after packing an order. The [TanStack server function](src/shipping/queue.ts) receives the IDs to exclude and recomputes the ranking and instructions on the server. The export follows the same priority as the screen. The [Start configuration](src/start.ts) sends the current selection with each server function request. For a stale private selection the server returns 409 before running the function. You can try switching desks in another tab, then exporting from the original private desk.

**Make a change.** In [packing.ts](src/shipping/packing.ts), reduce the allowance from 25 to 10. Bump the user tile's revision in [vite.config.ts](vite.config.ts), then restart the demo. Now coffee goes first because 17 is less than 20. The other desks keep their original order. Restore 25 before running the fixture tests.

## Follow the implementation

1. [Vite registration](vite.config.ts) explicitly lists private tiles. Keep them outside the route tree and public assets. [tsconfig.json](tsconfig.json) includes the virtual module types.
2. [The base module](src/shipping/orders.tsx) exports `rank`, `instructions` and `Status`. The [route](src/routes/index.tsx) and [queue](src/shipping/queue.ts) import from the base path. The route declares a general packing slot and a chilled-only slot.
3. [The dispatch team](src/shipping/orders.org.depot.tsx) replaces all three exports. [The packer](src/shipping/orders.user.cold.tsx) calls the next lower implementation and adjusts the result. Omitting `Status` inherits the team's component. The [helper](src/shipping/packing.ts) travels inside the packer's module.
4. The [team note](src/shipping/notes.org.depot.append.tsx) and [cold check](src/shipping/notes.user.cold.append.tsx) append React components. The checkbox uses native form validation. The base application still owns submission and queue state.
5. [The server](src/server.ts) checks the session on each private request. [The root](src/routes/__root.tsx) renders `<MosaicHead />`. [The client](src/client.tsx) loads the selected modules before React hydration. [Diagnostics](src/diagnostics.ts) print sanitized events locally.
6. [The Node adapter](serve.mjs) exposes only `dist/client` as static assets. The server build contains all tile factories and source bytes. Keep it private.

## Check access from a terminal

Leave the demo running on its default port. In another terminal, obtain one session, read its manifest, then repeat the same request without the cookie.

```sh
origin=http://127.0.0.1:3100
jar=$(mktemp)
curl -fsS -c "$jar" -H "Origin: $origin" -d profile=operator "$origin/session"
snapshot=$(curl -fsS -b "$jar" -H 'Accept: text/html' "$origin/" |
  sed -n 's/.*name="mosaic-snapshot" content="\([a-f0-9]*\)".*/\1/p')
manifest="$origin/_mosaic/$snapshot/manifest.json"
curl -fsS -b "$jar" "$manifest" | node -p 'JSON.parse(require("node:fs").readFileSync(0, "utf8")).tiles.map(t => t.id)'
curl -sS -o /dev/null -w "%{http_code}\n" "$manifest"
rm "$jar"
```

Expect `t_01, t_03, t_02, t_04` for the session and **404** without it. No selector or assignment is accepted from the URL. Run `npm run build:tanstack && npm run test:tanstack` with Chrome installed to verify concurrent SSR, denied copies, a session change during a download, missing modules, incompatible releases and React recovery.

## Move it into an application

Follow the [plugin guide](../../packages/mosaic/README.md#private-delivery) for the host contract. Replace the entire `/session` route with your own authentication and permission checks. Scope authorization to the active project, environment, account and organization. This example grants both team tiles whenever it grants the packer's wrapper because that wrapper expects a pickup-time ranking.

Use HTTPS, secure same-origin session cookies, a new document on account changes, and a release ID shared by the server and browser. Route `/_mosaic/*` to the wrapped server. Bypass CDNs, service workers and prerendering for personalized responses. Keep fulfillment policy and order authorization on the server. A client checkbox can improve the workflow, but a user can bypass it.
