import * as oidc from 'openid-client';
import { SignJWT } from 'jose';

const verified = new WeakSet();
const grants = Object.freeze({ cloud: 'cloud.access', visio: 'visio.organize', mailpit: 'mailpit.read' });
const fail = (ok, message) => { if (!ok) throw new Error(message); };
const https = (value) => {
  const url = new URL(value);
  fail(url.protocol === 'https:' && !url.username && !url.password && !url.hash, 'Expected an HTTPS URL');
  return url;
};
const sameCallback = (current, expected) =>
  current.origin === expected.origin && current.pathname === expected.pathname;

/** Client core for a disposable rehearsal; configuration is supplied by the deployment, never by a request. */
export async function makeOidcClient({ issuer, clientId, secret, callback, resource }) {
  const issuerUrl = https(issuer);
  const callbackUrl = https(callback);
  const resourceUrl = resource ? https(resource) : null;
  fail(!issuerUrl.search && !callbackUrl.search && !resourceUrl?.search, 'Unexpected URL query');
  fail(typeof clientId === 'string' && clientId.length > 0, 'Missing client ID');
  fail(typeof secret === 'string' && secret.length > 0, 'Missing client secret');
  const discovery = https(`${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`);
  const config = await oidc.discovery(discovery, clientId, { client_secret: secret }, oidc.ClientSecretBasic(secret));
  const metadata = config.serverMetadata();
  fail(metadata.issuer === issuer, 'Unexpected issuer');
  for (const field of ['authorization_endpoint', 'token_endpoint', 'jwks_uri', 'userinfo_endpoint']) https(metadata[field]);
  fail(metadata.code_challenge_methods_supported?.includes('S256'), 'S256 PKCE not available');
  fail(metadata.token_endpoint_auth_methods_supported?.includes('client_secret_basic'), 'Unexpected client authentication');
  oidc.enableNonRepudiationChecks(config);
  config.timeout = 8;

  return Object.freeze({
    async start() {
      const transaction = {
        verifier: oidc.randomPKCECodeVerifier(), state: oidc.randomState(), nonce: oidc.randomNonce(),
        deadline: Date.now() + 180000, consumed: false,
      };
      const url = oidc.buildAuthorizationUrl(config, {
        redirect_uri: callbackUrl.href, scope: 'openid', state: transaction.state, nonce: transaction.nonce,
        code_challenge_method: 'S256', code_challenge: await oidc.calculatePKCECodeChallenge(transaction.verifier),
        ...(resourceUrl ? { resource: resourceUrl.href } : {}),
      });
      // Store transaction server-side, scoped to the browser and this tool; never accept it from a request body.
      return { url, transaction };
    },
    async finish(url, transaction) {
      fail(transaction && !transaction.consumed && transaction.deadline > Date.now(), 'Missing or expired sign-in');
      transaction.consumed = true;
      const current = https(url);
      fail(sameCallback(current, callbackUrl), 'Wrong callback');
      const tokens = await oidc.authorizationCodeGrant(config, current, {
        expectedNonce: transaction.nonce, expectedState: transaction.state, pkceCodeVerifier: transaction.verifier,
      }, resourceUrl ? { resource: resourceUrl.href } : undefined);
      const claims = tokens.claims();
      fail(claims?.iss === issuer && typeof claims?.sub === 'string' && claims.sub.length > 0, 'Invalid team identity');
      const userInfo = await oidc.fetchUserInfo(config, tokens.access_token, claims.sub);
      fail(userInfo.sub === claims.sub, 'Inconsistent userinfo');
      const principal = Object.freeze({ issuer, sub: claims.sub });
      verified.add(principal);
      return principal;
    },
  });
}

/** No authorization from OAuth consent, email, an ID token role, or a cached positive decision. */
export async function checkAccess({ principal, tool, authorizeStaff, room }) {
  if (!principal || !verified.has(principal) || !Object.hasOwn(grants, tool) || typeof authorizeStaff !== 'function') return false;
  if (tool === 'visio' && room !== undefined && (typeof room !== 'string' || !/^[a-z][a-z0-9-]{7,63}$/.test(room))) return false;
  if (tool !== 'visio' && room !== undefined) return false;
  const request = { issuer: principal.issuer, sub: principal.sub, grant: grants[tool], ...(room ? { room } : {}) };
  try {
    const record = await authorizeStaff(Object.freeze(request));
    return record?.allowed === true && record?.active === true && record?.realm === 'staff' &&
      record.issuer === request.issuer && record.sub === request.sub && record.grant === request.grant &&
      record.room === request.room;
  } catch {
    return false;
  }
}

/** Mint a token interpretable by Jitsi, not a Neon credential. Room binding is mandatory. */
export async function issueJitsiOrganizerToken({ principal, authorizeStaff, room, domain, appId, audience, key }) {
  fail(typeof domain === 'string' && /^[a-z0-9][a-z0-9.-]+\.[a-z]{2,}$/.test(domain), 'Invalid meeting host');
  fail(typeof appId === 'string' && appId && typeof audience === 'string' && audience, 'Missing Jitsi issuer/audience');
  fail(key instanceof Uint8Array && key.length >= 32, 'Jitsi signing key is absent');
  fail(typeof room === 'string' && /^[a-z][a-z0-9-]{7,63}$/.test(room), 'Room must be explicit and limited');
  fail(await checkAccess({ principal, tool: 'visio', authorizeStaff, room }), 'Meeting access denied');
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ room })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(appId).setAudience(audience).setSubject(domain)
    .setIssuedAt(now).setNotBefore(now - 2).setExpirationTime(now + 90).sign(key);
}
