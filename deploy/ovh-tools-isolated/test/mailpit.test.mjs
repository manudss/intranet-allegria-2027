import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:https';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { makeMailpitClient } from '../mailpit/identity.mjs';
import { createMailpitGate } from '../mailpit/gate.mjs';
import { makeToolPolicy } from '../policy.mjs';
const id = 'mailpit-fixture';
const secret = 'fictional-oidc-client-secret';
const credential = 'a'.repeat(48);

async function fixture(t) {
  const keys = await generateKeyPair('ES256');
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: 'fixture', alg: 'ES256', use: 'sig' };
  const f = { allowed: true, policyCalls: 0 };
  const server = createServer({ cert: readFileSync(process.env.TOOLS_TEST_CERT), key: readFileSync(process.env.TOOLS_TEST_KEY) }, async (req, res) => {
    const json = (value, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); };
    try {
      const path = new URL(req.url, f.origin).pathname;
      if (path.startsWith('/oauth2/') || path === '/internal/authorize') return f.gate(req, res);
      if (path === '/fixture/auth/.well-known/openid-configuration') return json({ issuer: f.badIssuer ? `${f.issuer}other` : f.issuer,
        authorization_endpoint: `${f.issuer}/authorize`, token_endpoint: `${f.issuer}/token`, jwks_uri: `${f.issuer}/jwks`, userinfo_endpoint: `${f.issuer}/userinfo`,
        code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['client_secret_basic'],
        response_types_supported: ['code'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['ES256'] });
      if (path === '/fixture/auth/jwks') return json({ keys: [jwk] });
      if (path === '/fixture/auth/userinfo') return json({ sub: f.mismatch ? 'different-staff' : 'staff-01' });
      if (path === '/fixture/auth/token') {
        let raw = '';
        for await (const chunk of req) raw += chunk;
        const post = new URLSearchParams(raw);
        assert.equal(post.get('resource'), null);
        assert.equal(post.get('code'), 'fixture-once');
        assert.equal(post.get('redirect_uri'), `${f.origin}/oauth2/callback`);
        assert.match(req.headers.authorization, /^Basic [A-Za-z0-9+/=]+$/);
        const wire = Buffer.from(req.headers.authorization.slice(6), 'base64').toString('utf8');
        assert.deepEqual(wire.split(':').map(decodeURIComponent), [id, secret]);
        assert.equal(createHash('sha256').update(post.get('code_verifier')).digest('base64url'), f.challenge);
        const idToken = await new SignJWT({ nonce: f.nonce }).setProtectedHeader({ alg: 'ES256', kid: jwk.kid }).setIssuer(f.issuer)
          .setAudience(id).setSubject('staff-01').setIssuedAt().setExpirationTime('4m').sign(keys.privateKey);
        return json({ token_type: 'Bearer', access_token: 'fixture-access', id_token: idToken });
      }
      if (path === '/api/sso/team/entitlements/mailpit') {
        ++f.policyCalls;
        assert.equal(req.headers.authorization, `Bearer ${credential}`);
        let raw = '';
        for await (const chunk of req) raw += chunk;
        assert.deepEqual(JSON.parse(raw), { iss: f.issuer, sub: 'staff-01' });
        return json(f.offline ? {} : { allowed: f.allowed }, f.offline ? 503 : 200);
      }
      return json({}, 404);
    } catch (error) { f.error = error; return json({}, 500); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  f.origin = `https://127.0.0.1:${server.address().port}`;
  f.issuer = `${f.origin}/fixture/auth`;
  f.call = (path, headers) => fetch(`${f.origin}${path}`, { redirect: 'manual', headers });
  f.make = () => makeMailpitClient({ issuer: f.issuer, clientId: id, secret, callback: `${f.origin}/oauth2/callback` });
  f.gate = createMailpitGate({ origin: f.origin, client: await f.make(), authorize: makeToolPolicy({ tool: 'mailpit', origin: f.origin, issuer: f.issuer, credential }) });
  f.login = async () => {
    const start = await f.call('/oauth2/start');
    assert.equal(start.status, 303);
    const dest = new URL(start.headers.get('location'));
    f.nonce = dest.searchParams.get('nonce');
    f.challenge = dest.searchParams.get('code_challenge');
    assert.equal(dest.searchParams.get('scope'), 'openid email profile');
    const path = `/oauth2/callback?state=${dest.searchParams.get('state')}&code=fixture-once`;
    const tx = { cookie: start.headers.getSetCookie()[0].split(';')[0] };
    return { path, tx, response: await f.call(path, tx) };
  };
  return f;
}

test('Mailpit OIDC verifies PKCE, nonce, ID token and userinfo; entitlement is fresh, including after withdrawal', async t => {
  const f = await fixture(t);
  assert.equal((await f.call('/internal/authorize')).status, 401);
  const { path, tx, response } = await f.login();
  if (f.error) throw f.error;
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/');
  const cookie = response.headers.getSetCookie()[1];
  assert.match(cookie, /Secure; HttpOnly; SameSite=Lax$/);
  assert.doesNotMatch(cookie, /Domain=|staff-01|fixture-access/iu);
  const session = { cookie: cookie.split(';')[0] };
  assert.equal((await f.call(path, tx)).status, 401);
  assert.equal((await f.call('/internal/authorize', session)).status, 204);
  f.allowed = false;
  assert.equal((await f.call('/internal/authorize', session)).status, 403);
  f.offline = true;
  assert.equal((await f.call('/internal/authorize', session)).status, 403);
  assert.equal(f.policyCalls, 4);
});

test('Mailpit rejects mismatched UserInfo and discovery issuer; denied accounts never receive a session', async t => {
  const f = await fixture(t);
  f.mismatch = true;
  assert.equal((await f.login()).response.status, 403);
  if (f.error) throw f.error;
  assert.equal(f.policyCalls, 0);
  f.mismatch = false;
  f.allowed = false;
  const denial = (await f.login()).response;
  assert.equal(denial.status, 403);
  assert.ok(denial.headers.getSetCookie().every(cookie => !cookie.startsWith('__Host-alegria-mailpit=')));
  f.badIssuer = true;
  await assert.rejects(f.make());
});
