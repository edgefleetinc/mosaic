# Contributing to Mosaic

Mosaic is a public-variant prototype. Open an issue with a concrete use case or a small pull request against the [specification](docs/spec.md). Describe the expected result for both the selected user and an unaffected user. Include a failure or rollback case. Use synthetic examples and follow the [security policy](SECURITY.md) for sensitive reports.

Use Node.js 24 and run `npm ci`, `npm test` and `npm run build` for code changes. No service account is needed. Run `npm run test:site` with Chrome installed to exercise both workflows. CI verifies the public build. Maintainers deploy only `site/dist` to [mosaic.edgecode.dev](https://mosaic.edgecode.dev) using the dedicated Cloudflare Worker in [site/wrangler.jsonc](site/wrangler.jsonc). From a clean, reviewed checkout with deployment credentials, run `npm run build && npx wrangler deploy --config site/wrangler.jsonc`. Keep every example public and synthetic. Check Markdown links, parse any JSON examples and run `git diff --check` before submitting. Contributions are accepted under the [MIT license](LICENSE).

## Future npm distribution

The workspace root is private to prevent accidental publication. Package names in the spec are proposals. Verify npm scope ownership before the first release. Publish only implemented packages under `packages/`.

1. Give each publishable package a unique name, SemVer version, MIT license, public repository URL and directory, explicit exports, and `publishConfig.access` set to `public`. Include its README and a copy of the license. Keep fixtures and internal tools private.
2. Allowlist distributable files. From each package, inspect `npm pack --dry-run --json`, then install the packed tarball in a clean consumer and exercise its documented imports. Reject unresolved workspace dependencies, credentials, private maps, tenant fixtures and unpublished dependencies.
3. Use a reviewed release from a protected ref. Configure [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for the exact repository and workflow, with provenance. Keep release permissions out of pull request jobs. Verify the public registry entry and provenance after publication.

Do not publish placeholder packages. The repository currently has no publishing workflow.
