import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REPO, WORKSPACE, request, closedPullRequest, sweep, target, candidate, classify, requirePreviewEnvironment, render, neon, verifyDbUri, smoke, managedSmoke, managedDemoPassword, publish } from './alegria-preview2.mjs';

const repo = { full_name: REPO, default_branch: 'main', owner: { id: 1046806 } };
const envelope = { repository: repo, action: 'created', issue: { number: 97, state: 'open', pull_request: {} },
  sender: { id: 1046806 }, comment: { body: '/preview2', author_association: 'OWNER', user: { id: 1046806 } } };
const env = { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: REPO, GITHUB_REF: 'refs/heads/main',
  GITHUB_EVENT_NAME: 'issue_comment', GITHUB_RUN_ATTEMPT: '1', GITHUB_ACTOR_ID: '1046806' };
const SHA = 'f'.repeat(40);
const t = target('97', '123456', '1');
const j = (x, status = 200) => Response.json(x, { status });
const absent = () => j({}, 404);
const deleted = () => new Response(null, { status: 204 });

function mock(routes) {
  const calls = [];
  const fetcher = async (url, opts = {}) => {
    const u = new URL(url);
    const method = opts.method ?? 'GET';
    const body = opts.body && JSON.parse(opts.body);
    calls.push({ u, method, body, headers: opts.headers });
    assert.equal(opts.redirect, 'error');
    const handler = routes[`${method} ${u.pathname}`];
    assert.ok(handler, `Unexpected request ${method} ${u.pathname}`);
    return handler({ u, body });
  };
  return { calls, fetcher };
}

test('only exact created owner command on an open PR on the default branch; not a fork or rerun', () => {
  assert.equal(request(envelope, env), '97');
  for (const body of ['/preview', '/Preview2', '/preview2 now', '/preview2\n/preview', 'text /preview2']) {
    assert.throws(() => request({ ...envelope, comment: { ...envelope.comment, body } }, env));
  }
  for (const [field, value] of [['GITHUB_REF', 'refs/heads/other'], ['GITHUB_RUN_ATTEMPT', '2'], ['GITHUB_ACTOR_ID', '123'], ['GITHUB_EVENT_NAME', 'pull_request_target']]) {
    assert.throws(() => request(envelope, { ...env, [field]: value }));
  }
  for (const change of [{ action: 'edited' }, { issue: { number: 97, state: 'open' } }, { sender: { id: 42 } },
    { comment: { ...envelope.comment, author_association: 'COLLABORATOR' } },
    { comment: { ...envelope.comment, user: { id: 42 } } }]) {
    assert.throws(() => request({ ...envelope, ...change }, env));
  }
  assert.equal(t.origin, 'https://al-pr97-full-123456-1.onrender.com');
  assert.notEqual(target('96', '123457', '1').branch, t.branch);
});

test('accepts the exact head of an internal stacked/draft PR, rejects an updated, closed or fork PR', () => {
  const pr = { number: 97, state: 'open', draft: true, head: { repo, sha: SHA }, base: { repo, ref: 'feat/internal-base' } };
  assert.equal(candidate(pr, '97', SHA), SHA);
  assert.throws(() => candidate(pr, '97', 'a'.repeat(40)));
  assert.throws(() => candidate({ ...pr, state: 'closed' }, '97'));
  assert.throws(() => candidate({ ...pr, head: { sha: SHA, repo: { ...repo, owner: { id: 2 } } } }, '97'));
  assert.throws(() => candidate({ ...pr, base: { ...pr.base, repo: { ...repo, full_name: 'fo/repo' } } }, '97'));
});

