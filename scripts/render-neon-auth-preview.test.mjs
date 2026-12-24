import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderPreview } from './render-neon-auth-preview.mjs';

const owner = 'tea-dagn51gu01pc738kbmgg';
const environment = 'evm-dbhn6u8ae00c73e74u8g';
const name = 'al-na-14200002-api';
const url = `https://${name}.onrender.com`;
const image = `ghcr.io/manudss/intranet-allegria-2027@sha256:${'a'.repeat(64)}`;
const env = {
  GITHUB_ACTIONS: 'true', GITHUB_REF: 'refs/heads/feat/neon-managed-auth', GITHUB_REPOSITORY: 'manudss/intranet-allegria-2027',
  GITHUB_RUN_ID: '142', GITHUB_RUN_ATTEMPT: '2', NEON_AUTH_HOSTED_PILOT: 'true',
  PREVIEW_RENDER_SERVICE_ID: 'srv-example', RENDER_OWNER_ID: owner, RENDER_ENVIRONMENT_ID: environment,
  RENDER_API_KEY: 'fixture-not-a-real-key', PREVIEW_IMAGE: image, NEON_AUTH_PILOT_EXPIRES_AT: new Date(Date.now() + 3600000).toISOString(),
};
function mock({ plan = 'free', present = true, wrongOwner = false } = {}) {
  const service = { id: 'srv-example', type: 'web_service', name, ownerId: wrongOwner ? 'tea-other' : owner,
    environmentId: environment, serviceDetails: { runtime: 'image', plan, url } };
  const writes = [];
  let envVars = [{ key: 'NEON_AUTH_PREVIEW_LOCK', value: 'awaiting-configuration' },
    { key: 'NEON_AUTH_HOSTED_DEMO_SEED_PASSWORD', value: 'TestFixtureOnlyDeliberatelyFake2026' }];
  const json = (value) => new Response(JSON.stringify(value));
  return { writes, fetcher: async (request, { method, body }) => {
    assert.equal(request.origin, 'https://api.render.com');
    const path = request.pathname;
    if (method === 'GET') {
      if (path === '/v1/owners') return json([{ owner: { id: owner } }]);
      if (path === '/v1/services') return json(present ? [{ service }] : []);
      if (path === '/v1/services/srv-example') return present ? json(service) : new Response(null, { status: 404 });
      if (path === '/v1/services/srv-example/env-vars') return json(envVars.map((envVar) => ({ envVar })));
      throw new Error(`Unrecognized fixture read: ${path}`);
    }
    writes.push({ method, path, body: JSON.parse(body ?? 'null') });
    if (path === '/v1/services' && method === 'POST') { present = true; return json({ service }); }
    if (path.endsWith('/env-vars') && method === 'PUT') { envVars = JSON.parse(body); return json(envVars); }
    if (path.endsWith('/deploys') && method === 'POST') return json({ id: 'dep-example' });
    if (path === '/v1/services/srv-example' && method === 'DELETE') { present = false; return new Response(null, { status: 204 }); }
    throw new Error(`Unrecognized fixture write: ${path}`);
  } };
}

test('never reserves on another branch, account, or id', async () => {
  for (const mutation of [{ GITHUB_REF: 'refs/heads/main' }, { RENDER_OWNER_ID: 'tea-other' }, { RENDER_ENVIRONMENT_ID: 'evm-other' }]) {
    const api = mock({ present: false });
    await assert.rejects(renderPreview('reserve', { ...env, ...mutation }, api));
    assert.deepEqual(api.writes, []);
  }
});

test('reserves just the free inert prebuilt service and does not transmit credentials', async () => {
  const api = mock({ present: false });
  assert.equal((await renderPreview('reserve', env, api)).url, url);
  assert.equal(api.writes.length, 1);
  assert.equal(api.writes[0].body.serviceDetails.plan, 'free');
  assert.equal(api.writes[0].body.image.imagePath, image);
  assert.equal(api.writes[0].body.autoDeployTrigger, 'off');
  assert.deepEqual(api.writes[0].body.envVars.map(({ key }) => key), ['NEON_AUTH_PREVIEW_LOCK']);
});

test('removes the hosted seed password before deploying, with a deadline, and cleans up only its own service', async () => {
  const api = mock();
  await renderPreview('credential', env, api);
  const values = Object.fromEntries(['DATABASE_URL', 'DB_SSL', 'NEON_AUTH_BASE_URL', 'NEON_AUTH_SERVICE_EMAIL', 'NEON_AUTH_SERVICE_PASSWORD', 'FAMILY_HEALTH_ENCRYPTION_KEY'].map((key) => [key, 'fixture']));
  await renderPreview('deploy', env, { ...api, values: { ...values, NEON_AUTH_APP_ORIGIN: url } });
  assert.deepEqual(api.writes.map(({ method }) => method), ['PUT', 'POST']);
  assert.equal(api.writes[0].body.find(({ key }) => key === 'NEON_AUTH_PILOT_EXPIRES_AT').value, env.NEON_AUTH_PILOT_EXPIRES_AT);
  assert.ok(!api.writes[0].body.some(({ key }) => key === 'NEON_AUTH_HOSTED_DEMO_SEED_PASSWORD'));
  assert.equal((await renderPreview('cleanup', env, api)).id, 'srv-example');
  assert.equal(await renderPreview('cleanup', env, api), null);
  const wrong = mock({ wrongOwner: true });
  await assert.rejects(renderPreview('cleanup', env, wrong));
  assert.deepEqual(wrong.writes, []);
});

test('suite uses a separate service and does not accept the mail pilot as a suite target', async () => {
  const suite = { ...env, GITHUB_REF: 'refs/heads/feat/neon-tools-sso', NEON_TEAM_PROOF_APPLY: 'isolated-fiction-only' };
  const calls = [];
  const fetcher = async (request, { method, body }) => {
    calls.push([method, request.pathname]);
    if (request.pathname === '/v1/owners') return Response.json([{ owner: { id: owner } }]);
    if (method === 'GET') return Response.json([]);
    const spec = JSON.parse(body);
    assert.equal(spec.name, 'al-ts-14200002-api');
    assert.equal(spec.serviceDetails.plan, 'free');
    assert.equal(spec.serviceDetails.preDeployCommand, undefined);
    return Response.json({ service: { ...spec, id: 'srv-suite', serviceDetails: { ...spec.serviceDetails, url: 'https://al-ts-14200002-api.onrender.com' } } });
  };
  assert.equal((await renderPreview('reserve', suite, { fetcher })).id, 'srv-suite');
  assert.equal(calls.filter(([method]) => method === 'POST').length, 1);
  calls.length = 0;
  await assert.rejects(renderPreview('reserve', { ...suite, GITHUB_REF: env.GITHUB_REF }, { fetcher }), /suite target/);
  assert.equal(calls.length, 0);
});
