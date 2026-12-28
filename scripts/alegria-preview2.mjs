import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { createHmac, randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { attestPreviewDatabase, previewProvisionDiagnostic, provisionPreview } from './provision-neon-auth-preview.mjs';

export const REPO = 'manudss/intranet-allegria-2027';
const OWNER_USER = 1046806;
const PREVIEW_ENVIRONMENT = 'alegria-preview2';
export const WORKSPACE = 'tea-dbppb5d9fdbs73f1fqf0';
const PROJECT = 'noisy-wind-48690750';
const TEMPLATE = 'br-winter-river-b2h8ysln';
// Regle A : une preview vit tant que sa PR est ouverte, sans minuteur. Elle n'est
// supprimee qu'a la fermeture de la PR, par le balayage `sweep`.
const PR_PREFIX = (pr) => `al-pr${pr}-`;
const SHA = /^[0-9a-f]{40}$/;
const number = /^[1-9][0-9]{0,18}$/;
const serviceID = /^srv-[a-z0-9]{10,40}$/;
const branchID = /^br-[a-z0-9-]{1,59}$/;
const image = new RegExp(`^ghcr\\.io/${REPO}@sha256:[0-9a-f]{64}$`);
const scoped = (repo) => repo?.full_name === REPO && repo?.owner?.id === OWNER_USER;
const wait = (n) => sleep(n);

export function request(event, e) {
  if (e.GITHUB_ACTIONS !== 'true' || e.GITHUB_REPOSITORY !== REPO || e.GITHUB_REF !== 'refs/heads/main' ||
      e.GITHUB_EVENT_NAME !== 'issue_comment' || e.GITHUB_RUN_ATTEMPT !== '1' || e.GITHUB_ACTOR_ID !== String(OWNER_USER) ||
      !scoped(event.repository) || event.repository.default_branch !== 'main' || event.action !== 'created' ||
      !event.issue?.pull_request || event.issue.state !== 'open' || !number.test(String(event.issue.number)) ||
      event.comment?.body?.trim() !== '/preview2' || event.comment?.author_association !== 'OWNER' ||
      event.comment?.user?.id !== OWNER_USER || event.sender?.id !== OWNER_USER) {
    throw new Error('Only the repository owner can request an exact /preview2 in a PR comment on the trusted default branch.');
  }
  return String(event.issue.number);
}

// Fermeture d'une PR interne : le balayage supprime les previews de cette PR.
// Meme exigence de confiance que la commande : depot scope, branche par defaut, owner.
export function closedPullRequest(event, e) {
  if (e.GITHUB_ACTIONS !== 'true' || e.GITHUB_REPOSITORY !== REPO || e.GITHUB_REF !== 'refs/heads/main' ||
      e.GITHUB_EVENT_NAME !== 'pull_request_target' || e.GITHUB_RUN_ATTEMPT !== '1' ||
      !scoped(event.repository) || event.repository.default_branch !== 'main' || event.action !== 'closed' ||
      !event.pull_request || event.pull_request.state !== 'closed' ||
      !scoped(event.pull_request.base?.repo) || !scoped(event.pull_request.head?.repo) ||
      !number.test(String(event.pull_request.number))) {
    throw new Error('Only a closed internal PR can be swept, from the trusted default branch.');
  }
  return String(event.pull_request.number);
}

// Regle A : suppression a la fermeture de la PR, par prefixe de nom. Aucune ressource
// hors de ce prefixe n'est touchee ; tout ce qui ne correspond pas exactement est refuse.
export async function sweep(pr, e, { fetcher = fetch } = {}) {
  if (!number.test(String(pr))) throw new Error('Expected one exact PR number to sweep.');
  const prefix = PR_PREFIX(pr);
  const renderApi = http('https://api.render.com/v1', e.RENDER_API_KEY, fetcher, 'Render second workspace');
  const owners = await renderApi('GET', '/owners?limit=100');
  if (!owners.some((x) => (x.owner ?? x).id === WORKSPACE)) throw new Error('Render key cannot see the verified second workspace.');
  const services = (await renderApi('GET', `/services?${new URLSearchParams({ ownerId: WORKSPACE, limit: '100' })}`)).map((x) => x.service ?? x);
  const doomed = services.filter((x) => typeof x?.name === 'string' && x.name.startsWith(prefix) && serviceID.test(x.id ?? '') &&
    x.ownerId === WORKSPACE && !x.environmentId && x.type === 'web_service' && x.serviceDetails?.plan === 'free' && x.serviceDetails?.runtime === 'image');
  for (const x of doomed) {
    await renderApi('DELETE', `/services/${x.id}`);
    if (await renderApi('GET', `/services/${x.id}`, undefined, true)) throw new Error(`Render service ${x.name} is still present after DELETE.`);
  }
  const neonApi = http('https://console.neon.tech/api/v2', e.NEON_API_KEY, fetcher, 'Neon');
  const p = `/projects/${PROJECT}`;
  const listed = (await neonApi('GET', `${p}/branches`)).branches.filter((x) => typeof x?.name === 'string' && x.name.startsWith(`preview/${prefix}`));
  const safe = listed.filter((x) => branchID.test(x.id ?? '') && x.project_id === PROJECT && x.parent_id === TEMPLATE && x.default === false && x.protected === false);
  if (safe.length !== listed.length) throw new Error('Refusing to sweep a Neon branch outside the verified preview template.');
  for (const x of safe) await neonApi('DELETE', `${p}/branches/${x.id}`);
  if (safe.length) {
    const left = (await neonApi('GET', `${p}/branches`)).branches.filter((x) => safe.some((y) => y.id === x.id));
    if (left.length) throw new Error('A Neon preview branch is still listed after DELETE.');
  }
  return { services: doomed.map((x) => x.name), branches: safe.map((x) => x.name) };
}

export function target(pr, run, attempt, auth = 'legacy') {
  if (![pr, run, attempt].every((x) => typeof x === 'string' && number.test(x)) || attempt !== '1') throw new Error('Invalid preview run identity.');
  if (!['legacy', 'managed'].includes(auth) || (auth === 'managed' && pr.length > 6)) throw new Error('Unexpected preview2 Auth profile.');
  const name = auth === 'managed' ? `al-pr${pr}-api-${run}` : `al-pr${pr}-full-${run}-${attempt}`;
  if (name.length > 57) throw new Error('The preview service name exceeds its safe length.');
  return { name, origin: `https://${name}.onrender.com`, branch: `preview/${name}` };
}

export function candidate(value, pr, expected) {
  if (String(value?.number) !== pr || value.state !== 'open' || !scoped(value.head?.repo) || !scoped(value.base?.repo) ||
      !SHA.test(value.head?.sha ?? '') || (expected && value.head.sha !== expected)) {
    throw new Error('The internal PR is closed, unavailable, or changed SHA. Request again on the current PR.');
  }
  return value.head.sha;
}


const managedMigration = 'apps/api/src/database/migrations/1792100000000-NeonManagedIdentity.ts';

export async function classify(pr, sha, github) {
  if (!number.test(pr) || !SHA.test(sha)) throw new Error('Expected one exact PR revision.');
  const at = (path) => github('GET', `/repos/${REPO}/contents/${path}?ref=${sha}`, undefined, true);
  const has = (entry) => {
    if (entry === null) return false;
    if (entry?.type !== 'file') throw new Error('Expected a named file at the exact PR revision.');
    return true;
  };
  const [migration, provisioner, annuaire] = (await Promise.all([at(managedMigration),
    at('scripts/provision-neon-auth-preview.mjs'), at('apps/api/src/app/config/full-organization-preview.ts')])).map(has);
  if (migration !== provisioner || (pr === '96' && !migration) || (pr === '97' && !annuaire)) {
    throw new Error('Incomplete managed Auth or annuaire profile at the exact PR revision.');
  }
  return { profile: annuaire ? 'annuaire' : 'standard', auth: migration ? 'managed' : 'legacy' };
}

export async function requirePreviewEnvironment(github) {
  const envPath = `/repos/${REPO}/environments/${PREVIEW_ENVIRONMENT}`;
  const [env, policy] = await Promise.all([github('GET', envPath), github('GET', `${envPath}/deployment-branch-policies`)]);
  const selectors = policy.branch_policies;
  if (env.name !== PREVIEW_ENVIRONMENT || env.deployment_branch_policy?.custom_branch_policies !== true ||
      env.deployment_branch_policy.protected_branches !== false || policy.total_count !== 1 ||
      !Array.isArray(selectors) || selectors.length !== 1 || selectors[0]?.name !== 'main' || selectors[0]?.type !== 'branch') {
    throw new Error('The preview2 environment must allow only the exact main branch, never tags or PR refs.');
  }
}

class HttpFailure extends Error {
  constructor(kind, method, status) {
    super(`${kind} ${method}: HTTP ${status}.`);
    this.status = status;
  }
}

function http(host, key, fetcher, kind) {
  if (!key) throw new Error(`${kind} credential is not configured.`);
  return async (method, path, body, absent = false) => {
    if (!path.startsWith('/') || path.startsWith('//')) throw new Error('Invalid API path.');
    const response = await fetcher(`${host}${path}`, {
      method, redirect: 'error', signal: AbortSignal.timeout(20_000),
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json',
        ...(kind === 'GitHub' ? { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' } : { accept: 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (absent && response.status === 404) return null;
    if (!response.ok) throw new HttpFailure(kind, method, response.status);
    return response.status === 204 ? {} : response.json();
  };
}

export function verifyDbUri(uri, endpoint, pooled, newPassword) {
  const parsed = new URL(uri);
  const label = `${endpoint}${pooled ? '-pooler' : ''}`;
  if (!/^ep-[a-z0-9-]+$/.test(endpoint) || parsed.protocol !== 'postgresql:' || parsed.pathname !== '/neondb' ||
      parsed.username !== 'neondb_owner' || decodeURIComponent(parsed.password) !== newPassword ||
      !/^(?:[a-z0-9-]+\.)+neon\.tech$/.test(parsed.hostname) || parsed.hostname.split('.')[0] !== label ||
      (parsed.port && parsed.port !== '5432') || parsed.hash) throw new Error('Database URI does not match the rotated branch-local credential and expected endpoint.');
  parsed.search = '?sslmode=verify-full';
  return parsed.href;
}

export async function neon(mode, t, e, { fetcher = fetch, now = Date.now, pause = wait, remember = () => {} } = {}) {
  if (e.NEON_PROJECT_ID !== PROJECT || !['create', 'cleanup'].includes(mode)) throw new Error('Expected the verified Alegria Neon project.');
  const api = http('https://console.neon.tech/api/v2', e.NEON_API_KEY, fetcher, 'Neon');
  const p = `/projects/${PROJECT}`;
  const list = async () => (await api('GET', `${p}/branches?search=${encodeURIComponent(t.branch)}`)).branches.filter((x) => x.name === t.branch);
  const valid = (x) => branchID.test(x?.id ?? '') && x.project_id === PROJECT && x.parent_id === TEMPLATE && x.name === t.branch && x.default === false && x.protected === false;
  if (mode === 'cleanup') {
    const id = e.PREVIEW2_CREATED_BRANCH;
    if (!branchID.test(id ?? '')) throw new Error('Cleanup requires this run’s verified Neon create receipt.');
    const read = await api('GET', `${p}/branches/${id}`, undefined, true);
    if (!read) return;
    if (!valid(read.branch) || read.branch.id !== id) throw new Error('Refusing to delete a branch outside this run.');
    await api('DELETE', `${p}/branches/${id}`);
    if ((await list()).some((branch) => branch.id === id)) throw new Error('Neon child is still listed after DELETE.');
    return;
  }
  if ((await list()).length) throw new Error('Refusing to adopt an existing Neon branch.');
  const [{ project }, { branch: source }, { count }] = await Promise.all([
    api('GET', p), api('GET', `${p}/branches/${TEMPLATE}`), api('GET', `${p}/branches/count`),
  ]);
  if (project.id !== PROJECT || source.id !== TEMPLATE || source.name !== 'preview/template' || source.project_id !== PROJECT ||
      source.default !== false || source.protected !== false || source.expires_at) throw new Error('Fictional Neon template not independently verified.');
  let plan = project.owner?.subscription_type;
  if (project.org_id) {
    const matches = (await api('GET', '/users/me/organizations')).organizations.filter((o) => o.id === project.org_id);
    plan = matches.length === 1 ? matches[0].plan : null;
  }
  if (!['free', 'free_v2', 'free_v3'].includes(plan) || !Number.isInteger(count) || count >= 10 ||
      !Number.isFinite(project.compute_time_seconds) || project.compute_time_seconds > 95 * 3600 ||
      !Number.isFinite(project.data_transfer_bytes) || project.data_transfer_bytes > 4_500_000_000) throw new Error('Neon Free allowance not verified.');
  const { branch, operations } = await api('POST', `${p}/branches`, {
    branch: { parent_id: TEMPLATE, name: t.branch, protected: false },
    endpoints: [{ type: 'read_write', autoscaling_limit_min_cu: 0.25, autoscaling_limit_max_cu: 0.25 }],
  });
  if (!valid(branch)) throw new Error('Neon branch create response does not identify the exact child.');
  remember(branch.id);
  // Aucune expiration automatique : la duree de vie est celle de la PR, pas un minuteur.
  if (branch.expires_at) throw new Error('This preview child must not carry an automatic expiry.');
  for (const op of operations ?? []) {
    if (!/^[a-f0-9-]{36}$/.test(op.id)) throw new Error('Invalid Neon operation identity.');
    let state = op.status;
    for (let i = 0; state !== 'finished' && i < 40; i++) {
      if (!['scheduling', 'running'].includes(state)) throw new Error('Neon child creation did not complete.');
      await pause(1500);
      state = (await api('GET', `${p}/operations/${op.id}`)).operation.status;
    }
    if (state !== 'finished') throw new Error('Timed out preparing the fictional Neon child.');
  }
  const children = (await api('GET', `${p}/branches/${branch.id}/endpoints`)).endpoints;
  const usable = children.filter((x) => x.branch_id === branch.id && x.type === 'read_write' && /^ep-[a-z0-9-]+$/.test(x.id));
  if (usable.length !== 1) throw new Error('Could not identify one write endpoint for the child.');
  const ep = usable[0];
  // Never reveal or use the inherited secret. Request a reset on this exact child only.
  if (e.PREVIEW2_AUTH === 'managed') return { values: null };
  const { role } = await api('POST', `${p}/branches/${branch.id}/roles/neondb_owner/reset_password`);
  if (typeof role?.password !== 'string' || role.password.length < 12 || /[\r\n]/.test(role.password)) throw new Error('Child role password reset not verified.');
  const connection = async (pooled) => {
    const query = new URLSearchParams({ branch_id: branch.id, endpoint_id: ep.id, database_name: 'neondb', role_name: 'neondb_owner', pooled: String(pooled) });
    return verifyDbUri((await api('GET', `${p}/connection_uri?${query}`)).uri, ep.id, pooled, role.password);
  };
  return { values: {
    DATABASE_URL: await connection(true), DATABASE_URL_DIRECT: await connection(false), DB_SSL: 'true',
    FAMILY_HEALTH_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    PREVIEW_DEPLOYMENT: 'true', ALEGRIA_FULL_ORGANIZATION_PREVIEW: 'true', CORS_ORIGIN: t.origin,
  } };
}

export async function render(mode, t, e, { fetcher = fetch, values = {}, remember = () => {} } = {}) {
  if (!['preflight', 'create', 'cleanup'].includes(mode)) throw new Error('Invalid Render operation.');
  const api = http('https://api.render.com/v1', e.RENDER_API_KEY, fetcher, 'Render second workspace');
  const owners = await api('GET', '/owners?limit=100');
  if (!owners.some((x) => (x.owner ?? x).id === WORKSPACE)) throw new Error('Render key cannot see the verified second workspace.');
  if (mode !== 'cleanup') {
    const markerRead = await api('GET', '/services/srv-dbppdod9fdbs73f1o5d0');
    const marker = markerRead.service ?? markerRead;
    if (marker.id !== 'srv-dbppdod9fdbs73f1o5d0' || marker.ownerId !== WORKSPACE || marker.name !== 'iam-demo-apps') throw new Error('Render second workspace marker does not match.');
  }
  const valid = (s) => serviceID.test(s?.id ?? '') && s.name === t.name && s.ownerId === WORKSPACE && !s.environmentId &&
    s.type === 'web_service' && s.serviceDetails?.plan === 'free' && s.serviceDetails?.runtime === 'image';
  if (mode === 'cleanup') {
    const id = e.PREVIEW2_CREATED_SERVICE;
    if (!serviceID.test(id ?? '')) throw new Error('Cleanup requires this run’s verified Render create receipt.');
    const path = `/services/${id}`;
    const current = await api('GET', path, undefined, true);
    if (!current) return;
    const s = current.service ?? current;
    if (!valid(s) || s.id !== id) throw new Error('Refusing to delete a service outside the exact second-workspace run.');
    await api('DELETE', path);
    if (await api('GET', path, undefined, true)) throw new Error('The Render service is still present after DELETE.');
    return;
  }
  const services = (await api('GET', `/services?${new URLSearchParams({ ownerId: WORKSPACE, limit: '100' })}`)).map((x) => x.service ?? x);
  if (services.length >= 25 || services.some((s) => s.name === t.name)) throw new Error('Service ceiling or a name collision; no existing service will be adopted.');
  if (mode === 'preflight') return;
  if (!image.test(e.PREVIEW2_RUNTIME_IMAGE ?? '')) throw new Error('Expected the runtime image pinned by its GHCR digest.');
  if (!['legacy', 'managed'].includes(e.PREVIEW2_AUTH ?? 'legacy')) throw new Error('Invalid preview2 Auth profile.');
  const keys = ['DATABASE_URL', 'DB_SSL', 'FAMILY_HEALTH_ENCRYPTION_KEY', 'PREVIEW_DEPLOYMENT', 'CORS_ORIGIN'];
  if (e.PREVIEW2_AUTH === 'managed') {
    keys.push('NEON_AUTH_BASE_URL', 'NEON_AUTH_APP_ORIGIN', 'NEON_AUTH_SERVICE_EMAIL', 'NEON_AUTH_SERVICE_PASSWORD');
    if (values.NEON_AUTH_APP_ORIGIN !== t.origin) throw new Error('Managed runtime origin differs from this exact service.');
  }
  if (e.PREVIEW2_PROFILE === 'annuaire') keys.push('ALEGRIA_FULL_ORGANIZATION_PREVIEW');
  if (keys.some((k) => typeof values[k] !== 'string' || !values[k]) || values.CORS_ORIGIN !== t.origin || values.PREVIEW_DEPLOYMENT !== 'true') throw new Error('Missing isolated runtime settings.');
  const created = await api('POST', '/services', {
    type: 'web_service', name: t.name, ownerId: WORKSPACE, autoDeployTrigger: 'off',
    image: { ownerId: WORKSPACE, imagePath: e.PREVIEW2_RUNTIME_IMAGE },
    envVars: keys.map((key) => ({ key, value: values[key] })),
    serviceDetails: { runtime: 'image', region: 'frankfurt', plan: 'free', healthCheckPath: '/health', envSpecificDetails: {} },
  });
  const s = created.service ?? created;
  if (!valid(s)) throw new Error('Unexpected Render create response; no service will be adopted.');
  remember(s.id);
  if (s.serviceDetails.url !== t.origin) throw new Error('Render did not allocate the exact build origin. The run must clean up without publishing.');
  // The first deploy may already be in progress after create. Do not make multiple paid changes.
  return s.id;
}

export async function smoke(t, profile, { fetcher = fetch, pause = wait, attempts = 36 } = {}) {
  const get = (path) => fetcher(`${t.origin}${path}`, { redirect: 'error', signal: AbortSignal.timeout(12_000) });
  let ready = false;
  for (let i = 0; i < attempts; i++) {
    try { if ((await get('/health')).ok) { ready = true; break; } } catch { /* preview still coming up */ }
    await pause(15_000);
  }
  if (!ready) throw new Error('The expected HTTPS preview did not become healthy.');
  for (const path of ['/', '/m/', '/site/', ...(profile === 'annuaire' ? ['/recette-annuaire'] : [])]) {
    const result = await get(path);
    if (!result.ok || !result.headers.get('content-type')?.includes('text/html') || !/<html/i.test((await result.text()).slice(0, 2000))) throw new Error(`Expected an HTML view at ${path}.`);
  }
  if (profile === 'annuaire') {
    const config = await get('/app-config.json');
    const data = config.ok && await config.json();
    if (!data || data.apiBaseUrl !== '' || data.organizationPreviewOrigin !== t.origin) throw new Error('Annuaire config did not match the exact build origin.');
    if (![401, 403].includes((await get('/api/volunteer-teams')).status)) throw new Error('Annuaire private API did not reject anonymous access.');
  }
  for (const path of ['/api/rehearsal', '/api/rehearsal/run']) {
    if ((await get(path)).status !== 404) throw new Error('Mailman bench routes must not be present.');
  }
}

export async function publish(t, pr, e, { fetcher = fetch, writeSummary, writeLiveLinks, warn = console.warn, now = Date.now } = {}) {
  const profile = e.PREVIEW2_PROFILE;
  if (!['standard', 'annuaire'].includes(profile) || (pr === '97' && profile !== 'annuaire') ||
      !SHA.test(e.PREVIEW2_SHA ?? '') || !serviceID.test(e.PREVIEW2_CREATED_SERVICE ?? '') ||
      !branchID.test(e.PREVIEW2_CREATED_BRANCH ?? '')) {
    throw new Error('Exact preview identity is required before publication.');
  }
  const github = http('https://api.github.com', e.GH_TOKEN, fetcher, 'GitHub');
  candidate(await github('GET', `/repos/${REPO}/pulls/${pr}`), pr, e.PREVIEW2_SHA);
  const authNote = e.PREVIEW2_AUTH === 'managed' ? '\n\nConnexion : identités fictives et mot de passe de recette transmis séparément.' : '';
  const body = `### Preview Alegria, deuxième compte Render\n\nCommit \`${e.PREVIEW2_SHA}\` · données fictives · tant que la PR est ouverte.\n\n[Intranet](${t.origin}/) · [Jour J](${t.origin}/m/) · [Site](${t.origin}/site/)${profile === 'annuaire' ? ` · [Annuaire](${t.origin}/recette-annuaire)` : ''}\n\nAucun envoi de courriel ni banc Mailman. La recette est retirée à la fermeture de la PR, sans minuteur.${authNote}`;
  // The download must carry only viewer-facing links, never resource receipts.
  writeLiveLinks(`${body}\n`);
  // The PR notification is optional and must never discard a healthy lease.
  writeSummary(`${body}\n\nRender: ${e.PREVIEW2_CREATED_SERVICE} · Neon: ${e.PREVIEW2_CREATED_BRANCH}\n`);
  try {
    const comment = await github('POST', `/repos/${REPO}/issues/${pr}/comments`, { body });
    if (!Number.isSafeInteger(comment?.id) || comment.id <= 0) {
      warn('PR comment response did not confirm a comment ID. See the verified-links artifact under this run.');
      return 'without-comment';
    }
    return 'comment-and-summary';
  } catch (error) {
    // Don't output API response bodies, URLs, token details, or system exception text.
    const diagnostic = error instanceof HttpFailure ? `HTTP ${error.status}` : 'response unavailable';
    warn(`PR comment delivery not confirmed (${diagnostic}). See the verified-links artifact under this run; cleanup still follows the normal expiration.`);
    return 'without-comment';
  }
}

function out(values, e) {
  appendFileSync(e.GITHUB_OUTPUT, Object.entries(values).map(([k, value]) => `${k}=${value}\n`).join(''));
}

export function managedDemoPassword(root, t, sha) {
  if (!/^[A-Za-z0-9]{32,128}$/.test(root ?? '') || !SHA.test(sha ?? '') ||
      !/^al-pr[1-9][0-9]{0,5}-api-[1-9][0-9]{0,18}$/.test(t.name)) throw new Error('Missing managed preview2 test credential scope.');
  return createHmac('sha256', root).update(`alegria-preview2/v1:${t.name}:${sha}`).digest('hex');
}

function loadEnvironment(path) {
  const entries = readFileSync(path, 'utf8').trimEnd().split('\n').map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]);
  if (entries.some(([key]) => !/^[A-Z][A-Z0-9_]+$/.test(key)) || new Set(entries.map(([key]) => key)).size !== entries.length) throw new Error('Invalid runtime credentials file.');
  return Object.fromEntries(entries);
}

function saveEnvironment(path, values) {
  if (Object.values(values).some((value) => typeof value !== 'string' || /[\r\n]/.test(value))) throw new Error('Invalid runtime setting.');
  writeFileSync(path, Object.entries(values).map(([k, value]) => `${k}=${value}\n`).join(''), { flag: 'wx', mode: 0o600 });
}

export async function managedSmoke(t, password, fetcher = fetch) {
  if (!/^[A-Za-z0-9]{24,128}$/.test(password ?? '') || !/^https:\/\/al-pr[1-9][0-9]{0,5}-api-[1-9][0-9]{0,18}\.onrender\.com$/.test(t.origin)) {
    throw new Error('Missing verified managed preview2 test target.');
  }
  const send = (path, options = {}) => fetcher(`${t.origin}${path}`, {
    ...options, redirect: 'error', signal: AbortSignal.timeout(15_000),
    headers: { origin: t.origin, ...(options.headers ?? {}) },
  });
  for (const [user, role, adminStatus] of [['admin', 'ADMIN', 200], ['sante', 'HEALTH', 403]]) {
    const login = await send('/api/auth/login', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: `${user}@test.alegria2027.fr`, password }),
    });
    const cookie = login.headers.getSetCookie().filter((item) => item.startsWith('__Secure-neon-auth.session_token=')).map((item) => item.split(';')[0]);
    if (![200, 201].includes(login.status) || cookie.length !== 1) throw new Error('Managed sign-in was not verified.');
    const headers = { cookie: cookie[0] };
    try {
      const me = await send('/api/users/me', { headers });
      if (!me.ok || !/\bno-store\b/.test(me.headers.get('cache-control') ?? '')) throw new Error('Managed session not verified.');
      const { roles } = await me.json();
      if (!Array.isArray(roles) || !roles.includes(role) || (role !== 'ADMIN' && roles.includes('ADMIN')) ||
          (await send('/api/users/admin/people', { headers })).status !== adminStatus) throw new Error('Managed role access not verified.');
    } finally {
      if ((await send('/api/auth/logout', { method: 'POST', headers })).status !== 204 ||
          (await send('/api/users/me', { headers })).status !== 401) throw new Error('Managed sign-out not verified.');
    }
  }
}