test('detects the actual managed migration and tool at the exact SHA independently of the annuaire', async () => {
  for (const [pr, migration, tool, annuaire, want] of [
    ['98', false, false, false, { profile: 'standard', auth: 'legacy' }],
    ['98', true, true, false, { profile: 'standard', auth: 'managed' }],
    ['97', true, true, true, { profile: 'annuaire', auth: 'managed' }],
    ['97', false, false, true, { profile: 'annuaire', auth: 'legacy' }],
    ['98', true, false, false, null], ['98', false, true, false, null], ['97', true, true, false, null],
  ]) {
    const call = async (method, url, body, absent) => {
      assert.equal(method, 'GET'); assert.equal(body, undefined); assert.equal(absent, true);
      assert.ok(url.endsWith(`?ref=${SHA}`));
      const present = url.includes('NeonManagedIdentity.ts') ? migration : url.includes('provision-neon-auth-preview') ? tool : annuaire;
      return present ? { type: 'file' } : null;
    };
    if (want) assert.deepEqual(await classify(pr, SHA, call), want);
    else await assert.rejects(classify(pr, SHA, call), /Incomplete/);
  }
  await assert.rejects(classify('98', SHA, async () => ({ type: 'symlink' })), /named file/);
  const mt = target('97', '123456', '1', 'managed');
  assert.equal(mt.origin, 'https://al-pr97-api-123456.onrender.com');
  assert.equal(mt.branch, 'preview/al-pr97-api-123456');
  assert.notEqual(mt.branch, t.branch);
});

test('the environment must have a single exact main branch rule, not a tag or a PR selector', async () => {
  const env = { name: 'alegria-preview2', deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } };
  const main = { name: 'main', type: 'branch' };
  const check = (policy, environment = env) => requirePreviewEnvironment(async (verb, path) => {
    assert.equal(verb, 'GET');
    const expected = `/repos/${REPO}/environments/alegria-preview2`;
    if (path === expected) return environment;
    assert.equal(path, `${expected}/deployment-branch-policies`);
    return policy;
  });
  await check({ total_count: 1, branch_policies: [main] });
  for (const rule of [{ name: 'main', type: 'tag' }, { name: '*', type: 'branch' }, { name: 'refs/pull/*/merge', type: 'branch' }]) {
    await assert.rejects(check({ total_count: 1, branch_policies: [rule] }));
  }
  await assert.rejects(check({ total_count: 2, branch_policies: [main] }));
  await assert.rejects(check({ total_count: 1, branch_policies: [main] }, { ...env, name: 'preproduction' }));
  await assert.rejects(check({ total_count: 1, branch_policies: [main] }, { ...env, deployment_branch_policy: null }));
});

test('managed demo passwords are derived per exact SHA and run without returning the root', () => {
  const mt = target('97', '123456', '1', 'managed');
  const root = 'fixtureroot'.repeat(4);
  const value = managedDemoPassword(root, mt, SHA);
  assert.match(value, /^[a-f0-9]{64}$/);
  assert.equal(managedDemoPassword(root, mt, SHA), value);
  assert.notEqual(managedDemoPassword(root, target('97', '123457', '1', 'managed'), SHA), value);
  assert.notEqual(managedDemoPassword(root, mt, 'a'.repeat(40)), value);
  for (const [key, location, revision] of [['short', mt, SHA], [root, t, SHA], [root, mt, 'not-a-sha']]) {
    assert.throws(() => managedDemoPassword(key, location, revision));
  }
});

test('real managed smoke consumes only the per-run credential and verifies both roles and logout on that host', async () => {
  const mt = target('97', '123456', '1', 'managed');
  const password = 'abc123'.repeat(5);
  let active = false;
  let user = '';
  const calls = [];
  const fetcher = async (url, opts) => {
    const u = new URL(url);
    assert.equal(u.origin, mt.origin);
    assert.equal(opts.redirect, 'error');
    assert.equal(opts.headers.origin, mt.origin);
    calls.push(u.pathname);
    if (u.pathname === '/api/auth/login') {
      const credential = JSON.parse(opts.body);
      assert.equal(credential.password, password);
      assert.equal(opts.method, 'POST');
      user = credential.email.split('@')[0];
      active = true;
      return new Response('{}', { status: 201, headers: { 'set-cookie': '__Secure-neon-auth.session_token=fixture; Secure; HttpOnly' } });
    }
    assert.equal(opts.headers.cookie, '__Secure-neon-auth.session_token=fixture');
    if (u.pathname === '/api/auth/logout') {
      assert.equal(opts.method, 'POST');
      active = false;
      return new Response(null, { status: 204 });
    }
    if (u.pathname === '/api/users/me') return Response.json({ roles: [user === 'admin' ? 'ADMIN' : 'HEALTH'] }, {
      status: active ? 200 : 401, headers: { 'cache-control': 'no-store' },
    });
    assert.equal(u.pathname, '/api/users/admin/people');
    return new Response('', { status: user === 'admin' ? 200 : 403 });
  };
  await managedSmoke(mt, password, fetcher);
  assert.equal(calls.filter((x) => x === '/api/auth/logout').length, 2);
  await assert.rejects(managedSmoke({ origin: 'https://attacker.example' }, password, fetcher));
});

