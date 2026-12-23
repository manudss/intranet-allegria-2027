import { test } from 'node:test';
import assert from 'node:assert/strict';
import { provisionPreview } from './provision-neon-auth-preview.mjs';

const env = {
  GITHUB_REPOSITORY: 'manudss/intranet-allegria-2027', PR_NUMBER: '93', NEON_BRANCH_ID: 'br-pr93',
  NEON_PROJECT_ID: 'test-project', NEON_API_KEY: 'fixture-only',
  NEON_AUTH_PROVISION_SCOPE: 'fictional-preview-only', NEON_AUTH_APP_ORIGIN: 'https://al-pr93-api.onrender.com',
};
const target = '/api/v2/projects/test-project/branches/br-pr93';
const template = '/api/v2/projects/test-project/branches/br-template';
const auth = `${target}/auth`;
const db = 'allegria_auth_preview';
const owner = 'allegria_auth_preview_owner';
const base = `https://ep-test.neonauth.eu-west-1.aws.neon.tech/${db}/auth`;
const child = { id: 'br-pr93', name: 'preview/pr-93', parent_id: 'br-template', project_id: 'test-project', default: false, protected: false };
const parent = { id: 'br-template', name: 'preview/template', project_id: 'test-project', default: false };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });

function fake({ parentBranch = parent, childBranch = child, alreadyHasAuth = false, badConnection = false, signupFails = false, missingDomain = false, activeWebhook = false, wrongSandbox = false } = {}) {
  const calls = [];
  let enabled = alreadyHasAuth;
  let signupClosed = false;
  let revokeOnReset = false;
  let mail = {};
  let magic = {};
  const fetcher = async (url, opts) => {
    const method = opts.method;
    const path = url.pathname;
    const body = opts.body ? JSON.parse(opts.body) : null;
    calls.push({ method, path, body });
    if (url.origin !== 'https://console.neon.tech') {
      assert.equal(url.href, `${base}/sign-up/email`);
      assert.equal(opts.headers.authorization, undefined);
      assert.equal(opts.headers.origin, 'http://localhost:3000');
      return signupFails ? json({}, 403) : json({ user: { id: 'provider-user', email: body.email } });
    }
    if (method === 'GET') {
      if (path === target) return json({ branch: childBranch });
      if (path === template) return json({ branch: parentBranch });
      if (path === auth) return enabled ? json({ auth_provider: 'better_auth', branch_id: child.id, db_name: db, base_url: base }) : json({}, 404);
      if (path === `${auth}/email_and_password`) return json({ disable_sign_up: signupClosed, enabled: true, require_email_verification: false, revoke_sessions_on_password_reset: revokeOnReset });
      if (path === `${auth}/webhooks`) return json({ enabled: activeWebhook });
      if (path === `${auth}/email_provider`) return json({ ...mail, password: undefined, ...(wrongSandbox ? { host: 'outside.example.test' } : {}) });
      if (path === `${auth}/plugins`) return json({ magic_link: magic });
      if (path === `${auth}/domains`) return json({ domains: missingDomain ? [] : [{ domain: env.NEON_AUTH_APP_ORIGIN }] });
      if (path === `${auth}/allow_localhost`) return json({ allow_localhost: false });
      if (path === `${target}/roles`) return json({ roles: [] });
      if (path === `${target}/databases`) return json({ databases: [] });
      if (path === `${target}/endpoints`) return json({ endpoints: [{ id: 'ep-test', branch_id: child.id, type: 'read_write' }] });
      if (path.endsWith('/connection_uri')) {
        assert.equal(url.searchParams.get('branch_id'), child.id);
        assert.equal(url.searchParams.get('endpoint_id'), 'ep-test');
        const picked = badConnection ? 'ep-another' : 'ep-test';
        const pooled = url.searchParams.get('pooled') === 'true' ? '-pooler' : '';
        return json({ uri: `postgresql://${owner}:fixture@${picked}${pooled}.eu-west-1.aws.neon.tech/${db}` });
      }
    }
    if (method === 'POST' && path === `${target}/roles`) return json({ role: { name: owner, branch_id: child.id } });
    if (method === 'POST' && path === `${target}/databases`) return json({ database: { name: db, owner_name: owner, branch_id: child.id } });
    if (method === 'POST' && path === auth) {
      assert.deepEqual(body, { auth_provider: 'better_auth', database_name: db });
      enabled = true;
      return json({ auth_provider: 'better_auth', base_url: base });
    }
    if (method === 'PATCH' && path === `${auth}/email_and_password`) {
      signupClosed = body.disable_sign_up;
      revokeOnReset = body.revoke_sessions_on_password_reset;
    } else if (method === 'PATCH' && path === `${auth}/email_provider`) mail = body;
    else if (method === 'PATCH' && path === `${auth}/plugins/magic-link`) magic = body;
    else if (method === 'PUT' && path === `${auth}/users/provider-user/role`) assert.deepEqual(body, { roles: ['admin'] });
    else if (method === 'POST' && path === `${auth}/domains`) {
      assert.equal(signupClosed, true);
      return new Response(null, { status: 201 });
    }
    else if (method !== 'PATCH' || path !== `${auth}/allow_localhost`) throw new Error(`Unexpected call: ${method} ${path}`);
    return json({});
  };
  const writes = () => calls.filter((x) => x.method !== 'GET');
  return { fetcher, calls, writes };
}

