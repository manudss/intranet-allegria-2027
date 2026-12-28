import { test } from 'node:test';
import assert from 'node:assert/strict';
import { previewProvisionDiagnostic, provisionPreview } from './provision-neon-auth-preview.mjs';

const env = {
  GITHUB_REPOSITORY: 'manudss/intranet-allegria-2027', PR_NUMBER: '93', NEON_BRANCH_ID: 'br-pr93',
  NEON_PROJECT_ID: 'test-project', NEON_API_KEY: 'fixture-only',
  NEON_AUTH_PROVISION_SCOPE: 'fictional-preview-only', NEON_AUTH_APP_ORIGIN: 'https://al-pr93-api.onrender.com',
};
const target = '/api/v2/projects/test-project/branches/br-pr93';
const auth = `${target}/auth`;
const db = 'allegria_auth_preview';
const owner = 'allegria_auth_preview_owner';
const base = `https://ep-test.neonauth.eu-west-1.aws.neon.tech/${db}/auth`;
const child = { id: 'br-pr93', name: 'preview/pr-93', parent_id: 'br-template', project_id: 'test-project', default: false, protected: false };
const parent = { id: 'br-template', name: 'preview/template', project_id: 'test-project', default: false };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });

function fake({ parentBranch = parent, childBranch = child, alreadyHasAuth = false, badConnection = false, signupFails = false, missingDomain = false, activeWebhook = false, wrongSandbox = false, settings = env, oauth = [], oauthDeleteStatus, oauthReadback = [], badVerification = false } = {}) {
  const calls = [];
  let enabled = alreadyHasAuth;
  let signupClosed = false;
  let verifyOnSignup;
  let verifyOnSignin;
  let providers = oauth;
  const p = `/api/v2/projects/${settings.NEON_PROJECT_ID}/branches/${settings.NEON_BRANCH_ID}`;
  const templatePath = `/api/v2/projects/${settings.NEON_PROJECT_ID}/branches/${parentBranch.id}`;
  const authPath = `${p}/auth`;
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
      if (path === p) return json({ branch: childBranch });
      if (path === templatePath) return json({ branch: parentBranch });
      if (path === authPath) return enabled ? json({ auth_provider: 'better_auth', branch_id: childBranch.id, db_name: db, base_url: base }) : json({}, 404);
      if (path === `${authPath}/email_and_password`) return json({ disable_sign_up: signupClosed, enabled: true, require_email_verification: false, revoke_sessions_on_password_reset: revokeOnReset, send_verification_email_on_sign_up: verifyOnSignup,
        send_verification_email_on_sign_in: badVerification || verifyOnSignin });
      if (path === `${authPath}/webhooks`) return json({ enabled: activeWebhook });
      if (path === `${authPath}/email_provider`) return json({ ...mail, password: undefined, ...(wrongSandbox ? { host: 'outside.example.test' } : {}) });
      if (path === `${authPath}/oauth_providers`) return json({ providers });
      if (path === `${authPath}/plugins`) return json({ magic_link: magic });
      if (path === `${authPath}/domains`) return json({ domains: missingDomain ? [] : [{ domain: settings.NEON_AUTH_APP_ORIGIN }] });
      if (path === `${authPath}/allow_localhost`) return json({ allow_localhost: false });
      if (path === `${p}/roles`) return json({ roles: [] });
      if (path === `${p}/databases`) return json({ databases: [] });
      if (path === `${p}/endpoints`) return json({ endpoints: [{ id: 'ep-test', branch_id: childBranch.id, type: 'read_write' }] });
      if (path.endsWith('/connection_uri')) {
        assert.equal(url.searchParams.get('branch_id'), childBranch.id);
        assert.equal(url.searchParams.get('endpoint_id'), 'ep-test');
        const picked = badConnection ? 'ep-another' : 'ep-test';
        const pooled = url.searchParams.get('pooled') === 'true' ? '-pooler' : '';
        return json({ uri: `postgresql://${owner}:fixture@${picked}${pooled}.eu-west-1.aws.neon.tech/${db}` });
      }
    }
    if (method === 'POST' && path === `${p}/roles`) return json({ role: { name: owner, branch_id: childBranch.id } });
    if (method === 'POST' && path === `${p}/databases`) return json({ database: { name: db, owner_name: owner, branch_id: childBranch.id } });
    if (method === 'POST' && path === authPath) {
      assert.deepEqual(body, { auth_provider: 'better_auth', database_name: db });
      enabled = true;
      return json({ auth_provider: 'better_auth', base_url: base });
    }
    if (method === 'PATCH' && path === `${authPath}/email_and_password`) {
      signupClosed = body.disable_sign_up;
      verifyOnSignup = body.send_verification_email_on_sign_up;
      verifyOnSignin = body.send_verification_email_on_sign_in;
      revokeOnReset = body.revoke_sessions_on_password_reset;
    } else if (method === 'DELETE' && path === `${authPath}/oauth_providers/google`) {
      if (oauthDeleteStatus && oauthDeleteStatus >= 400) return json({ message: 'synthetic-private-provider-body' }, oauthDeleteStatus);
      providers = oauthReadback;
      if (oauthDeleteStatus) return new Response(null, { status: oauthDeleteStatus });
    } else if (method === 'PATCH' && path === `${authPath}/email_provider`) mail = body;
    else if (method === 'PATCH' && path === `${authPath}/plugins/magic-link`) magic = body;
    else if (method === 'PUT' && path === `${authPath}/users/provider-user/role`) assert.deepEqual(body, { roles: ['admin'] });
    else if (method === 'POST' && path === `${authPath}/domains`) {
      assert.equal(signupClosed, true);
      return new Response(null, { status: 201 });
    }
    else if (method !== 'PATCH' || path !== `${authPath}/allow_localhost`) throw new Error(`Unexpected call: ${method} ${path}`);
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

