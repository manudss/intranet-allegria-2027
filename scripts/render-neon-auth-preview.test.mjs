import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderPreview } from './render-neon-auth-preview.mjs';
import { captureFixture } from './test-fixtures/neon-auth-preview-capture.mjs';

const owner = 'tea-dbppb5d9fdbs73f1fqf0';
const name = 'al-na-14200002-api';
const url = `https://${name}.onrender.com`;
const image = `ghcr.io/manudss/intranet-allegria-2027@sha256:${'a'.repeat(64)}`;
const env = {
  GITHUB_ACTIONS: 'true', GITHUB_REF: 'refs/heads/feat/neon-auth-review-preview2', GITHUB_REPOSITORY: 'manudss/intranet-allegria-2027',
  GITHUB_RUN_ID: '142', GITHUB_RUN_ATTEMPT: '2', NEON_AUTH_HOSTED_PILOT: 'true',
  PREVIEW_RENDER_SERVICE_ID: 'srv-example', RENDER_OWNER_ID: owner,
  RENDER_API_KEY: 'fixture-not-a-real-key', PREVIEW_IMAGE: image, NEON_AUTH_PILOT_EXPIRES_AT: new Date(Date.now() + 3600000).toISOString(),
};
function mock({ plan = 'free', present = true, wrongOwner = false, wrongMarker = false, extraEnv = [], dropFlagOnSave = false } = {}) {
  const service = { id: 'srv-example', type: 'web_service', name, ownerId: wrongOwner ? 'tea-other' : owner,
    environmentId: null, serviceDetails: { runtime: 'image', plan, url } };
  const writes = [];
  let envVars = [{ key: 'NEON_AUTH_PREVIEW_LOCK', value: 'awaiting-configuration' },
    { key: 'NEON_AUTH_HOSTED_DEMO_SEED_PASSWORD', value: 'TestFixtureOnlyDeliberatelyFake2026' }, ...extraEnv];
  const json = (value) => new Response(JSON.stringify(value));
  return { writes, fetcher: async (request, { method, body }) => {
    assert.equal(request.origin, 'https://api.render.com');
    const path = request.pathname;
    if (method === 'GET') {
      if (path === '/v1/owners') return json([{ owner: { id: owner } }]);
      if (path === '/v1/services/srv-dbppdod9fdbs73f1o5d0') return json({ id: 'srv-dbppdod9fdbs73f1o5d0', name: 'iam-demo-apps', ownerId: wrongMarker ? 'tea-other' : owner });
      if (path === '/v1/services') return json(present ? [{ service }] : []);
      if (path === '/v1/services/srv-example') return present ? json(service) : new Response(null, { status: 404 });
      if (path === '/v1/services/srv-example/env-vars') return json(envVars.map((envVar) => ({ envVar })));
      throw new Error(`Unrecognized fixture read: ${path}`);
    }
    writes.push({ method, path, body: JSON.parse(body ?? 'null') });
    if (path === '/v1/services' && method === 'POST') { present = true; return json({ service }); }
    if (path.endsWith('/env-vars') && method === 'PUT') {
      envVars = JSON.parse(body).filter(row => !dropFlagOnSave || row.key !== 'NEON_AUTH_EMAIL_LINKS_MODE');
      return json(envVars);
    }
    if (path.endsWith('/deploys') && method === 'POST') return json({ id: 'dep-example' });
    if (path === '/v1/services/srv-example' && method === 'DELETE') { present = false; return new Response(null, { status: 204 }); }
    throw new Error(`Unrecognized fixture write: ${path}`);
  } };
}

