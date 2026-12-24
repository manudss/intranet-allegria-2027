#!/usr/bin/env node
// Only an already isolated, unexpired Neon child can be configured.
// Management access is step-local; client secrets go only to an owner-only local file.
import { open } from 'node:fs/promises';
import { constants } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { planToolsProof } from './plan-neon-tools-proof.mjs';

const consoleOrigin = 'https://console.neon.tech';
const project = 'noisy-wind-48690750';
const projectPath = `/api/v2/projects/${project}`;

export async function configureToolsProof(env, { fetcher = fetch, now = Date.now } = {}) {
  if (env.NEON_TEAM_PROOF_APPLY !== 'isolated-fiction-only' || !env.NEON_API_KEY || !env.NEON_TEAM_PROOF_SECRET_FILE?.startsWith('/')) {
    throw new Error('Requires explicit isolated operator approval, scoped key and local private output file.');
  }
  const plan = planToolsProof(env.NEON_AUTH_APP_ORIGIN, env.NEON_TEAM_PROOF_RUN_ID, env.NEON_BRANCH_ID);
  const { branch, exactName, template, authDatabase, origin } = plan.verify;
  const root = `${projectPath}/branches/${branch}`;
  const api = async (method, path, body) => {
    const url = new URL(path, consoleOrigin);
    if (url.origin !== consoleOrigin || url.username || url.password) throw new Error('Unverified Neon API origin.');
    const response = await fetcher(url, {
      method, redirect: 'error', signal: AbortSignal.timeout(12000),
      headers: { authorization: `Bearer ${env.NEON_API_KEY}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const endpoint = url.pathname.endsWith('/auth/oauth-provider/clients') ? 'OAuth clients' :
      url.pathname.endsWith('/auth/plugins/oauth-provider') ? 'OAuth provider' : 'branch attestation';
    if (!response.ok) throw new Error(`Neon ${endpoint} ${method}: HTTP ${response.status}. Verify actual state before retrying.`);
    try { return await response.json(); } catch { throw new Error(`Neon API ${method} did not return valid JSON.`); }
  };
  const [{ branch: child }, { branch: parent }, auth, { endpoints }, { domains }, { allow_localhost }] = await Promise.all([
    api('GET', root), api('GET', `${projectPath}/branches/${template}`), api('GET', `${root}/auth`), api('GET', `${root}/endpoints`),
    api('GET', `${root}/auth/domains`), api('GET', `${root}/auth/allow_localhost`),
  ]);
  const expires = Date.parse(child?.expires_at ?? '');
  const writable = endpoints?.filter(ep => ep.branch_id === branch && ep.type === 'read_write') ?? [];
  const base = new URL(auth?.base_url ?? '');
  if (child?.id !== branch || child.name !== exactName || child.project_id !== project || child.parent_id !== template ||
      child.protected !== false || child.default !== false || !Number.isFinite(expires) || expires <= now() + 10 * 60_000 || expires > now() + 240 * 60_000 ||
      parent?.id !== template || parent.name !== 'preview/template' || parent.project_id !== project || parent.default !== false ||
      auth.branch_id !== branch || auth.db_name !== authDatabase || auth.auth_provider !== 'better_auth' || allow_localhost !== false ||
      !Array.isArray(domains) || domains.length !== 1 || domains[0]?.domain !== origin || writable.length !== 1 || !/^ep-[a-z0-9-]+$/.test(writable[0].id) ||
      base.protocol !== 'https:' || base.username || base.password || base.port || base.search || base.hash ||
      !base.hostname.startsWith(`${writable[0].id}.neonauth.`) || !base.hostname.endsWith('.neon.tech') ||
      base.pathname.replace(/\/$/, '') !== `/${authDatabase}/auth`) {
    throw new Error('Refusing a non-dedicated, expired, nearly expired, or unverified child.');
  }
  const issuer = base.href.replace(/\/$/, '');
  const active = await api('GET', plan.configure.url);
  const expected = plan.configure.body;
  const identifiers = list => (list ?? []).map(x => x.identifier).sort().join('\n');
  function match(value) {
    return value?.enabled === true && value.login_page === expected.login_page && value.consent_page === expected.consent_page &&
      !value.mcp?.resource && identifiers(value.resources) === identifiers(expected.resources);
  }
  if (active.enabled && !match(active)) throw new Error('An OAuth provider with other settings is already enabled. No changes made.');

  const path = env.NEON_TEAM_PROOF_SECRET_FILE;
  let rows;
  let destination;
  try {
    destination = await open(path, constants.O_RDWR | constants.O_APPEND | constants.O_NOFOLLOW);
    try {
      const stat = await destination.stat();
      if (!stat.isFile() || stat.mode & 0o077 || stat.uid !== process.getuid?.()) throw new Error('Output file is not an owner-only regular file.');
      let prior;
      try { prior = (await destination.readFile('utf-8')).trim().split('\n').map(line => JSON.parse(line)); }
      catch { throw new Error('Unreadable private client file; inspect securely before retrying.'); }
      if (prior[0]?.branch !== branch || prior[0]?.issuer !== issuer || prior[0]?.origin !== origin) throw new Error('Output file belongs to another run.');
      rows = prior.slice(1);
    } catch (err) { await destination.close(); throw err; }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    destination = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try {
      await destination.writeFile(`${JSON.stringify({ branch, issuer, origin })}\n`);
      await destination.sync();
    } catch (err) { await destination.close(); throw err; }
    rows = [];
  }
  try {
    const initial = await api('GET', plan.clients[0].url);
    const knownIds = new Set(rows.map(row => row.id));
    if (!Array.isArray(initial.clients) || initial.clients.length !== knownIds.size || initial.clients.some(x => !knownIds.has(x.client_id))) {
      throw new Error('Untracked existing clients detected. No provider changes made.');
    }
    if (!match(active) && !match(await api('PATCH', plan.configure.url, expected))) throw new Error('Provider did not return the expected configuration.');
    for (const c of plan.clients) {
      const list = await api('GET', c.url);
      const known = Array.isArray(list) ? list : list.clients;
      if (!Array.isArray(known)) throw new Error('Could not verify the client list.');
      const candidates = known.filter(x => x.name === c.body.name);
      const same = r => r?.type === 'confidential' && r.skip_consent === false && r.disabled === false &&
        r.redirect_uris?.length === 1 && r.redirect_uris[0] === c.body.redirect_uris[0] && r.resources?.length === 1 && r.resources[0] === c.body.resources[0];
      const saved = rows.filter(x => x.tool === c.tool);
      if (candidates.length !== saved.length || candidates.length > 1 || (saved.length && (!same(candidates[0]) || candidates[0].client_id !== saved[0].id))) {
        throw new Error(`Existing ${c.tool} client needs manual verification; no duplicate client created.`);
      }
      if (saved.length) continue;
      const created = await api('POST', c.url, c.body);
      if (!same(created) || !/^[A-Za-z0-9_.~-]{6,180}$/.test(created.client_id ?? '') || typeof created.client_secret !== 'string' || created.client_secret.length < 16) {
        throw new Error(`Unexpected registration for ${c.tool}. Check actual state before retrying.`);
      }
      const row = { tool: c.tool, id: created.client_id, callback: c.body.redirect_uris[0], resource: c.body.resources[0], client_secret: created.client_secret };
      await destination.writeFile(`${JSON.stringify(row)}\n`);
      await destination.sync();
      rows.push(row);
    }
  } finally { await destination.close(); }
  return { issuer, expiresAt: new Date(expires).toISOString(), clients: rows.map(({ tool, id, callback, resource }) => ({ tool, id, callback, resource })) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(await configureToolsProof(process.env))); }
  catch (err) { console.error(err.message); process.exitCode = 1; }
}
