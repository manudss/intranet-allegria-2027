# Isolated OVH tool adapters

Nothing in this directory is referenced by a deployment workflow. Use only disposable listeners, fake users and dedicated credentials. Do not reuse Render settings. API prerequisites and per-app acceptance checks are in `docs/testing/ovh-tools-sso.md`.

## Mailpit

`mailpit/run.mjs` starts a single-process authentication service on loopback. It requires `ALEGRIA_TOOLS_ISOLATED=true` and six arguments in order: browser origin, exact issuer, intranet origin, client ID, private file containing the OAuth client secret, private file containing the Mailpit entitlement bearer. It uses the `openid-client` PKCE/state/nonce and signature checks, verifies UserInfo against the same subject, and passes no OAuth credential to Mailpit itself. Session and transaction stores are volatile and bounded; a restart logs out those users. Each HTTP request and each WebSocket handshake at the browser gateway rechecks entitlement; an already established WebSocket is not actively stopped by policy withdrawal.

The Caddy example protects the browser host, keeping the authentication and private health routes distinct. Its only upstream is an isolated native HTTP instance. It does not change any production route or Mailpit config. Do not remove existing native HTTP credentials for a shared live instance; configure a compatible private upstream path and verify that machine consumers retain all existing constraints. Keep both upstreams inaccessible externally. Check access logs and proxy logs for OAuth callbacks and avoid retaining query tokens. SMTP is separate and never routes through the browser gate.

## Nextcloud

`nextcloud/Admission.php` is an application-side policy connector, not an installable Nextcloud app. In the exact installed version of `user_oidc`, invoke `allowsClaims` on the verified ID-token claims **after** signature/issuer/audience/nonce checks and **before** provisioning or authenticating the Nextcloud user. The upstream `TokenObtainedEvent` is too early. Wire transport with the Nextcloud HTTP client, TLS verification, redirects disabled, response cap, small timeouts and no retries or logging of principal/credentials. Validate applying this hook on a disposable copy against the installed version rather than patching production in place.

On successful native login only, persist the verified issuer and subject alongside the resolved native UID in trusted app session state. Call `allowsBoundSession` for OIDC-backed requests using the current native UID and that trusted record. This method never maps accounts, accepts asserted browser identities or alters the existing session. Test pre-existing shares and Collectives access, revoke a logged-in test account, and confirm that any app-password/DAV behavior is covered by the desired policy before use. Preserve an explicit administrator recovery route. The framework hook, persistent mapping, enforcement coverage and native app tests are not included in this isolated connector.

## Jitsi

Host the files in `jitsi/` on the isolated **Jitsi** origin under `/alegria-launcher/` and provide `origin.mjs` with the exact attested intranet origin. The intranet can serve `launch.mjs` from its own origin and call `mountJitsiRoom` after a user click. The frame is separate and passes the room and Jitsi credential through a message scoped to the exact origin and frame; it loads Jitsi's own SDK locally on the Jitsi origin. No SDK script from the visio host runs in the intranet origin. Configure `frame-ancestors` for the exact intranet, explicit frame/media permissions, and do not expose JWTs in access logs. The same-origin launcher is not linked into the current intranet navigation. Test on deployed versions, including whether headers allow embedding, native WebRTC, invitations and moderator behavior. The SDK fixture does not prove those behaviors.

## Run locally

`npm ci` then `npm test` from this directory uses a self-signed loopback fixture with fictional claims, and the Jitsi launcher test with a stub SDK. `php nextcloud/test.php` verifies the Nextcloud decision and exact account binding using a fake transport. No live provider or real credentials are read by these tests.

For the optional native Mailpit loopback smoke, run `node test/smoke-mailpit.mjs /absolute/path/to/caddy /absolute/path/to/mailpit`. It uses a fake OIDC connector plus a real Caddy and Mailpit, with all ports on loopback, a temporary database and no egress. It checks native UI, API and WebSocket access, policy withdrawal on new requests, a separate SMTP greeting and direct private API. The OIDC/JWKS part is covered separately with the TLS fixture.