const renderEnv = { RENDER_API_KEY: 'second-key-test', PREVIEW2_PROFILE: 'annuaire', PREVIEW2_RUNTIME_IMAGE: `ghcr.io/${REPO}@sha256:${'c'.repeat(64)}` };
const renderSvc = { id: 'srv-abcdef01234567890', name: t.name, ownerId: WORKSPACE, type: 'web_service',
  serviceDetails: { plan: 'free', runtime: 'image', url: t.origin } };
const settings = { DATABASE_URL: 'isolated-db', DB_SSL: 'true', FAMILY_HEALTH_ENCRYPTION_KEY: 'isolated-fixture-key',
  PREVIEW_DEPLOYMENT: 'true', CORS_ORIGIN: t.origin, ALEGRIA_FULL_ORGANIZATION_PREVIEW: 'true', SMTP_PASSWORD: 'must-not-cross', MAILMAN_ENABLED: 'must-not-cross' };
const renderRoutes = {
  'GET /v1/owners': () => j([{ owner: { id: WORKSPACE } }]),
  'GET /v1/services/srv-dbppdod9fdbs73f1o5d0': () => j({ id: 'srv-dbppdod9fdbs73f1o5d0', ownerId: WORKSPACE, name: 'iam-demo-apps' }),
  'GET /v1/services': ({ u }) => { assert.equal(u.searchParams.get('ownerId'), WORKSPACE); return j([]); },
};

test('one new free image service: exact second workspace, origin and digest; no mail, legacy or first account', async () => {
  let saved;
  const { fetcher, calls } = mock({ ...renderRoutes, 'POST /v1/services': ({ body }) => {
    assert.equal(body.ownerId, WORKSPACE);
    assert.equal(body.image.ownerId, WORKSPACE);
    assert.equal(body.image.imagePath, renderEnv.PREVIEW2_RUNTIME_IMAGE);
    assert.equal(body.autoDeployTrigger, 'off');
    assert.equal(body.name, t.name);
    assert.equal(body.serviceDetails.plan, 'free');
    assert.equal(body.serviceDetails.runtime, 'image');
    assert.ok(!Object.hasOwn(body, 'environmentId'));
    assert.deepEqual(body.envVars.map(({ key }) => key).sort(), ['ALEGRIA_FULL_ORGANIZATION_PREVIEW', 'CORS_ORIGIN', 'DATABASE_URL', 'DB_SSL', 'FAMILY_HEALTH_ENCRYPTION_KEY', 'PREVIEW_DEPLOYMENT']);
    return j({ service: renderSvc });
  } });
  await render('create', t, renderEnv, { fetcher, values: settings, remember: (id) => { saved = id; } });
  assert.equal(saved, renderSvc.id);
  assert.equal(calls.filter((x) => x.method === 'POST').length, 1);
  assert.ok(calls.every((x) => x.u.hostname === 'api.render.com' && x.headers.authorization === 'Bearer second-key-test'));
});

test('wrong Render account, preexisting service or paid tier capacity never gets a write', async () => {
  for (const change of [{ 'GET /v1/owners': () => j([{ id: 'another' }]) }, {
    'GET /v1/services/srv-dbppdod9fdbs73f1o5d0': () => j({ id: 'srv-dbppdod9fdbs73f1o5d0', ownerId: 'another', name: 'iam-demo-apps' }),
  }, { 'GET /v1/services': () => j([renderSvc]) }, { 'GET /v1/services': () => j(Array.from({ length: 25 }, () => ({}))) }]) {
    const { calls, fetcher } = mock({ ...renderRoutes, ...change });
    await assert.rejects(render('preflight', t, renderEnv, { fetcher }));
    assert.ok(calls.every((x) => x.method === 'GET'));
  }
});

