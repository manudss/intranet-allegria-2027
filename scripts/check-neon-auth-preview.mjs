import assert from 'node:assert/strict';
import { demoLogin } from './neon-demo-session.mjs';

const origin = process.env.API_URL ?? '';
const proof = origin === 'http://localhost:3000' && process.env.GITHUB_ACTIONS === 'true' && /^[1-9][0-9]{0,23}$/.test(process.env.NEON_AUTH_PROOF_RUN_ID ?? '');
const run = process.env.NEON_AUTH_PROOF_RUN_ID ?? '';
const hosted = process.env.GITHUB_ACTIONS === 'true' && /^[1-9][0-9]{0,23}$/.test(run)
  && new RegExp(`^https://al-na-${run}-api(?:-[a-z0-9]+)?\\.onrender\\.com$`).test(origin);
if (!proof && !hosted && !/^https:\/\/al-pr[1-9][0-9]*-api(?:-[a-z0-9]+)?\.onrender\.com$/.test(origin)) throw new Error('Confirmed disposable Render preview URL required.');
const get = (path, cookie) => fetch(`${origin}${path}`, {
  headers: cookie ? { cookie } : undefined, redirect: 'error', signal: AbortSignal.timeout(15_000),
});
for (const page of ['/', '/m/']) {
  const res = await get(page);
  assert.equal(res.status, 200, page);
  assert.match(res.headers.get('content-type') ?? '', /^text\/html/);
  assert.match(await res.text(), /<app-root/);
}
assert.equal((await get('/api/users/me')).status, 401);
const password = proof ? undefined : process.env.NEON_AUTH_HOSTED_DEMO_SEED_PASSWORD;
if (!proof && !/^[A-Za-z0-9]{24,128}$/.test(password ?? '')) throw new Error('Hosted preview test requires its private seed credential.');
const demoDomain = !proof && process.env.NEON_AUTH_DEMO_EMAIL_DOMAIN === 'test.alegria2027.fr' ? 'test.alegria2027.fr' : 'allegria.local';
const admin = await demoLogin(origin, `admin@${demoDomain}`, password);
const health = await demoLogin(origin, `sante@${demoDomain}`, password);
const me = async (session) => {
  const res = await get('/api/users/me', session.cookie);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('cache-control') ?? '', /\bno-store\b/);
  return res.json();
};
assert.ok((await me(admin)).roles.includes('ADMIN'));
const restricted = await me(health);
assert.ok(restricted.roles.includes('HEALTH') && !restricted.roles.includes('ADMIN'));
assert.equal((await get('/api/users/admin/people', health.cookie)).status, 403);
assert.equal((await get('/api/users/admin/people', admin.cookie)).status, 200);
for (const session of [health, admin]) {
  const logout = await fetch(`${origin}/api/auth/logout`, {
    method: 'POST', headers: { origin, cookie: session.cookie }, redirect: 'error', signal: AbortSignal.timeout(15_000),
  });
  assert.equal(logout.status, 204);
  assert.equal((await get('/api/users/me', session.cookie)).status, 401);
}
console.log(`${proof ? 'Loopback' : 'HTTPS'}, web/mobile HTML, seeded roles, access restrictions and managed sign-out verified.`);