const mailEnv = { ...env, NEON_AUTH_EMAIL_LINKS_MODE: 'capture', NEON_AUTH_CAPTURE_SMTP_HOST: 'mailpit.alegria2027.fr',
  NEON_AUTH_CAPTURE_SMTP_PORT: '465', NEON_AUTH_CAPTURE_SMTP_USERNAME: 'fixture-user', NEON_AUTH_CAPTURE_SMTP_PASSWORD: 'fixture-pass' };

test('only enables mail after private capture readback and registration-off magic link', async () => {
  const fixture = fake();
  const result = await provisionPreview(mailEnv, { ...fixture, attestDatabase: async () => {}, attestSmtp: async ({ host, port }) => {
    assert.equal(host, 'mailpit.alegria2027.fr');
    assert.equal(port, 465);
    assert.deepEqual(fixture.writes(), []);
  } });
  assert.equal(result.NEON_AUTH_EMAIL_LINKS_MODE, 'capture');
  assert.equal('NEON_AUTH_CAPTURE_SMTP_PASSWORD' in result, false);
  const smtp = fixture.writes().find((item) => item.path.endsWith('/email_provider'));
  assert.equal(smtp.body.host, 'mailpit.alegria2027.fr');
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


const relayExpiry = '2026-12-25T18:00:00.000Z';
const relayEnv = { ...env, NEON_PROJECT_ID: 'noisy-wind-48690750', GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'issue_comment',
  GITHUB_REF: 'refs/heads/main', GITHUB_ACTOR_ID: '1046806', GITHUB_RUN_ATTEMPT: '1', GITHUB_RUN_ID: '123456', NEON_AUTH_PREVIEW2_RUN: '123456',
  NEON_AUTH_APP_ORIGIN: 'https://al-pr93-api-123456.onrender.com' };
const relayParent = { ...parent, id: 'br-winter-river-b2h8ysln', project_id: relayEnv.NEON_PROJECT_ID, protected: false };
const relayChild = { ...child, name: 'preview/al-pr93-api-123456', parent_id: relayParent.id,
  project_id: relayEnv.NEON_PROJECT_ID };
const relayNow = () => Date.parse('2026-12-25T16:10:00.000Z');
const relayFixture = (changes = {}) => fake({ settings: relayEnv, parentBranch: relayParent, childBranch: relayChild, ...changes });

test('preview2 attests the fresh receipt, confines auth to password and never configures SMTP', async () => {
  const fixture = relayFixture({ oauth: [{ id: 'google', type: 'shared' }] });
  const values = await provisionPreview(relayEnv, { ...fixture, now: relayNow,
    attestDatabase: async (dsn) => assert.equal(new URL(dsn).search, '?sslmode=verify-full') });
  assert.equal(values.NEON_AUTH_APP_ORIGIN, relayEnv.NEON_AUTH_APP_ORIGIN);
  assert.equal(values.NEON_AUTH_EMAIL_LINKS_MODE, undefined);
  const writes = fixture.writes();
  assert.ok(writes.every(({ path }) => !path.endsWith('/email_provider')));
  assert.deepEqual(writes.find(({ path }) => path.endsWith('/magic-link')).body, { enabled: false, disable_sign_up: true });
  assert.ok(writes.some(({ method, path }) => method === 'DELETE' && path.endsWith('/oauth_providers/google')));
  const signUp = writes.filter(({ path }) => path.endsWith('/email_and_password'));
  assert.deepEqual(signUp.map(({ body }) => [body.disable_sign_up, body.send_verification_email_on_sign_up, body.send_verification_email_on_sign_in]),
    [[false, false, false], [true, false, false]]);
  assert.ok(writes.indexOf(signUp[1]) < writes.findIndex(({ path }) => path.endsWith('/domains')));
});

test('preview2 accepts the documented bodyless OAuth DELETE only after an exact empty readback', async () => {
  const fixture = relayFixture({ oauth: [{ id: 'google', type: 'shared' }], oauthDeleteStatus: 200 });
  const providersPath = `/api/v2/projects/${relayEnv.NEON_PROJECT_ID}/branches/${relayChild.id}/auth/oauth_providers`;
  await provisionPreview(relayEnv, { ...fixture, now: relayNow, attestDatabase: async () => {} });
  const steps = fixture.calls.map(({ method, path }) => `${method} ${path}`);
  const index = steps.indexOf(`DELETE ${providersPath}/google`);
  assert.ok(index >= 0);
  assert.deepEqual(steps.filter((step) => step.startsWith('DELETE ')), [`DELETE ${providersPath}/google`]);
  assert.deepEqual(steps.slice(index - 1, index + 3), [
    `GET ${providersPath}`, `DELETE ${providersPath}/google`, `GET ${providersPath}`,
    `PATCH ${providersPath.replace(/oauth_providers$/, 'email_and_password')}`,
  ]);
});

test('preview2 fails closed if OAuth DELETE is refused or its empty list is not independently verified', async () => {
  const shared = [{ id: 'google', type: 'shared' }];
  for (const [status, readback, diagnostic] of [
    [200, shared, 'oauth-readback (check-failed)'],
    [200, '', 'oauth-readback (check-failed)'],
    [200, { length: 0 }, 'oauth-readback (check-failed)'],
    [200, null, 'oauth-readback (check-failed)'],
    [403, [], 'oauth-disable (http-403)'],
  ]) {
    const fixture = relayFixture({ oauth: shared, oauthDeleteStatus: status, oauthReadback: readback });
    let stage;
    await assert.rejects(provisionPreview(relayEnv, { ...fixture, now: relayNow, observeStage: (value) => { stage = value; } }), (error) => {
      assert.equal(previewProvisionDiagnostic(stage, error), `Managed preview provision failed: ${diagnostic}.`);
      return true;
    });
    assert.equal(fixture.writes().filter(({ method }) => method === 'DELETE').length, 1);
    assert.ok(!fixture.writes().some(({ path }) => /(?:email_and_password|sign-up\/email|domains)$/.test(path)));
  }
});

test('preview2 never writes on the wrong child, expiry or checkout and blocks unexpected feature settings before publication', async () => {
  for (const [changes, overrides] of [
    [{ childBranch: { ...relayChild, expires_at: '2026-12-25T19:00:00.000Z' } }, {}],
    [{ childBranch: { ...relayChild, name: 'preproduction' } }, {}],
    [{}, { GITHUB_REF: 'refs/heads/feature' }], [{}, { GITHUB_ACTOR_ID: '777' }], [{}, { GITHUB_RUN_ID: '500000' }],
    [{}, { NEON_AUTH_APP_ORIGIN: 'https://al-pr93-api-500000.onrender.com' }],
  ]) {
    const fixture = relayFixture(changes);
    await assert.rejects(provisionPreview({ ...relayEnv, ...overrides }, { ...fixture, now: relayNow }));
    assert.deepEqual(fixture.writes(), []);
  }
  for (const changes of [{ oauth: [{ id: 'google', type: 'standard' }] }, { badVerification: true }, { activeWebhook: true }]) {
    const fixture = relayFixture(changes);
    await assert.rejects(provisionPreview(relayEnv, { ...fixture, now: relayNow }));
    assert.ok(fixture.writes().every(({ path, method }) => !path.endsWith('/domains') && method !== 'DELETE'));
  }
});

test('preview2 reports only a fixed provision stage and HTTP status for provider failures', async () => {
  const fixture = relayFixture();
  const stages = [];
  const messages = [];
  await assert.rejects(provisionPreview(relayEnv, { ...fixture, now: relayNow,
    observeStage: (stage) => stages.push(stage),
    fetcher: async (url, options) => options.method === 'PATCH' && url.pathname.endsWith('/plugins/magic-link')
      ? json({ message: 'private-provider-body and synthetic connection details' }, 422) : fixture.fetcher(url, options),
  }).catch((error) => {
    messages.push(previewProvisionDiagnostic(stages.at(-1), error));
    throw error;
  }));
  assert.deepEqual(messages, ['Managed preview provision failed: magic-link-disable (http-422).']);
  assert.equal(previewProvisionDiagnostic('private-stage', { status: 401, message: 'private-message' }),
    'Managed preview provision failed: unknown (check-failed).');
  assert.equal(previewProvisionDiagnostic('auth-create', new DOMException('private-response', 'TimeoutError')),
    'Managed preview provision failed: auth-create (timeout-or-abort).');
});

test('preview2 closes signup on failure without obscuring the failed identity request', async () => {
  const fixture = relayFixture();
  let phase;
  await assert.rejects(provisionPreview(relayEnv, { ...fixture, now: relayNow,
    observeStage: (stage) => { phase = stage; },
    fetcher: async (url, options) => url.pathname.endsWith('/sign-up/email')
      ? json({ details: 'private synthetic values' }, 403) : fixture.fetcher(url, options),
  }), (error) => {
    assert.equal(previewProvisionDiagnostic(phase, error), 'Managed preview provision failed: fictional-identity (http-403).');
    return true;
  });
  assert.equal(fixture.writes().filter(({ path }) => path.endsWith('/email_and_password')).at(-1).body.disable_sign_up, true);
});