test('a suffix-added Render URL fails; its exact new ID is kept for cleanup without adopting by name', async () => {
  const moved = { ...renderSvc, serviceDetails: { ...renderSvc.serviceDetails, url: t.origin.replace('.onrender', '-x.onrender') } };
  let saved;
  const { fetcher } = mock({ ...renderRoutes, 'POST /v1/services': () => j(moved) });
  await assert.rejects(render('create', t, renderEnv, { fetcher, values: settings, remember: (id) => { saved = id; } }), /exact build origin/);
  assert.equal(saved, renderSvc.id);
  let removed = false;
  const path = `/v1/services/${saved}`;
  const cleanup = mock({ ...renderRoutes,
    [`GET ${path}`]: () => removed ? absent() : j(moved),
    [`DELETE ${path}`]: () => { removed = true; return deleted(); },
  });
  await render('cleanup', t, { ...renderEnv, PREVIEW2_CREATED_SERVICE: saved }, cleanup);
  assert.ok(removed);
  await assert.rejects(render('cleanup', t, renderEnv, cleanup), /receipt/);
});

const neonEnv = { NEON_PROJECT_ID: 'noisy-wind-48690750', NEON_API_KEY: 'fixture-neon-token' };
const np = `/api/v2/projects/${neonEnv.NEON_PROJECT_ID}`;
const parent = { id: 'br-winter-river-b2h8ysln', project_id: neonEnv.NEON_PROJECT_ID, default: false, protected: false, name: 'preview/template' };
const now = Date.UTC(2026, 11, 24, 16, 0);
const child = { ...parent, id: 'br-fixture-child', parent_id: parent.id, name: t.branch };
const fresh = 'new-fixture-password';
const neonRoutes = {
  [`GET ${np}`]: () => j({ project: { id: neonEnv.NEON_PROJECT_ID, owner: { subscription_type: 'free_v3' }, compute_time_seconds: 100, data_transfer_bytes: 100 } }),
  [`GET ${np}/branches`]: () => j({ branches: [] }),
  [`GET ${np}/branches/${parent.id}`]: () => j({ branch: parent }),
  [`GET ${np}/branches/count`]: () => j({ count: 6 }),
  [`POST ${np}/branches`]: ({ body }) => {
    assert.equal(body.branch.name, t.branch);
    assert.equal(body.branch.parent_id, parent.id);
    assert.equal(body.branch.expires_at, undefined);
    assert.equal(body.endpoints[0].autoscaling_limit_max_cu, 0.25);
    return j({ branch: child, operations: [] });
  },
  [`GET ${np}/branches/${child.id}/endpoints`]: () => j({ endpoints: [{ id: 'ep-fixture', branch_id: child.id, type: 'read_write' }] }),
  [`POST ${np}/branches/${child.id}/roles/neondb_owner/reset_password`]: () => j({ role: { password: fresh } }),
  [`GET ${np}/connection_uri`]: ({ u }) => {
    assert.equal(u.searchParams.get('branch_id'), child.id);
    assert.equal(u.searchParams.get('endpoint_id'), 'ep-fixture');
    return j({ uri: `postgresql://neondb_owner:${fresh}@ep-fixture${u.searchParams.get('pooled') === 'true' ? '-pooler' : ''}.eu.neon.tech/neondb` });
  },
};
test('Neon creates one exact child without any automatic expiry and resets only its own credential', async () => {
  let saved;
  const { fetcher, calls } = mock(neonRoutes);
  const result = await neon('create', t, neonEnv, { fetcher, now: () => now, remember: (id) => { saved = id; } });
  assert.equal(saved, child.id);
  assert.equal(result.expires, undefined);
  assert.match(result.values.DATABASE_URL, /ep-fixture-pooler/);
  assert.match(result.values.DATABASE_URL_DIRECT, /ep-fixture\.eu/);
  assert.ok(calls.every((x) => !x.u.pathname.includes('reveal_password')));
  for (const uri of [
    `postgresql://neondb_owner:inherited@ep-fixture.eu.neon.tech/neondb`,
    `postgresql://neondb_owner:${fresh}@ep-template.eu.neon.tech/neondb`,
    `postgresql://neondb_owner:${fresh}@ep-fixture.example.net/neondb`,
  ]) assert.throws(() => verifyDbUri(uri, 'ep-fixture', false, fresh));
});

