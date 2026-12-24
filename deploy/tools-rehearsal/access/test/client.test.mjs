import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:https';
import { readFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { SignJWT, exportJWK, generateKeyPair, jwtVerify } from 'jose';
import { makeOidcClient, checkAccess, issueJitsiOrganizerToken } from '../client.mjs';
import { createGate } from '../gate.mjs';
import { makeStaffAuthorizer } from '../entitlements.mjs';

const id = 'fictional-suite-client';
const secret = 'fictional-only-client-key';
const callback = 'https://mailpit.suite-rehearsal.invalid/auth/callback';
const resource = 'https://mailpit.suite-rehearsal.invalid/';
const room = 'alegria-dry-run-room';
const entitlementSecret = 'fictional-server-to-server-bearer-only';

async function fixture(t) {
  const keys = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: 'rehearsal-issuer', alg: 'RS256', use: 'sig' };
  const f = { subject: 'staff-001', issuer: '', recorded: [], mismatch: false, role: 'staff' };
  const server = createServer({ cert: readFileSync(process.env.SUITE_FIXTURE_CERT), key: readFileSync(process.env.SUITE_FIXTURE_KEY) }, async (req, res) => {
    const send = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
    try {
      const endpoint = new URL(req.url, f.issuer).pathname;
      if (f.gate && (endpoint.startsWith('/auth/') || endpoint === '/internal/authorize')) return f.gate(req, res);
      if (endpoint === '/api/sso/team/entitlements/mailpit') {
        assert.equal(req.method, 'POST');
        assert.equal(req.headers.authorization, `Bearer ${entitlementSecret}`);
        let raw = '';
        for await (const chunk of req) raw += chunk;
        assert.deepEqual(JSON.parse(raw), { iss: f.issuer, sub: f.subject });
        f.recorded.push('entitlement:mailpit');
        return send(200, { allowed: f.admissionAllowed === true });
      }
      if (endpoint === '/team/.well-known/openid-configuration') {
        return send(200, {
          issuer: f.wrongIssuer ? f.issuer + '-other' : f.issuer,
          authorization_endpoint: `${f.issuer}/authorize`, token_endpoint: `${f.issuer}/token`,
          userinfo_endpoint: `${f.issuer}/userinfo`, jwks_uri: `${f.issuer}/jwks`,
          scopes_supported: ['openid'], id_token_signing_alg_values_supported: ['RS256'],
          code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['client_secret_basic'],
          response_types_supported: ['code'], subject_types_supported: ['public'],
        });
      }
      if (endpoint === '/team/jwks') return send(200, { keys: [jwk] });
      if (endpoint === '/team/token') {
        assert.match(req.headers.authorization, /^Basic [A-Za-z0-9+/=]+$/);
        const credentials = Buffer.from(req.headers.authorization.slice(6), 'base64').toString('utf8');
        assert.deepEqual(credentials.split(':').map(decodeURIComponent), [id, secret]);
        let raw = '';
        for await (const chunk of req) raw += chunk;
        const post = new URLSearchParams(raw);
        assert.equal(post.get('grant_type'), 'authorization_code');
        assert.equal(post.get('resource'), resource);
        assert.equal(post.get('redirect_uri'), f.expectedRedirect ?? callback);
        assert.equal(post.get('code'), 'fictional-code-once');
        assert.equal(createHash('sha256').update(post.get('code_verifier')).digest('base64url'), f.challenge);
        f.recorded.push('token');
        const jwt = await new SignJWT({ nonce: f.nonce }).setProtectedHeader({ alg: 'RS256', kid: jwk.kid })
          .setIssuer(f.issuer).setSubject(f.subject).setAudience(id).setIssuedAt().setExpirationTime('4m').sign(keys.privateKey);
        return send(200, { token_type: 'Bearer', access_token: 'fictional-access-token', id_token: jwt });
      }
      if (endpoint === '/team/userinfo') {
        assert.equal(req.headers.authorization, 'Bearer fictional-access-token');
        f.recorded.push('userinfo');
        return send(200, { sub: f.mismatch ? 'someone-else' : f.subject });
      }
      send(404, { error: 'unknown' });
    } catch (error) {
      f.error = error;
      send(400, { error: 'invalid_request' });
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  f.issuer = `https://127.0.0.1:${server.address().port}/team`;
  f.setup = () => makeOidcClient({ issuer: f.issuer, clientId: id, secret, callback, resource });
  f.begin = async () => {
    const client = await f.setup();
    const { url, transaction } = await client.start();
    assert.equal(url.searchParams.get('resource'), resource);
    assert.equal(url.searchParams.get('scope'), 'openid');
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(url.searchParams.get('state'), transaction.state);
    f.nonce = url.searchParams.get('nonce');
    f.challenge = url.searchParams.get('code_challenge');
    const response = new URL(callback);
    response.searchParams.set('code', 'fictional-code-once');
    response.searchParams.set('state', transaction.state);
    return { client, response, transaction };
  };
  return f;
}

test('OIDC code, fixture signature and verified userinfo; staff rights checked for each tool access', async (t) => {
  const f = await fixture(t);
  const { client, response, transaction } = await f.begin();
  const principal = await client.finish(response, transaction).catch((error) => { throw f.error ?? error; });
  assert.deepEqual(principal, { issuer: f.issuer, sub: f.subject });
  assert.deepEqual(f.recorded, ['token', 'userinfo']);
  assert.equal(Object.hasOwn(principal, 'email'), false);
  await assert.rejects(client.finish(response, transaction));
  let active = true;
  let calls = 0;
  const authorizeStaff = async (q) => { calls++; return { ...q, allowed: q.grant === 'mailpit.read', active, realm: 'staff' }; };
  assert.equal(await checkAccess({ principal, tool: 'mailpit', authorizeStaff }), true);
  assert.equal(await checkAccess({ principal, tool: 'cloud', authorizeStaff }), false);
  assert.equal(await checkAccess({ principal, tool: 'visio', authorizeStaff, room }), false);
  active = false;
  assert.equal(await checkAccess({ principal, tool: 'mailpit', authorizeStaff }), false);
  assert.equal(calls, 4);
  assert.equal(await checkAccess({ principal: { ...principal }, tool: 'mailpit', authorizeStaff }), false);
  assert.equal(await checkAccess({ principal, tool: 'mailpit', authorizeStaff: async (q) => ({ ...q, allowed: true, active: true, realm: 'family' }) }), false);
  assert.equal(await checkAccess({ principal, tool: 'mailpit', authorizeStaff: async () => { throw new Error('offline'); } }), false);
});

test('different issuer and mismatched UserInfo are refused', async (t) => {
  const f = await fixture(t);
  f.wrongIssuer = true;
  await assert.rejects(f.setup());
  f.wrongIssuer = false;
  const { client, response, transaction } = await f.begin();
  f.mismatch = true;
  await assert.rejects(client.finish(response, transaction));
});

test('invalid or replayed callback is refused before token exchange', async (t) => {
  const f = await fixture(t);
  const { client, response, transaction } = await f.begin();
  response.searchParams.set('state', 'different-state');
  await assert.rejects(client.finish(response, transaction));
  response.searchParams.set('state', transaction.state);
  await assert.rejects(client.finish(response, transaction));
  assert.deepEqual(f.recorded, []);
});

test('Jitsi fixture can mint a 90-second exact-room token only for an active authorized organizer', async (t) => {
  const f = await fixture(t);
  const { client, response, transaction } = await f.begin();
  const principal = await client.finish(response, transaction);
  const key = randomBytes(48);
  const options = {
    principal, room, domain: 'visio.suite-rehearsal.invalid', appId: 'alegria-visit-fixture', audience: 'jitsi', key,
    authorizeStaff: async (q) => ({ ...q, realm: 'staff', active: true, allowed: q.room === room }),
  };
  const jwt = await issueJitsiOrganizerToken(options);
  const result = await jwtVerify(jwt, key, { algorithms: ['HS256'], issuer: options.appId, audience: options.audience, subject: options.domain });
  assert.equal(result.payload.room, room);
  assert.equal(result.payload.exp - result.payload.iat, 90);
  assert.deepEqual(Object.keys(result.payload).sort(), ['aud', 'exp', 'iat', 'iss', 'nbf', 'room', 'sub']);
  await assert.rejects(issueJitsiOrganizerToken({ ...options, room: 'another-fixture-room' }));
  await assert.rejects(issueJitsiOrganizerToken({ ...options, room: '*' }));
});

test('browser Mailpit gate checks the matching server endpoint on callback and on every protected access', async (t) => {
  const f = await fixture(t);
  f.admissionAllowed = true;
  const origin = new URL(f.issuer).origin;
  f.expectedRedirect = `${origin}/auth/callback`;
  const oidcClient = await makeOidcClient({ issuer: f.issuer, clientId: id, secret, callback: f.expectedRedirect, resource });
  const authorizeStaff = makeStaffAuthorizer({ intranetOrigin: origin, teamIssuer: f.issuer, tool: 'mailpit', serviceBearer: entitlementSecret });
  f.gate = createGate({ origin, tool: 'mailpit', oidcClient, authorizeStaff, privateProof: true });
  const get = (path, cookie) => fetch(new URL(path, origin), { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });
  assert.equal((await get('/internal/authorize')).status, 401);
  const start = await get('/auth/signin');
  assert.equal(start.status, 303);
  const setTx = start.headers.get('set-cookie');
  for (const attr of ['Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/']) assert.ok(setTx.includes(attr));
  assert.ok(!setTx.includes('Domain='));
  const browserTx = setTx.split(';')[0];
  const authorize = new URL(start.headers.get('location'));
  f.nonce = authorize.searchParams.get('nonce');
  f.challenge = authorize.searchParams.get('code_challenge');
  const query = new URLSearchParams({ code: 'fictional-code-once', state: authorize.searchParams.get('state') });
  const path = '/auth/callback?' + query;
  assert.equal((await get(path)).status, 401);
  const signedIn = await get(path, browserTx);
  assert.equal(signedIn.status, 303);
  assert.equal(signedIn.headers.get('location'), '/auth/probe');
  const browserSession = signedIn.headers.getSetCookie().find((x) => x.startsWith('__Host-alegria-suite=')).split(';')[0];
  assert.equal((await get(path, browserTx)).status, 401);
  assert.equal((await get('/auth/probe', browserSession)).status, 200);
  f.admissionAllowed = false;
  assert.equal((await get('/auth/probe', browserSession)).status, 403);
  assert.deepEqual(f.recorded, ['token', 'userinfo', 'entitlement:mailpit', 'entitlement:mailpit', 'entitlement:mailpit']);
});