test('refuses the persistent preview branch, wrong PR origins and pre-existing auth', async () => {
  for (const fixture of [fake({ parentBranch: { ...parent, name: 'preview/main' } }),
    fake({ childBranch: { ...child, protected: true } }), fake({ alreadyHasAuth: true })]) {
    await assert.rejects(provisionPreview(env, fixture));
    assert.deepEqual(fixture.writes(), []);
  }
  const fixture = fake();
  await assert.rejects(provisionPreview({ ...env, NEON_AUTH_APP_ORIGIN: 'https://al-pr94-api.onrender.com' }, fixture));
  assert.deepEqual(fixture.calls, []);
});

test('installs only on the confirmed branch/DB, and closes signup before publishing the origin', async () => {
  const fixture = fake();
  const result = await provisionPreview(env, { ...fixture, attestDatabase: async (url) => assert.match(url, /ep-test\./) });
  assert.equal(result.NEON_AUTH_BASE_URL, base);
  assert.equal(result.NEON_AUTH_SEED_TARGET, 'disposable-preview');
  assert.equal('NEON_API_KEY' in result, false);
  assert.match(result.DATABASE_URL, /ep-test-pooler\./);
  assert.match(result.NEON_AUTH_SERVICE_EMAIL, /^provision-/);
});

test('does not enable auth against a mismatched DB endpoint; closes signup after bootstrap failure', async () => {
  const wrong = fake({ badConnection: true });
  await assert.rejects(provisionPreview(env, wrong), /isolated DB endpoint/);
  assert.ok(wrong.writes().every((call) => call.path !== auth));
  const unavailable = fake({ signupFails: true });
  await assert.rejects(provisionPreview(env, unavailable), /signup on disposable branch/);
  const final = unavailable.writes().at(-1);
  assert.equal(final.path, `${auth}/email_and_password`);
  assert.equal(final.body.disable_sign_up, true);
  assert.equal(unavailable.writes().some((call) => call.path === `${auth}/domains`), false);
});

test('rejects a bodyless domain creation if the exact HTTPS origin is not subsequently listed', async () => {
  const fixture = fake({ missingDomain: true });
  let attested = false;
  await assert.rejects(provisionPreview(env, { ...fixture, attestDatabase: async () => { attested = true; } }), /branch and origin review failed/);
  assert.equal(attested, false);
});

const mailEnv = { ...env, NEON_AUTH_EMAIL_LINKS_MODE: 'capture', NEON_AUTH_CAPTURE_SMTP_HOST: 'mail-test.alegria2027.fr',
  NEON_AUTH_CAPTURE_SMTP_PORT: '465', NEON_AUTH_CAPTURE_SMTP_USERNAME: 'fixture-user', NEON_AUTH_CAPTURE_SMTP_PASSWORD: 'fixture-pass' };

test('only enables mail after private capture readback and registration-off magic link', async () => {
  const fixture = fake();
  const result = await provisionPreview(mailEnv, { ...fixture, attestDatabase: async () => {}, attestSmtp: async ({ host, port }) => {
    assert.equal(host, 'mail-test.alegria2027.fr');
    assert.equal(port, 465);
    assert.deepEqual(fixture.writes(), []);
  } });
  assert.equal(result.NEON_AUTH_EMAIL_LINKS_MODE, 'capture');
  assert.equal('NEON_AUTH_CAPTURE_SMTP_PASSWORD' in result, false);
  const smtp = fixture.writes().find((item) => item.path.endsWith('/email_provider'));
  assert.equal(smtp.body.host, 'mail-test.alegria2027.fr');
  const plugin = fixture.writes().find((item) => item.path.endsWith('/magic-link'));
  assert.deepEqual(plugin.body, { enabled: true, expires_in: 5, disable_sign_up: true });
  assert.ok(fixture.writes().indexOf(smtp) < fixture.writes().findIndex((item) => item.path.endsWith('/domains')));
});

test('refuses unrecognized mail mode, missing capture credentials, inherited webhook or wrong readback', async () => {
  for (const mutation of [{ NEON_AUTH_EMAIL_LINKS_MODE: 'live' }, { NEON_AUTH_CAPTURE_SMTP_PASSWORD: '' }, { NEON_AUTH_CAPTURE_SMTP_HOST: 'mail.alegria2027.fr' }, { NEON_AUTH_CAPTURE_SMTP_PORT: '25' }]) {
    const fixture = fake();
    await assert.rejects(provisionPreview({ ...mailEnv, ...mutation }, fixture));
    assert.deepEqual(fixture.calls, []);
  }
  for (const fixture of [fake({ activeWebhook: true }), fake({ wrongSandbox: true })]) {
    await assert.rejects(provisionPreview(mailEnv, { ...fixture, attestSmtp: async () => {} }), /webhook delivery|settings did not pass/);
    assert.equal(fixture.writes().some((call) => call.path.endsWith('/domains')), false);
  }
});


test('does not mutate the verified branch until SMTP TLS and credentials have been attested', async () => {
  const fixture = fake();
  await assert.rejects(provisionPreview(mailEnv, { ...fixture, attestSmtp: async () => { throw new Error('SMTP not verified'); } }), /SMTP not verified/);
  assert.deepEqual(fixture.writes(), []);
});