test('Neon refuses full quota and cleans up only an exact child receipt', async () => {
  let removed = false;
  let wrong = true;
  const { fetcher, calls } = mock({ ...neonRoutes, [`GET ${np}/branches/count`]: () => j({ count: 10 }),
    [`GET ${np}/branches/${child.id}`]: () => j({ branch: wrong ? { ...child, parent_id: 'br-other' } : child }),
    [`DELETE ${np}/branches/${child.id}`]: () => { removed = true; return deleted(); },
  });
  await assert.rejects(neon('create', t, neonEnv, { fetcher, now: () => now }), /allowance/);
  assert.ok(calls.every((x) => x.method === 'GET'));
  await assert.rejects(neon('cleanup', t, { ...neonEnv, PREVIEW2_CREATED_BRANCH: child.id }, { fetcher }), /outside this run/);
  assert.equal(removed, false);
  wrong = false;
  await neon('cleanup', t, { ...neonEnv, PREVIEW2_CREATED_BRANCH: child.id }, { fetcher });
  assert.equal(removed, true);
});

test('annuaire smoke checks same-origin config, private API and excludes the Mailman routes', async () => {
  const html = () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } });
  const routes = { 'GET /health': () => j({ ok: true }), 'GET /': html, 'GET /m/': html, 'GET /site/': html,
    'GET /recette-annuaire': html, 'GET /app-config.json': () => j({ apiBaseUrl: '', organizationPreviewOrigin: t.origin }),
    'GET /api/volunteer-teams': () => j({}, 401), 'GET /api/rehearsal': absent, 'GET /api/rehearsal/run': absent };
  const good = mock(routes);
  await smoke(t, 'annuaire', { ...good, attempts: 1 });
  assert.ok(good.calls.every((x) => x.u.origin === t.origin));
  for (const changes of [{ 'GET /api/rehearsal': () => j({}) }, { 'GET /api/volunteer-teams': () => j([]) },
    { 'GET /app-config.json': () => j({ apiBaseUrl: '', organizationPreviewOrigin: 'https://other.example' }) }]) {
    await assert.rejects(smoke(t, 'annuaire', { ...mock({ ...routes, ...changes }), attempts: 1 }));
  }
});

const f = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const ignored = (w) => [...f(`.github/workflows/${w}.yml`).matchAll(/^\s+- '([^']+)'$/gm)].map((m) => m[1]);
const onlyRelay = ['.github/workflows/alegria-preview2.yml', '.github/workflows/alegria-preview2-checks.yml', 'scripts/alegria-preview2.mjs', 'scripts/alegria-preview2.test.mjs', 'scripts/provision-neon-auth-preview.mjs', 'scripts/provision-neon-auth-preview.test.mjs', 'docs/alegria-preview2.md',
  ...['ci', 'neon-db', 'oracle-demo-deploy', 'pr-previews', 'prod-image'].map((w) => `.github/workflows/${w}.yml`), 'scripts/render-pr-previews.test.mjs'].sort();