async function cli(e) {
  const event = JSON.parse(readFileSync(e.GITHUB_EVENT_PATH, 'utf8'));
  const mode = process.argv[2];
  if (mode === 'sweep') {
    const closing = closedPullRequest(event, e);
    const swept = await sweep(closing, e);
    console.log(`Balayage de la PR ${closing} : ${swept.services.length} service(s) Render, ${swept.branches.length} branche(s) Neon supprimes.`);
    for (const name of swept.services) console.log(`  service ${name}`);
    for (const name of swept.branches) console.log(`  branche ${name}`);
    return;
  }
  const pr = request(event, e);
  if (mode !== 'authorize' && !['legacy', 'managed'].includes(e.PREVIEW2_AUTH)) throw new Error('Unverified authentication profile.');
  const t = target(pr, e.GITHUB_RUN_ID, e.GITHUB_RUN_ATTEMPT, e.PREVIEW2_AUTH);
  const profile = e.PREVIEW2_PROFILE;
  const permit = (x) => /^(standard|annuaire)$/.test(x ?? '') && (pr !== '97' || x === 'annuaire');
  const github = () => http('https://api.github.com', e.GH_TOKEN, fetch, 'GitHub');
  const path = `/repos/${REPO}/pulls/${pr}`;
  const verify = async (expected) => candidate(await github()('GET', path), pr, expected);
  const secrets = `${e.RUNNER_TEMP}/alegria-preview2-runtime.env`;
  if (mode === 'authorize') {
    await requirePreviewEnvironment(github());
    const sha = await verify();
    const info = await classify(pr, sha, github());
    const picked = target(pr, e.GITHUB_RUN_ID, e.GITHUB_RUN_ATTEMPT, info.auth);
    out({ sha, name: picked.name, origin: picked.origin, ...info }, e);
  } else if (mode === 'recheck') {
    if (!SHA.test(e.PREVIEW2_SHA ?? '') || !permit(e.PREVIEW2_PROFILE)) throw new Error('Missing exact authorized candidate.');
    await verify(e.PREVIEW2_SHA);
  } else if (mode === 'require-managed-inputs') {
    if (e.PREVIEW2_AUTH !== 'managed') throw new Error('Unexpected Auth profile.');
    managedDemoPassword(e.PREVIEW2_DEMO_ROOT, t, e.PREVIEW2_SHA);
  } else if (mode === 'neon-create') {
    const result = await neon('create', t, e, { remember: (id) => out({ id }, e) });
    if (result.values) saveEnvironment(secrets, result.values);
  } else if (mode === 'managed-create') {
    if (e.PREVIEW2_AUTH !== 'managed' || !permit(profile)) throw new Error('Unexpected Auth profile.');
    const demoPassword = managedDemoPassword(e.PREVIEW2_DEMO_ROOT, t, e.PREVIEW2_SHA);
    let phase = 'input';
    try {
      const vars = await provisionPreview({ ...e, PR_NUMBER: pr, NEON_BRANCH_ID: e.PREVIEW2_CREATED_BRANCH,
        NEON_AUTH_PREVIEW2_RUN: e.GITHUB_RUN_ID,
        NEON_AUTH_PROVISION_SCOPE: 'fictional-preview-only', NEON_AUTH_APP_ORIGIN: t.origin,
      }, { attestDatabase: attestPreviewDatabase, observeStage: (stage) => { phase = stage; } });
      phase = 'runtime-file';
      saveEnvironment(secrets, { ...vars, GITHUB_ACTIONS: 'true', NEON_AUTH_HOSTED_DEMO_SEED_PASSWORD: demoPassword,
        FAMILY_HEALTH_ENCRYPTION_KEY: randomBytes(32).toString('base64'), PREVIEW_DEPLOYMENT: 'true',
        ALEGRIA_FULL_ORGANIZATION_PREVIEW: 'true', CORS_ORIGIN: t.origin });
    } catch (error) {
      console.error(previewProvisionDiagnostic(phase, error));
      throw error;
    }
  } else if (mode === 'neon-cleanup') await neon('cleanup', t, e);
  else if (mode === 'render-preflight') await render('preflight', t, e);
  else if (mode === 'render-create') {
    if (!permit(e.PREVIEW2_PROFILE)) throw new Error('Unexpected preview profile.');
    const values = loadEnvironment(secrets);
    await render('create', t, e, { values, remember: (id) => out({ id }, e) });
  } else if (mode === 'render-cleanup') await render('cleanup', t, e);
  else if (mode === 'smoke') {
    if (!permit(e.PREVIEW2_PROFILE)) throw new Error('Unexpected preview profile.');
    await smoke(t, profile);
  } else if (mode === 'managed-smoke') {
    if (e.PREVIEW2_AUTH !== 'managed') throw new Error('Unexpected Auth profile.');
    await managedSmoke(t, managedDemoPassword(e.PREVIEW2_DEMO_ROOT, t, e.PREVIEW2_SHA));
  } else if (mode === 'publish') {
    await publish(t, pr, e, {
      writeSummary: (markdown) => appendFileSync(e.GITHUB_STEP_SUMMARY, markdown),
      writeLiveLinks: (markdown) => writeFileSync(`${e.RUNNER_TEMP}/alegria-preview2-verified-links.md`, markdown, { flag: 'wx', mode: 0o600 }),
    });
  } else throw new Error('Unknown preview2 step.');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // Avoid error cause dumps (a failed URL parser could otherwise print a credential).
  await cli(process.env).catch(() => { console.error(`Preview2 step ${process.argv[2]} failed; no fallback will run. Check request, access and exact run receipts.`); process.exitCode = 1; });
}
