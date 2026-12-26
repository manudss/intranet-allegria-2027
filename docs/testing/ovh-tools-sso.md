# OVH tool SSO: isolated integration candidate

This change is an API-side candidate, not an installation. No tool flag is enabled by default. The existing durable OVH auth canary cannot use these tool endpoints. No old Render settings are needed. Keep the relevant flags off until the application checks below pass in a disposable environment.

## Access and database

`TeamToolAccess1792210000000` adds `public.team_tool_access` without granting access. Grant a tool only to an explicitly approved existing Alegria account. The account must also be active and bound to the exact issuer/subject pair in the production-managed profile. In strict production pass the pinned `PROD_RUNTIME_ROLE` to the migration runner. The migration verifies the role is distinct, retracts default writes and requires effective read-only access; verify it against the live resolved role before activation and apply grants through the reviewed administrative path. Review the new ledger and any bootstrap pins before scheduling migration; do not overwrite a seeded database or reuse an old migration plan.

## Nextcloud

- Enable the **OAuth Provider** plugin on the correct Neon Auth branch, independently of Better Auth. Verify the exact discovery issuer and the configured same-origin Alegria login and consent URLs (`/api/sso/team/login`, `/api/sso/team/consent`). Register one confidential Nextcloud client and its exact HTTPS `user_oidc` callback as reported by the installed version. Verify that discovery and the installed `user_oidc` version agree on PKCE S256, code exchange and token validation.
- Configure the API with `ALEGRIA_NEXTCLOUD_OIDC_ENABLED`, `ALEGRIA_NEXTCLOUD_OIDC_CLIENT_ID` and `ALEGRIA_NEXTCLOUD_OIDC_CALLBACK`. The Nextcloud client secret belongs in Nextcloud, not the browser or this API. Test from a browser already signed in to Alegria and from a signed-out browser; the current form only continues an existing session and tells a signed-out visitor to sign in to the intranet separately.
- The login and consent handlers check Alegria entitlement. The stock Nextcloud session does not call this API automatically. Before activation, the relying party must enforce the same policy even when the provider reuses sign-in or consent and does not call the Alegria pages. A compatible application-side adapter can use `POST /api/sso/team/entitlements/nextcloud` with a distinct `ALEGRIA_NEXTCLOUD_ACCESS_TOKEN` that never reaches the browser. Only the trusted adapter supplies `iss` and `sub`, from validated OIDC identity. Keep the adapter-to-API path private and fail closed on denial or unavailability. The API endpoint alone does not invalidate native sessions or tokens.
- With the installed app and real isolated provider, verify first and repeated sign-in, denial after access removal (existing web session, refresh and DAV as applicable), and an unentitled self-registration denied at the application. Verify binding to an existing Nextcloud account without duplicating it or losing shares/Collectives content. Keep and test an independent administrator recovery path. Do not change the DAV or guest policy implicitly.

## Jitsi

- Configure `ALEGRIA_JITSI_SSO_ENABLED`, `ALEGRIA_JITSI_DOMAIN`, `ALEGRIA_JITSI_JWT_SUBJECT`, `ALEGRIA_JITSI_APP_ID`, `ALEGRIA_JITSI_AUDIENCE` and `ALEGRIA_JITSI_APP_SECRET` only after checking the installed Jitsi/Prosody issuer, audience, subject/domain, room match and guest policy. The secret is server-side only and distinct from the Nextcloud credentials. Do not pass a Neon token to Jitsi.
- Same-origin `POST /api/sso/team/jitsi/rooms` allocates a new room and issues a token for that room for 90 seconds. An opt-in intranet route and launcher are included, with optional codes for a second entitled Alegria account. The token distinguishes room creator (moderator) from invited teammate (participant). That distinction requires the native `token_affiliation` plugin and no conflicting all-owner behavior. The registry image and its token and affiliation modules were checked in a fixture; actual browser roles, other legacy rooms and guest policy still require the installed stack. Verify the installed Jitsi stack with two browsers, real meeting/media, and denial without valid session and entitlement. The short lifetime limits new token use; it does not actively remove participants from a running meeting.

## Mailpit web

- Install a dedicated OIDC-aware gateway in front of the human mailbox on its own HTTPS host. Mailpit itself offers HTTP authentication, not a Neon integration. Register a separate confidential Neon OAuth client with exact `/oauth2/callback`, PKCE S256 and `openid profile email`. The API expects `ALEGRIA_MAILPIT_OIDC_ENABLED`, `ALEGRIA_MAILPIT_OIDC_CLIENT_ID`, `ALEGRIA_MAILPIT_OIDC_CALLBACK` and a private `ALEGRIA_MAILPIT_ACCESS_TOKEN` distinct from Nextcloud's. The client secret stays with the gateway.
- The gateway must verify the precise issuer, audience, signature, expiration and nonce (using UserInfo if required) and call `POST /api/sso/team/entitlements/mailpit` with the validated issuer and subject. Do not trust browser-supplied identity or put the bridge secret in browser cookies/JavaScript. Deny access when the gate is unavailable. A single-process isolated gateway and Caddy example are included, but no real gateway is installed or activated by this patch.
- Cover the whole browser-facing host, including static files, message previews/downloads, the web UI's API calls and the WebSocket upgrade. Both UI and API share Mailpit's HTTP listener; deny direct/unprotected access and ensure a separate existing machine route cannot bypass the web policy. Preserve the original Host when proxying. Leave SMTP and the private machine API with their existing routes and credentials. Document how the gateway treats an already-open WebSocket after revocation; a gate at connection establishment alone cannot evict active connections.
- On a disposable Mailpit instance, verify sign-in with an entitled user, denial without entitlement and after its removal, no anonymous API/attachment access, and live notification of a new test message. Verify the existing machine API and SMTP separately. `https://mailpit.axllent.org/docs/configuration/proxy/` and `https://mailpit.axllent.org/docs/configuration/http/` cover the HTTP listener and proxy requirements.

## Isolated adapter code

See [the adapter notes](../../deploy/ovh-tools-isolated/README.md) for the Mailpit gateway, Nextcloud policy connector and Jitsi frame launcher. These do not change any live configuration.

## Evidence

Run the API authentication suites and type check:

```sh
npx vitest run --config apps/api/vitest.config.mts apps/api/src/app/core/auth
npx tsc --noEmit -p apps/api/tsconfig.app.json
```

The local tests use a Nest loopback server with fictional identities and a provider fixture, plus a disposable PostgreSQL-compatible database for the migration and access query. They do not contact Neon, authorize production rollout, or verify native production session revocation. The separate gateway smoke can exercise disposable Mailpit and Caddy binaries; The adapter notes record native isolated Nextcloud and Prosody checks and what still requires an end-to-end test.