test('only the exact relay change suppresses normal push deliveries, not a mixed change', () => {
  for (const workflow of ['ci', 'neon-db', 'pr-previews']) {
    const filters = ignored(workflow).filter((v) => onlyRelay.includes(v)).sort();
    assert.deepEqual(filters, onlyRelay);
    const fires = (paths) => paths.some((p) => !filters.includes(p));
    assert.equal(fires(onlyRelay), false);
    assert.equal(fires([...onlyRelay, 'Dockerfile.preview']), true);
    assert.equal(fires(['apps/api/src/main.ts']), true);
  }
  assert.match(f('.github/workflows/preproduction-deploy.yml'), /workflow_run\.event == 'push'/);
  assert.doesNotMatch(f('.github/workflows/oracle-demo-deploy.yml'), /^  push:/m);
  assert.match(f('.github/workflows/oracle-demo-deploy.yml'), /^  workflow_dispatch:/m);
  const diff = spawnSync('git', ['diff', '--name-only', 'origin/main', 'HEAD'], { encoding: 'utf8' });
  if (diff.status === 0 && process.env.RELAY_CHECK_CHANGED_FILES === 'true') {
    assert.ok(diff.stdout.trim());
    const paths = diff.stdout.trim().split('\n');
    const relayCore = ['.github/workflows/alegria-preview2.yml', 'scripts/alegria-preview2.mjs', 'docs/alegria-preview2.md'];
    // Retain the narrow changed-file guard for relay code and its dedicated branches. A compatible
    // policy-test update alongside an unrelated release is not itself a relay implementation change.
    if (paths.some((p) => relayCore.includes(p)) || process.env.RELAY_DEDICATED_BRANCH === 'true') {
      assert.ok(paths.every((p) => onlyRelay.includes(p)));
    }
  }
});

