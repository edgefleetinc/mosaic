# Contributing to Mosaic

Mosaic is an experimental project for Vite and Metro. Open an issue with a concrete use case or a small pull request against the [specification](docs/spec.md). Describe the expected result for both the selected user and an unaffected user. Include a failure or rollback case. Use synthetic examples and follow the [security policy](SECURITY.md) for sensitive reports.

If you use Mosaic commercially, please consider contributing improvements upstream. A regression test for a bug you hit, a fix for a bundler integration, or a clearer setup example helps other teams. Leave out proprietary code, customer data and credentials. Contributing is voluntary under the [MIT license](LICENSE).

Use Node.js 24, npm and Chrome. CI runs the following checks without service credentials.

```sh
npm ci
npm test
npm run preview:rollout -- examples/rollouts/canary.json
npm run build && npm run test:site
npm run build:dashboard && npm run test:dashboard
npm run build:tanstack && npm run test:tanstack
npm run build:expo && npm run test:expo
npx --no install-electron
npm run build:electron && npm run test:electron
```

Use `npm run dev` for the public site and `npm run demo:tanstack` for the private delivery fixture. Expo tests inspect exported Hermes bundles and exercise the web app. Follow the [Expo walkthrough](examples/expo/README.md) to verify native behavior. Electron tests launch a sandboxed desktop window on macOS CI. Keep all sample data synthetic. Check Markdown links, parse JSON examples and run `git diff --check` before submitting. Contributions are accepted under the [MIT license](LICENSE).

For the [loopback SQLite sample](dashboard/README.md#connect-an-app), set `MOSAIC_LOCAL_TOKEN` in the environment, run `npm run dashboard` and sign in with that token. The dev and preview sites link to the hosted dashboard. [Dashboard tests](test/dashboard.mjs) need both builds above. They run the Worker and its login store in Miniflare with a synthetic Edgecode relay and Google handoff in disposable browser profiles and the self-hosted app with a temporary database and local JWT issuer. Set `MOSAIC_TEST_BROWSER` to `firefox` or `webkit` to try an installed Playwright browser instead of Chrome.

Maintainers deploy [the Worker](site/entry.ts) and `site/dist` together to [mosaic.edgecode.dev](https://mosaic.edgecode.dev) using [site/wrangler.jsonc](site/wrangler.jsonc). Keep `run_worker_first` enabled to enforce sign-in. The `RELAY` service binding handles Edgecode email sign-in and registration. Set `MOSAIC_SESSION_KEY` as a Worker secret using 32 random bytes encoded as unpadded base64url. Never include the key in a client build. Rotating it invalidates hosted sessions and pending sign-ins.

Google sign-in uses the shared Edgecode site. Deploy the `GoogleLogin` SQLite Durable Object and private `MosaicLogin` entrypoint before enabling the site’s `MOSAIC_LOGIN` binding. Only that binding can grant sign-in. Never expose it as a public route. The sign-in page checks availability through `/auth/google` before offering Google. Email sign-in works independently. Keep the sign-in page’s origin-only referrer policy so the site can verify the form origin. Regenerate Worker types after binding changes with `npx wrangler types --config=site/wrangler.jsonc --include-runtime=false site/worker-configuration.d.ts`.

From a clean, reviewed checkout with deployment credentials, run `npm run build && npx wrangler deploy --config site/wrangler.jsonc`. Verify with `npm run test:site -- https://mosaic.edgecode.dev/` and `npm run test:dashboard -- https://mosaic.edgecode.dev/`. The live dashboard check stops at sign-in. Never upload `dashboard/dist`, SQLite files, local configuration or the example server builds. Keep session switchers and operator routes private.

Keep [the homepage headers](site/public/_headers) in the build. The `no-transform` directive prevents the CDN from injecting analytics into HTML. The playground has no telemetry endpoint and its content security policy disallows network connections from scripts.

## Future npm distribution

The workspace root is private to prevent accidental publication. Package names in the spec are proposals. Verify npm scope ownership before the first release. Publish only implemented packages under `packages/`.

1. Give each publishable package a unique name, SemVer version, MIT license, public repository URL and directory, explicit exports, and `publishConfig.access` set to `public`. Include its README and a copy of the license. Keep fixtures and internal tools private.
2. Allowlist distributable files. From each package, inspect `npm pack --dry-run --json`, then install the packed tarball in a clean consumer and exercise its documented imports. Reject unresolved workspace dependencies, credentials, private maps, tenant fixtures and unpublished dependencies.
3. Use a reviewed release from a protected ref. Configure [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for the exact repository and workflow, with provenance. Keep release permissions out of pull request jobs. Verify the public registry entry and provenance after publication.

Do not publish placeholder packages. The repository currently has no publishing workflow.