test('never reserves on another branch, account, or id', async () => {
  for (const mutation of [{ GITHUB_REF: 'refs/heads/main' }, { RENDER_OWNER_ID: 'tea-dagn51gu01pc738kbmgg' }, { RENDER_ENVIRONMENT_ID: 'evm-other' }]) {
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
  assert.ok(!api.writes[0].body.some(({ key }) => key.startsWith('NEON_AUTH_CAPTURE_SMTP_')));
  assert.equal((await renderPreview('cleanup', env, api)).id, 'srv-example');
  assert.equal(await renderPreview('cleanup', env, api), null);
  const wrong = mock({ wrongOwner: true });
  await assert.rejects(renderPreview('cleanup', env, wrong));
  assert.deepEqual(wrong.writes, []);
});

test('accepts only the fictional seed and rejects any SMTP credential handoff on the second account', async () => {
  assert.equal((await renderPreview('credential', env, mock())).password.length > 24, true);
  const api = mock({ extraEnv: [
    { key: 'NEON_AUTH_CAPTURE_SMTP_USERNAME', value: 'fixture-user' },
    { key: 'NEON_AUTH_CAPTURE_SMTP_PASSWORD', value: 'fixture-secret' },
  ] });
  await assert.rejects(renderPreview('credential', env, api), /fictional seed only/);
  assert.deepEqual(api.writes, []);
});

test('successful capture readback binds the exact fixture target and sets only one non-secret flag', async () => {
  const { scope, review } = captureFixture();
  const api = mock();
  const values = Object.fromEntries(['DATABASE_URL', 'DB_SSL', 'NEON_AUTH_SERVICE_EMAIL', 'NEON_AUTH_SERVICE_PASSWORD', 'FAMILY_HEALTH_ENCRYPTION_KEY'].map((key) => [key, 'fixture']));
  const mode = { NEON_AUTH_EMAIL_LINKS_MODE: 'capture', NEON_AUTH_CAPTURE_BRANCH_ID: scope.branchId, NEON_AUTH_EXPECTED_RUNTIME_SHA: scope.sourceSha };
  const inputs = { captureScope: scope, captureReview: review, values: { ...values, NEON_AUTH_APP_ORIGIN: url, NEON_AUTH_BASE_URL: review.issuer } };
  const current = { ...env, ...mode, NEON_AUTH_PILOT_EXPIRES_AT: scope.expiresAt };
  await renderPreview('deploy', current, { ...api, ...inputs });
  assert.deepEqual(api.writes.map(({ method }) => method), ['PUT', 'POST']);
  assert.deepEqual(api.writes[0].body.filter(({ key }) => key.includes('CAPTURE') || key === 'NEON_AUTH_EMAIL_LINKS_MODE'), [{ key: 'NEON_AUTH_EMAIL_LINKS_MODE', value: 'capture' }]);
  assert.equal(api.writes[1].body.imageUrl, scope.image);
  const incomplete = mock({ dropFlagOnSave: true });
  await assert.rejects(renderPreview('deploy', current, { ...incomplete, ...inputs }), /No deploy requested/);
  assert.deepEqual(incomplete.writes.map(({ method }) => method), ['PUT']);
  for (const [override, badInputs] of [
    [{}, { captureReview: undefined }], [{}, { captureReview: { ...review, magicNewRegistration: true } }],
    [{ NEON_AUTH_CAPTURE_BRANCH_ID: 'br-wrong' }, {}], [{ NEON_AUTH_EXPECTED_RUNTIME_SHA: 'd'.repeat(40) }, {}],
    [{ PREVIEW_IMAGE: current.PREVIEW_IMAGE.replaceAll('a'.repeat(64), 'd'.repeat(64)) }, {}],
    [{}, { values: { ...inputs.values, NEON_AUTH_CAPTURE_SMTP_PASSWORD: 'DO_NOT_EMIT' } }],
  ]) {
    const failed = mock();
    await assert.rejects(renderPreview('deploy', { ...current, ...override }, { ...failed, ...inputs, ...badInputs }));
    assert.deepEqual(failed.writes, []);
  }
});

test('refuses a workspace marker mismatch without making any write', async () => {
  const api = mock({ present: false, wrongMarker: true });
  await assert.rejects(renderPreview('reserve', env, api), /second workspace/);
  assert.deepEqual(api.writes, []);
});