test('issue_comment is the sole deployment entry, privileged job checks out trusted SHA and keeps secrets away from build', () => {
  const w = f('.github/workflows/alegria-preview2.yml');
  assert.match(w, /on:\n  issue_comment:\n    types: \[created\]\n  # Regle A/);
  assert.doesNotMatch(w, /^  (push|workflow_dispatch|workflow_run):/m);
  // Le seul autre declencheur est la fermeture de PR, pour le balayage uniquement.
  assert.equal((w.match(/^  pull_request_target:/gm) ?? []).length, 1);
  assert.match(w, /^  pull_request_target:\n    types: \[closed\]$/m);
  assert.doesNotMatch(w, /pr-preview-lyam\.yml|secrets\.RENDER_API_KEY|ALLEG(?:R|L)IA_PROD|FAMILY_RESEND/);
  const build = w.split('\n  build:')[1].split('\n  deploy:')[0];
  assert.match(w, /github\.workflow_ref == 'manudss\/intranet-allegria-2027\/\.github\/workflows\/alegria-preview2\.yml@refs\/heads\/main'/);
  assert.match(w, /github\.workflow_sha == github\.sha/);
  assert.doesNotMatch(build, /environment:|NEON_API_KEY|RENDER_LYAM_PREVIEW_API_KEY|SMTP/);
  const deploy = w.split('\n  deploy:')[1];
  assert.match(deploy, /environment:\n      name: alegria-preview2\n      deployment: false/);
  assert.match(deploy, /require-managed-inputs[\s\S]*neon-create[\s\S]*managed-create[\s\S]*docker run[\s\S]*managed-smoke[\s\S]*publish/);
  assert.doesNotMatch(w, /PREVIEW2_CAPTURE|secrets\.ALEGRIA_PREVIEW2.*SMTP/);
  assert.doesNotMatch(build, /ALEGRIA_PREVIEW2_DEMO_ROOT/);
  assert.match(deploy, /ref: \$\{\{ github\.sha \}\}/);
  assert.doesNotMatch(deploy, /ref: \$\{\{ needs\.authorize/);
  assert.match(deploy, /neon-create[\s\S]*render-create[\s\S]*smoke[\s\S]*publish/);
  assert.match(deploy, /publish\n[\s\S]*?uses: actions\/upload-artifact@[0-9a-f]{40} # v4\.6\.2\n        continue-on-error: true\n        timeout-minutes: 2\n[\s\S]*?path: \$\{\{ runner\.temp \}\}\/alegria-preview2-verified-links\.md[\s\S]*?\(failure\(\) \|\| cancelled\(\)\) && steps\.render\.outputs\.id != ''/);
  // Aucun minuteur : plus de lease, et le nettoyage ne joue qu'en cas d'echec.
  assert.doesNotMatch(w, /alegria-preview2\.mjs lease/);
  const closeSweep = w.split('\n  close-sweep:')[1];
  assert.match(closeSweep, /github\.event_name == 'pull_request_target' && github\.event\.action == 'closed'/);
  assert.match(closeSweep, /environment: alegria-preview2/);
  assert.match(closeSweep, /permissions:\n      contents: read/);
  assert.match(closeSweep, /ref: main/);
  assert.match(closeSweep, /alegria-preview2\.mjs sweep/);
  assert.doesNotMatch(closeSweep, /NEON_AUTH|PREVIEW2_DEMO_ROOT|secrets\.ALEGRIA_PREVIEW2/);
});

const publicationEnv = { PREVIEW2_SHA: SHA, PREVIEW2_PROFILE: 'annuaire', PREVIEW2_CREATED_SERVICE: renderSvc.id,
  PREVIEW2_CREATED_BRANCH: child.id, GH_TOKEN: 'fixture-github-token' };
const prLookup = `GET /repos/${REPO}/pulls/97`;
const commentPost = `POST /repos/${REPO}/issues/97/comments`;
const pull97 = { number: 97, state: 'open', head: { repo, sha: SHA }, base: { repo, ref: 'internal-base' } };

test('records exact verified links and durable summary before the optional comment', async () => {
  let summary = '';
  let liveLinks = '';
  const api = mock({ [prLookup]: () => j(pull97), [commentPost]: ({ body }) => {
    assert.equal(liveLinks.trim(), body.body.trim());
    assert.doesNotMatch(liveLinks, /srv-|br-|fixture-github-token/);
    assert.match(summary, /Render: srv-abcdef01234567890/);
    assert.match(body.body, new RegExp(t.origin));
    assert.match(body.body, new RegExp(SHA));
    assert.match(body.body, /recette-annuaire/);
    assert.match(body.body, /tant que la PR est ouverte/);
    assert.doesNotMatch(body.body, /jusqu/);
    assert.doesNotMatch(body.body, /fixture-github-token/);
    return j({ id: 192, html_url: 'http://irrelevant.invalid' }, 201);
  } });
  assert.equal(await publish(t, '97', publicationEnv, { ...api, now: () => now, writeSummary: (message) => { summary = message; }, writeLiveLinks: (message) => { liveLinks = message; } }), 'comment-and-summary');
  assert.deepEqual(api.calls.map(({ method }) => method), ['GET', 'POST']);
});

test('a denied or uncertain comment retains the downloadable verified links and reports no raw error data', async () => {
  for (const [status, commentResponse] of [[403, () => j({ message: 'must-not-log' }, 403)], [422, () => j({ message: 'must-not-log' }, 422)],
    [null, () => { throw new Error('must-not-log'); }], [null, () => j({})]]) {
    let summary = '';
    let liveLinks = '';
    const warnings = [];
    const api = mock({ [prLookup]: () => j(pull97), [commentPost]: commentResponse });
    assert.equal(await publish(t, '97', publicationEnv, { ...api, now: () => now, writeSummary: (message) => { summary = message; }, writeLiveLinks: (message) => { liveLinks = message; }, warn: (msg) => warnings.push(msg) }), 'without-comment');
    assert.match(summary, new RegExp(t.origin));
    assert.match(liveLinks, new RegExp(`${t.origin}/recette-annuaire`));
    assert.doesNotMatch(liveLinks, /srv-|br-|fixture-github-token/);
    assert.equal(warnings.length, 1);
    if (status) assert.match(warnings[0], new RegExp(`HTTP ${status}`));
    assert.doesNotMatch(warnings[0], /must-not-log|fixture-github-token|onrender/);
    assert.equal(api.calls.filter(({ method }) => method === 'POST').length, 1);
  }
});

test('an updated PR or an unavailable summary must not send a link', async () => {
  for (const [pull, env, expectedReads] of [[{ ...pull97, head: { repo, sha: 'a'.repeat(40) } }, publicationEnv, 1],
    [pull97, publicationEnv, 1]]) {
    const api = mock({ [prLookup]: () => j(pull) });
    await assert.rejects(publish(t, '97', env, { ...api, now: () => now, writeLiveLinks: () => {}, writeSummary: () => { throw new Error('unavailable'); } }));
    assert.equal(api.calls.length, expectedReads);
    assert.ok(api.calls.every(({ method }) => method === 'GET'));
  }
});

test('only a closed internal PR can trigger the sweep, never a push or a fork', () => {
  const closed = { repository: repo, action: 'closed', pull_request: { number: 97, state: 'closed', head: { repo }, base: { repo } } };
  const sweepEnv = { ...env, GITHUB_EVENT_NAME: 'pull_request_target' };
  assert.equal(closedPullRequest(closed, sweepEnv), '97');
  assert.throws(() => closedPullRequest({ ...closed, action: 'opened' }, sweepEnv));
  assert.throws(() => closedPullRequest(closed, { ...sweepEnv, GITHUB_REF: 'refs/heads/other' }));
  assert.throws(() => closedPullRequest(closed, { ...sweepEnv, GITHUB_EVENT_NAME: 'push' }));
  assert.throws(() => closedPullRequest(closed, { ...sweepEnv, GITHUB_RUN_ATTEMPT: '2' }));
  const fork = { ...closed, pull_request: { ...closed.pull_request, head: { repo: { ...repo, full_name: 'someone/else' } } } };
  assert.throws(() => closedPullRequest(fork, sweepEnv));
});

test('the close sweep deletes only this PR preview resources, by exact prefix', async () => {
  const PROJECT_ID = 'noisy-wind-48690750';
  const TEMPLATE_ID = 'br-winter-river-b2h8ysln';
  let branches = [
    { id: 'br-child-97', name: 'preview/al-pr97-api-123456', project_id: PROJECT_ID, parent_id: TEMPLATE_ID, default: false, protected: false },
    { id: 'br-other-pr', name: 'preview/al-pr971-api-1', project_id: PROJECT_ID, parent_id: TEMPLATE_ID, default: false, protected: false },
  ];
  const removedBranches = [];
  const removedServices = [];
  const services = [
    { id: 'srv-aaaaaaaaaaaaaaaaaaaa', name: 'al-pr97-api-123456', ownerId: WORKSPACE, type: 'web_service', serviceDetails: { plan: 'free', runtime: 'image' } },
    { id: 'srv-bbbbbbbbbbbbbbbbbbbb', name: 'al-pr971-api-1', ownerId: WORKSPACE, type: 'web_service', serviceDetails: { plan: 'free', runtime: 'image' } },
  ];
  const { fetcher } = mock({
    'GET /v1/owners': () => j([{ owner: { id: WORKSPACE } }]),
    'GET /v1/services': () => j(services.map((service) => ({ service }))),
    'GET /v1/services/srv-aaaaaaaaaaaaaaaaaaaa': () => absent(),
    'DELETE /v1/services/srv-aaaaaaaaaaaaaaaaaaaa': () => { removedServices.push('srv-aaaaaaaaaaaaaaaaaaaa'); return deleted(); },
    [`GET /api/v2/projects/${PROJECT_ID}/branches`]: () => j({ branches }),
    [`DELETE /api/v2/projects/${PROJECT_ID}/branches/br-child-97`]: () => {
      removedBranches.push('br-child-97');
      branches = branches.filter((branch) => branch.id !== 'br-child-97');
      return deleted();
    },
  });
  const swept = await sweep('97', { RENDER_API_KEY: 'fixture-render', NEON_API_KEY: 'fixture-neon' }, { fetcher });
  assert.deepEqual(swept.services, ['al-pr97-api-123456']);
  assert.deepEqual(swept.branches, ['preview/al-pr97-api-123456']);
  assert.deepEqual(removedServices, ['srv-aaaaaaaaaaaaaaaaaaaa']);
  assert.deepEqual(removedBranches, ['br-child-97']);
});

test('the close sweep refuses a Neon branch outside the verified preview template', async () => {
  const PROJECT_ID = 'noisy-wind-48690750';
  const { fetcher } = mock({
    'GET /v1/owners': () => j([{ owner: { id: WORKSPACE } }]),
    'GET /v1/services': () => j([]),
    [`GET /api/v2/projects/${PROJECT_ID}/branches`]: () => j({ branches: [
      { id: 'br-child-97', name: 'preview/al-pr97-api-123456', project_id: PROJECT_ID, parent_id: 'br-other', default: false, protected: false },
    ] }),
  });
  await assert.rejects(sweep('97', { RENDER_API_KEY: 'fixture-render', NEON_API_KEY: 'fixture-neon' }, { fetcher }), /outside the verified preview template/);
});
