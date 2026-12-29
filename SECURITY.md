# Security policy

Use [GitHub private vulnerability reporting](https://github.com/edgefleetinc/mosaic/security/advisories/new) to report a suspected vulnerability. Avoid public issues for security reports. Include a minimal synthetic example, affected revision, expected isolation and observed behavior. Remove credentials, real customer data and private artifacts.

There are no released versions yet. We welcome reports concerning the proposed trust boundaries, private tile delivery, account switching and telemetry redaction.

Mosaic tiles are trusted application code. Keep access control on the server and review tiles before deployment. The [private example](examples/tanstack/README.md) uses an unrestricted local profile switcher with synthetic data. Replace it with your own session and membership checks before deploying a host.

The base application must be safe for every user. Clients can force base-only mode. Recheck access for all business operations, even when an extra step appears mandatory in the UI. A recipient can read delivered JavaScript. Keep secrets and security decisions on the server.

Expo, Electron and the public site bundle all registered variants. Never use an alias or a rollout bucket as proof of identity. Verify JWTs with trusted issuer settings before reading the subject. Enforce current membership, revocation, release and explicit permissions server-side. Clear selections on account changes. Treat the offline preview's input lists, single-user rules, membership masks and small-population reports as sensitive.

The examples create disposable identities and allow local changes to synthetic grants. Never deploy their login, preview or operator routes, renderer control channel or browser issuer as authentication. Restrict Electron IPC to the trusted top-level frame, keep the sandbox and context isolation enabled and avoid exposing credentials or raw IPC in preload. Never execute JavaScript supplied by a selection response.

The [dashboard sandbox](dashboard/README.md) is for synthetic data only. The Worker uses encrypted, host-only, HTTP-only cookies for sign-in and never returns a relay token to page scripts. Protect the session key and keep the Worker in front of dashboard assets. Signing out leaves the sample history in the browser. Account-specific storage does not protect against someone with access to the browser profile. Reset the sample or clear site data on shared machines.

Mosaic limits hosted sessions to 24 hours. Email sign-in uses the Edgecode relay and checks the session there before serving the dashboard. Signing out revokes that session. If the relay is unavailable, Mosaic clears the cookies and reports that revocation could not be confirmed. Cookie expiry alone leaves the upstream session to expire under Edgecode’s policy.

Google sign-in uses Edgecode’s registered callback. The Edgecode site sends a freshly verified identity over a private service binding. The browser receives a one-time code valid for 60 seconds, bound to a verifier in a ten-minute Mosaic cookie. Keep invocation URL logging disabled. The login object stores an encrypted grant until redemption, then only a session expiry. Signing out revokes that Mosaic session independently of Edgecode and Signal. Signing out elsewhere does not end this session. Use **Sign out** in Mosaic on shared devices.

The local SQLite sample requires `MOSAIC_LOCAL_TOKEN`. Never proxy the sample to a network. Keep configured dashboards and operator tokens separate from application clients. Both viewer and operator credentials can read hotfix subjects, history and Signal references. The subjects file and SQLite database contain the eligible population. Limit read and write access to those files and backups, disable request logging of sensitive fields, and rotate credentials. Only forward authenticated selections after checking current membership. A rollout targeting rule is never an authorization policy.

Keep the Signal read token on the dashboard server. Limit it to the selected project and required read scopes. Measurement keys are visible to participating app clients and cannot prove identity, grant code or authorize changes. Treat client telemetry as untrusted and small-group aggregates as sensitive. Review the host SDK’s automatic request, user, breadcrumb and scope data before enabling reporting. Exclude JWTs, assignment data, inputs and results. Follow the [Signal setup guide](dashboard/README.md#signal).

Static hosting is appropriate only for intentionally public variants or the client assets of a private build. Never publish the server catalog, maps, source tree or assignment store. Keep tiles and their helpers outside public directories, automatic route discovery and arbitrary copy plugins. The compiler checks supported Vite imports and assets. Audit final deployment output independently, including any transforms or copies applied after the build.
