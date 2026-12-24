import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, chmod, stat, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configureToolsProof } from './configure-neon-tools-proof.mjs';

const now = () => Date.parse('2026-12-24T08:00:00Z');
const project = 'noisy-wind-48690750';
const child = 'br-alone-proof';
const parent = 'br-winter-river-b2h8ysln';
const origin = 'https://al-ts-25-api.onrender.com';
const issuer = 'https://ep-fixture.neonauth.c-6.eu-central-1.aws.neon.tech/allegria_tools_auth_preview/auth';
const root = `/api/v2/projects/${project}/branches/${child}`;

async function fixture(t, change = () => {}) {
  const dir = await mkdtemp(join(tmpdir(), 'team-proof-fixture-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'client-secrets');
  const env = { NEON_TEAM_PROOF_APPLY: 'isolated-fiction-only', NEON_API_KEY: 'fixture-only', NEON_TEAM_PROOF_SECRET_FILE: path,
    NEON_AUTH_APP_ORIGIN: origin, NEON_TEAM_PROOF_RUN_ID: '25', NEON_BRANCH_ID: child };
  const branch = { id: child, name: 'preview/neon-tools-proof-25', parent_id: parent, project_id: project,
    protected: false, default: false, expires_at: '2026-12-24T09:00:00Z' };
  const calls = [];
  const clients = [];
  change(branch, clients);
  let plugin = { enabled: false };
  const fetcher = async (url, opts) => {
    assert.equal(url.origin, 'https://console.neon.tech');
    const { method, body } = opts;
    if (method !== 'GET') calls.push(method);
    let reply;
    if (url.pathname === root) reply = { branch };
    if (url.pathname.endsWith(`/${parent}`)) reply = { branch: { id: parent, name: 'preview/template', project_id: project, default: false } };
    if (url.pathname === `${root}/auth`) reply = { branch_id: child, db_name: 'allegria_tools_auth_preview', auth_provider: 'better_auth', base_url: issuer };
    if (url.pathname === `${root}/auth/domains`) reply = { domains: [{ domain: origin }] };
    if (url.pathname === `${root}/auth/allow_localhost`) reply = { allow_localhost: false };
    if (url.pathname === `${root}/endpoints`) reply = { endpoints: [{ branch_id: child, type: 'read_write', id: 'ep-fixture' }] };
    if (url.pathname === `${root}/auth/plugins/oauth-provider`) {
      if (method === 'PATCH') plugin = JSON.parse(body);
      reply = plugin;
    }
    if (url.pathname === `${root}/auth/oauth-provider/clients`) {
      if (method === 'GET') reply = { clients };
      else {
        const record = { ...JSON.parse(body), client_id: `fixture-${clients.length + 1}`, disabled: false };
        clients.push(record);
        reply = { ...record, client_secret: 'example-fixture-secret' };
      }
    }
    assert.ok(reply, `Unexpected fixture request: ${url.pathname}`);
    return new Response(JSON.stringify(reply));
  };
  return { env, path, calls, options: { fetcher, now } };
}

test('apply is repeatable on one verified child; confidential secrets are written owner-only and not returned', async t => {
  const f = await fixture(t);
  const first = await configureToolsProof(f.env, f.options);
  assert.deepEqual(f.calls, ['PATCH', 'POST', 'POST', 'POST']);
  assert.equal(first.issuer, issuer);
  assert.equal(first.clients.length, 3);
  assert.doesNotMatch(JSON.stringify(first), /client_secret|example-fixture-secret/);
  assert.equal((await stat(f.path)).mode & 0o777, 0o600);
  assert.match(await readFile(f.path, 'utf8'), /client_secret/);
  assert.deepEqual(await configureToolsProof(f.env, f.options), first);
  assert.deepEqual(f.calls, ['PATCH', 'POST', 'POST', 'POST']);
  await chmod(f.path, 0o644);
  await assert.rejects(configureToolsProof(f.env, f.options), /owner-only/);
  assert.deepEqual(f.calls, ['PATCH', 'POST', 'POST', 'POST']);
});

test('wrong branch and an untracked client prevent every remote write', async t => {
  const wrong = await fixture(t, b => { b.name = 'preview/neon-auth-proof-25'; });
  await assert.rejects(configureToolsProof(wrong.env, wrong.options), /Refusing/);
  assert.deepEqual(wrong.calls, []);
  const conflict = await fixture(t, (_b, clients) => { clients.push({ client_id: 'untracked-client' }); });
  await assert.rejects(configureToolsProof(conflict.env, conflict.options), /Untracked/);
  assert.deepEqual(conflict.calls, []);
});
