import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { prepareToolsRuntime, launcherManifestFields } from './prepare-neon-tools-runtime.mjs';
import { planToolsProof } from './plan-neon-tools-proof.mjs';
import { loadJobSettings } from './fixtures/launcher-job-settings.mjs';

async function setup(t, { mismatch = false, mode = 0o600 } = {}) {
  const root = await mkdtemp(`${tmpdir()}/suite-runtime-`);
  t.after(() => rm(root, { recursive: true, force: true }));
  const origin = 'https://al-ts-42-api.onrender.com', branch = 'br-suite-only';
  const issuer = 'https://ep-tools.neonauth.region.aws.neon.tech/allegria_tools_auth_preview/auth';
  const env = {
    RUNNER_TEMP: root, GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'manudss/intranet-allegria-2027',
    GITHUB_REF: 'refs/heads/feat/alegria-tools-proof-runner', NEON_TEAM_PROOF_APPLY: 'isolated-fiction-only',
    NEON_TEAM_PROOF_RUN_ID: '42', NEON_BRANCH_ID: branch, NEON_AUTH_APP_ORIGIN: origin,
    NEON_TEAM_PROOF_SECRET_FILE: `${root}/neon-team-clients.ndjson`, NEON_AUTH_PREVIEW_ENV_FILE: `${root}/neon-team-runtime.env`,
  };
  const rows = planToolsProof(origin, '42', branch).clients.map(c => ({
    tool: c.tool, id: `id-test-${c.tool}`, callback: c.body.redirect_uris[0], resource: c.body.resources[0],
    client_secret: `fake-secret-only-for-${c.tool}`,
  }));
  if (mismatch) rows[1].callback = 'https://wrong.example.test/auth/callback';
  await writeFile(env.NEON_AUTH_PREVIEW_ENV_FILE, `NEON_AUTH_APP_ORIGIN=${origin}\nNEON_AUTH_BASE_URL=${issuer}\nNEON_AUTH_SEED_TARGET=disposable-tools-preview\nNEON_AUTH_PROOF_RUN_ID=42\n`, { mode });
  await writeFile(env.NEON_TEAM_PROOF_SECRET_FILE, [{ branch, origin, issuer }, ...rows].map(x => JSON.stringify(x)).join('\n'), { mode });
  return { env, root, rows };
}

test('same job splits OAuth client secrets from Render runtime using private local files', async t => {
  const { env, root, rows } = await setup(t);
  await prepareToolsRuntime(env);
  const app = await readFile(`${root}/neon-team-render.env`, 'utf8');
  const launcher = JSON.parse(await readFile(`${root}/neon-team-tools.json`, 'utf8'));
  assert.equal(Object.keys(launcher).length, 3);
  const tokens = new Set();
  for (const row of rows) {
    assert.equal(launcher[row.tool].client_secret, row.client_secret);
    assert.equal(launcher[row.tool].callback, row.callback);
    assert(!app.includes(row.client_secret));
    assert(app.includes(row.id));
    const token = launcher[row.tool].entitlement_token;
    tokens.add(token);
    assert(app.includes(`ALEGRIA_${row.tool.toUpperCase()}_ACCESS_TOKEN=${token}`));
  }
  assert.equal(tokens.size, 3);
  for (const row of rows) assert.deepEqual(Object.keys(launcher[row.tool]).sort(), [...launcherManifestFields].sort());
  for (const name of ['neon-team-render.env', 'neon-team-tools.json']) assert.equal((await stat(`${root}/${name}`)).mode & 0o777, 0o600);
});

test('the pinned launcher reader accepts the produced manifest and refuses an extra field', async t => {
  const { env, root } = await setup(t);
  await prepareToolsRuntime(env);
  const issuer = 'https://ep-tools.neonauth.region.aws.neon.tech/allegria_tools_auth_preview/auth';
  const intranetOrigin = 'https://al-ts-42-api.onrender.com';
  const settings = loadJobSettings(`${root}/neon-team-tools.json`, { issuer, intranetOrigin });
  assert.deepEqual(Object.keys(settings).sort(), ['cloud', 'mailpit', 'visio']);
  for (const tool of ['cloud', 'visio', 'mailpit']) {
    assert.equal(settings[tool].issuer, issuer);
    assert.equal(settings[tool].intranetOrigin, intranetOrigin);
    assert.equal(settings[tool].callback, `https://${tool}.suite-rehearsal.invalid/auth/callback`);
    assert.equal(settings[tool].resource, `https://${tool}.suite-rehearsal.invalid/`);
  }
  const produced = JSON.parse(await readFile(`${root}/neon-team-tools.json`, 'utf8'));
  for (const name of Object.keys(produced)) produced[name] = { ...produced[name], tool: name };
  await writeFile(`${root}/neon-team-tools-extra.json`, `${JSON.stringify(produced)}\n`, { mode: 0o600 });
  assert.throws(() => loadJobSettings(`${root}/neon-team-tools-extra.json`, { issuer, intranetOrigin }));
  assert.throws(() => loadJobSettings(`${root}/neon-team-tools.json`, { issuer, intranetOrigin: `${intranetOrigin}/path` }));
});

test('refuses incorrect callbacks, permissions or workflow with no runtime handoff', async t => {
  const { env, root } = await setup(t, { mismatch: true });
  await assert.rejects(prepareToolsRuntime(env));
  await assert.rejects(prepareToolsRuntime({ ...env, GITHUB_REF: 'refs/heads/main' }));
  await assert.rejects(stat(`${root}/neon-team-tools.json`), { code: 'ENOENT' });
  const other = await setup(t, { mode: 0o644 });
  await assert.rejects(prepareToolsRuntime(other.env));
  await assert.rejects(stat(`${other.root}/neon-team-tools.json`), { code: 'ENOENT' });
});
