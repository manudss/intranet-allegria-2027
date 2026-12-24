#!/usr/bin/env node
// Same-run only. No credentials are printed or returned as workflow outputs.
import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { open, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { planToolsProof } from './plan-neon-tools-proof.mjs';
import { SUITE_PROOF_REF } from './suite-proof-target.mjs';

// Exactly the fields the pinned suite launcher reads from its job settings file.
export const launcherManifestFields = Object.freeze(['issuer', 'intranet_origin', 'id', 'client_secret', 'callback', 'resource', 'entitlement_token']);

export async function prepareToolsRuntime(env) {
  const root = env.RUNNER_TEMP;
  const file = leaf => `${root}/${leaf}`;
  if (!root?.startsWith('/') || root === '/' || env.GITHUB_ACTIONS !== 'true' || env.GITHUB_REPOSITORY !== 'manudss/intranet-allegria-2027' ||
      env.GITHUB_REF !== SUITE_PROOF_REF || env.NEON_TEAM_PROOF_APPLY !== 'isolated-fiction-only' ||
      env.NEON_TEAM_PROOF_SECRET_FILE !== file('neon-team-clients.ndjson') || env.NEON_AUTH_PREVIEW_ENV_FILE !== file('neon-team-runtime.env')) {
    throw new Error('Refusing suite credentials outside the same isolated workflow runner.');
  }
  const plan = planToolsProof(env.NEON_AUTH_APP_ORIGIN, env.NEON_TEAM_PROOF_RUN_ID, env.NEON_BRANCH_ID);
  const read = async (path) => {
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const s = await handle.stat();
      if (!s.isFile() || s.mode & 0o077 || s.uid !== process.getuid() || s.size > 16000) throw new Error('Expected an owner-only suite file.');
      return await handle.readFile('utf8');
    } finally { await handle.close(); }
  };
  const runtimePath = env.NEON_AUTH_PREVIEW_ENV_FILE;
  const runtime = await read(runtimePath);
  const vars = Object.fromEntries(runtime.trimEnd().split('\n').map(x => [x.slice(0, x.indexOf('=')), x.slice(x.indexOf('=') + 1)]));
  const [meta, ...rows] = (await read(env.NEON_TEAM_PROOF_SECRET_FILE)).trimEnd().split('\n').map(x => JSON.parse(x));
  if (vars.NEON_AUTH_SEED_TARGET !== 'disposable-tools-preview' || vars.NEON_AUTH_APP_ORIGIN !== plan.verify.origin ||
      vars.NEON_AUTH_PROOF_RUN_ID !== env.NEON_TEAM_PROOF_RUN_ID || meta.branch !== plan.verify.branch || meta.origin !== plan.verify.origin ||
      meta.issuer !== vars.NEON_AUTH_BASE_URL?.replace(/\/$/, '') || rows.length !== plan.clients.length ||
      Object.keys(vars).some(k => k.startsWith('ALEGRIA_'))) throw new Error('Suite credentials and runtime target disagree. No settings written.');
  const app = [], bridges = {};
  for (const c of plan.clients) {
    const matches = rows.filter(row => row.tool === c.tool);
    const row = matches[0];
    if (matches.length !== 1 || row.callback !== c.body.redirect_uris[0] || row.resource !== c.body.resources[0] ||
        !/^[A-Za-z0-9_.~-]{6,180}$/.test(row.id ?? '') || typeof row.client_secret !== 'string' || row.client_secret.length < 16 ||
        app.some(({ id }) => id === row.id)) throw new Error('Suite registrations do not match the checked callback plan.');
    const token = randomBytes(32).toString('base64url');
    app.push({ tool: c.tool, id: row.id, callback: row.callback, resource: row.resource });
    // The tool name is already the manifest key, so the launcher entry carries only its seven fields.
    bridges[c.tool] = { issuer: meta.issuer, intranet_origin: meta.origin, id: row.id, client_secret: row.client_secret,
      callback: row.callback, resource: row.resource, entitlement_token: token };
  }
  for (const [tool, bridge] of Object.entries(bridges)) {
    if (Object.keys(bridge).length !== launcherManifestFields.length || !launcherManifestFields.every(key => Object.hasOwn(bridge, key))) {
      throw new Error(`Launcher manifest for ${tool} does not match the pinned launcher contract.`);
    }
  }
  const suffix = [`ALEGRIA_TEAM_OAUTH_CLIENTS=${JSON.stringify(app)}`, ...plan.clients.map(c =>
    `ALEGRIA_${c.tool.toUpperCase()}_ACCESS_TOKEN=${bridges[c.tool].entitlement_token}`)].join('\n');
  // This is consumed only by the same job's launcher. It must not be uploaded as an artifact.
  await writeFile(file('neon-team-tools.json'), `${JSON.stringify(bridges)}\n`, { mode: 0o600, flag: 'wx' });
  await writeFile(file('neon-team-render.env'), `${runtime.trimEnd()}\n${suffix}\n`, { mode: 0o600, flag: 'wx' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Never echo exception details here: malformed secret-bearing JSON can appear in parser errors.
  try { await prepareToolsRuntime(process.env); }
  catch { console.error('Could not prepare isolated suite runtime. No credentials printed.'); process.exitCode = 1; }
}
