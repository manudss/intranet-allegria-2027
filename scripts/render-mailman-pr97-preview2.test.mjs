import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import test from 'node:test';
import { nameOf, pilot } from './render-mailman-pr97-preview2.mjs';

const owner = 'tea-dbppb5d9fdbs73f1fqf0';
const name = nameOf('45', '2');
const origin = `https://${name}.onrender.com`;
const shape = { id: 'srv-fixture45', ownerId: owner, name, type: 'web_service',
  serviceDetails: { plan: 'free', runtime: 'image', url: origin } };
const now = () => Date.parse('2026-12-24T14:00:00Z');
const env = { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'push', GITHUB_REPOSITORY: 'manudss/intranet-allegria-2027',
  GITHUB_REF: 'refs/heads/ops/mailman-pr97-preview2', GITHUB_ACTOR: 'manudss', GITHUB_RUN_ID: '45', GITHUB_RUN_ATTEMPT: '2',
  RENDER_API_KEY: 'synthetic-api-test-token', MAILMAN_REHEARSAL_PASSWORD: randomBytes(48).toString('base64url'),
  PREVIEW_IMAGE: `ghcr.io/manudss/intranet-allegria-2027@sha256:${'a'.repeat(64)}` };

function simulate(overrides = {}) {
  let id = overrides.id ?? null;
  let exists = !!id || !!overrides.existing;
  const stored = { get: () => id, save: (v) => { id = v; } };
  const log = [];
  const json = (body) => Response.json(body);
  const request = async (url, opts) => {
    log.push({ url, ...opts });
    const { pathname, hostname } = url;
    if (hostname === 'api.render.com') {
      if (pathname === '/v1/owners') return json([{ owner: { id: owner } }]);
      if (pathname === '/v1/services/srv-dbppdod9fdbs73f1o5d0') return json({
        id: 'srv-dbppdod9fdbs73f1o5d0', ownerId: overrides.markerOwner ?? owner, name: 'iam-demo-apps' });
      if (pathname === '/v1/services' && opts.method === 'POST') {
        exists = true;
        return json({ service: { ...shape, ...overrides.service } });
      }
      if (pathname === '/v1/services') return json(exists ? [{ service: shape }] : []);
      assert.equal(pathname, `/v1/services/${shape.id}`);
      if (opts.method === 'DELETE') { exists = false; return new Response(null, { status: 204 }); }
      return exists ? json({ service: { ...shape, ...overrides.service } }) : new Response(null, { status: 404 });
    }
    assert.equal(url.origin, origin);
    assert.ok(!JSON.stringify(opts.headers).includes(env.RENDER_API_KEY));
    if (pathname === '/healthz') return new Response('{}');
    const authenticated = opts.headers.authorization === `Basic ${Buffer.from(`recette:${env.MAILMAN_REHEARSAL_PASSWORD}`).toString('base64')}`;
    if (!authenticated) return new Response('{}', { status: overrides.unauth ?? 401, headers: { 'www-authenticate': 'Basic realm="fixture"' } });
    if (pathname === '/3.1/system/versions') return new Response('{}', { status: 404 });
    if (opts.method === 'POST') {
      assert.notEqual(opts.headers.Origin, origin, 'the workflow must not consume the one-shot button');
      return new Response('{}', { status: 403 });
    }
    if (pathname === '/') return new Response('Lancer le scénario');
    return json({ status: 'ready', checks: [] });
  };
  return { options: { request, sleep: async () => {}, now, state: stored }, log, stored };
}

test('creates one free isolated image service with only the verifier, through guarded HTTPS and exact cleanup', async () => {
  const { options, log, stored } = simulate();
  const out = await pilot('deploy', env, options);
  assert.deepEqual(out, { id: shape.id, url: origin, expires: '2026-12-24T16:00:00Z' });
  const writes = log.filter((r) => r.url.hostname === 'api.render.com' && r.method === 'POST');
  assert.equal(writes.length, 1);
  const request = JSON.parse(writes[0].body);
  const vars = Object.fromEntries(request.envVars.map(({ key, value }) => [key, value]));
  assert.equal(request.ownerId, owner);
  assert.equal(request.serviceDetails.plan, 'free');
  assert.equal(request.autoDeployTrigger, 'off');
  assert.equal(request.image.imagePath, env.PREVIEW_IMAGE);
  assert.deepEqual(vars, { ALEGRIA_REHEARSAL_HOST: `${name}.onrender.com`, ALEGRIA_REHEARSAL_EXPIRES_UTC: out.expires,
    ALEGRIA_REHEARSAL_VERIFIER: createHash('sha256').update(env.MAILMAN_REHEARSAL_PASSWORD).digest('hex') });
  assert.ok(!writes[0].body.includes(env.MAILMAN_REHEARSAL_PASSWORD));
  assert.equal(stored.get(), shape.id);
  assert.deepEqual(await pilot('cleanup', env, options), { id: shape.id });
  assert.equal(log.filter(({method}) => method === 'DELETE').length, 1);
});

test('untrusted ref, wrong workspace, and name collisions cannot create services', async () => {
  const a = simulate();
  await assert.rejects(pilot('deploy', { ...env, GITHUB_REF: 'refs/heads/main' }, a.options), /Exact protected/);
  assert.equal(a.log.length, 0);
  const b = simulate({ markerOwner: 'first-render' });
  await assert.rejects(pilot('deploy', env, b.options), /workspace not verified/);
  assert.ok(b.log.every(({method}) => method === 'GET'));
  const c = simulate({ existing: true });
  await assert.rejects(pilot('deploy', env, c.options), /never adopt/);
  assert.ok(c.log.every(({method}) => method === 'GET'));
});

test('credentials are never sent off the verified origin, and failed ingress is removable', async () => {
  const a = simulate({ service: { serviceDetails: { ...shape.serviceDetails, url: 'https://other.invalid' } } });
  await assert.rejects(pilot('deploy', env, a.options), /Unexpected free service identity or hostname/);
  assert.ok(a.log.every((row) => row.url.hostname === 'api.render.com'));
  assert.equal(a.stored.get(), shape.id);
  await pilot('cleanup', env, a.options);
  const b = simulate({ unauth: 200 });
  await assert.rejects(pilot('deploy', env, b.options), /HTTPS protections did not pass/);
  await pilot('cleanup', env, b.options);
});

test('cleanup never deletes an unrecorded or mismatched resource', async () => {
  const a = simulate();
  assert.equal(await pilot('cleanup', env, a.options), null);
  assert.equal(a.log.length, 0);
  const b = simulate({ id: shape.id, service: { type: 'private_service' } });
  await assert.rejects(pilot('cleanup', env, b.options), /Unexpected free service identity/);
  assert.ok(b.log.every(({method}) => method === 'GET'));
});
