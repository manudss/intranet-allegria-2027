#!/usr/bin/env node
import { randomBytes } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { planToolsProof } from './plan-neon-tools-proof.mjs';
import { SUITE_PROOF_REF, SUITE_RENDER_WORKSPACE, SUITE_RENDER_MARKER_SERVICE, SUITE_RENDER_SERVICE_CEILING } from './suite-proof-target.mjs';

const repository = 'manudss/intranet-allegria-2027';
const imagePattern = /^ghcr\.io\/manudss\/intranet-allegria-2027@sha256:[a-f0-9]{64}$/;
const suiteLabels = ['ALEGRIA_TEAM_OAUTH_CLIENTS', 'ALEGRIA_NEXTCLOUD_ACCESS_TOKEN', 'ALEGRIA_JITSI_ACCESS_TOKEN', 'ALEGRIA_MAILPIT_ACCESS_TOKEN'];
const labels = ['DATABASE_URL', 'DB_SSL', 'NEON_AUTH_BASE_URL', 'NEON_AUTH_APP_ORIGIN', 'NEON_AUTH_SERVICE_EMAIL', 'NEON_AUTH_SERVICE_PASSWORD', 'FAMILY_HEALTH_ENCRYPTION_KEY'];

export async function renderPreview(mode, e, { fetcher = fetch, values = {} } = {}) {
  const pr = e.PR_NUMBER ?? '';
  const run = e.GITHUB_RUN_ID ?? '';
  const attempt = e.GITHUB_RUN_ATTEMPT ?? '';
  const suite = e.NEON_TEAM_PROOF_APPLY === 'isolated-fiction-only' && e.GITHUB_REF === SUITE_PROOF_REF;
  if (e.NEON_TEAM_PROOF_APPLY && !suite) throw new Error('Refusing unauthorised suite target.');
  const hostedPilot = e.GITHUB_REF === 'refs/heads/feat/neon-managed-auth' && e.NEON_AUTH_HOSTED_PILOT === 'true';
  const pilot = e.GITHUB_ACTIONS === 'true' && (suite || hostedPilot) && !pr &&
    /^[1-9][0-9]{0,18}$/.test(run) && /^[1-9][0-9]{0,4}$/.test(attempt) &&
    // The tools proof lives in the second workspace, which has no environment; the mail pilot keeps the first.
    (suite
      ? e.RENDER_OWNER_ID === SUITE_RENDER_WORKSPACE && !e.RENDER_ENVIRONMENT_ID
      : e.RENDER_OWNER_ID === 'tea-dagn51gu01pc738kbmgg' && e.RENDER_ENVIRONMENT_ID === 'evm-dbhn6u8ae00c73e74u8g');
  // The suite generates its own fictional seed credential on the runner: this mode reads no Render state.
  const seedOnly = mode === 'seed';
  if ((suite && !pilot) || !(pilot ? ['reserve', 'seed', 'credential', 'deploy', 'cleanup'] : ['reserve', 'credential', 'deploy']).includes(mode) || e.GITHUB_REPOSITORY !== repository ||
    (!pilot && (!/^[1-9][0-9]{0,5}$/.test(pr) || e.RENDER_NEON_AUTH_FREE_PILOT !== 'approved')) ||
    !/^tea-[a-z0-9]+$/.test(e.RENDER_OWNER_ID ?? '') ||
    (suite ? Boolean(e.RENDER_ENVIRONMENT_ID) : !/^(env|evm)-[a-z0-9]+$/.test(e.RENDER_ENVIRONMENT_ID ?? '')) ||
    (!seedOnly && (!e.RENDER_API_KEY || !imagePattern.test(e.PREVIEW_IMAGE ?? '')))) {
    throw new Error('A verified Alegria Render workspace, development environment and explicit free pilot gate are required.');
  }
  if (seedOnly) {
    if (!suite) throw new Error('Refusing a generated seed credential outside the suite proof.');
    return { password: randomBytes(24).toString('hex') };
  }
  const name = pilot ? `al-${suite ? 'ts' : 'na'}-${run}${attempt.padStart(5, '0')}-api` : `al-pr${pr}-api`;
  const origin = new RegExp(`^https://${name}(?:-[a-z0-9]+)?\\.onrender\\.com$`);
  const api = async (method, path, body, allowAbsent = false) => {
    const response = await fetcher(new URL(`/v1${path}`, 'https://api.render.com'), {
      method, redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { authorization: `Bearer ${e.RENDER_API_KEY}`, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (allowAbsent && response.status === 404) return null;
    if (!response.ok) throw new Error(`Render ${method} ${path.split('?')[0]}: HTTP ${response.status}. No paid fallback.`);
    return response.status === 204 ? {} : response.json();
  };
  const owners = await api('GET', '/owners');
  if (!owners.some((item) => (item.owner ?? item).id === e.RENDER_OWNER_ID)) throw new Error('Render owner was not verified.');
  if (suite) {
    const workspace = (await api('GET', `/services?${new URLSearchParams({ ownerId: SUITE_RENDER_WORKSPACE, limit: '100' })}`))
      .map((item) => item.service ?? item);
    if (!workspace.some((service) => service.id === SUITE_RENDER_MARKER_SERVICE && service.name === 'iam-demo-apps')) {
      throw new Error('The second Render workspace marker was not verified.');
    }
    if (workspace.length >= SUITE_RENDER_SERVICE_CEILING) throw new Error('The second Render workspace service ceiling is reached. No paid fallback.');
  }
  const verify = (service) => {
    if (!/^srv-[a-z0-9]+$/.test(service.id) || service.name !== name || service.ownerId !== e.RENDER_OWNER_ID ||
      (suite ? Boolean(service.environmentId) : service.environmentId !== e.RENDER_ENVIRONMENT_ID) || service.type !== 'web_service' ||
      service.serviceDetails?.runtime !== 'image' || service.serviceDetails?.plan !== 'free' ||
      !origin.test(service.serviceDetails?.url ?? '')) throw new Error('Not the verified free image service for this PR.');
    return service;
  };
  const listed = async () => (await api('GET', `/services?${new URLSearchParams({ ownerId: e.RENDER_OWNER_ID, name, limit: '100' })}`))
    .map((item) => item.service ?? item).filter((service) => service.name === name);
  if (mode === 'cleanup') {
    const candidates = await listed();
    if (candidates.length === 0) return null;
    if (candidates.length !== 1) throw new Error('Ambiguous disposable Render service name.');
    const service = verify(candidates[0]);
    if (e.PREVIEW_RENDER_SERVICE_ID && service.id !== e.PREVIEW_RENDER_SERVICE_ID) throw new Error('Exact service ID mismatch.');
    const path = `/services/${service.id}`;
    await api('DELETE', path);
    if (await api('GET', path, undefined, true) || (await listed()).some((item) => item.id === service.id)) throw new Error('Deleted Render service is still visible.');
    return { id: service.id };
  }
  if (mode === 'reserve') {
    if ((await listed()).length) throw new Error('PR service already exists. Refusing to adopt it.');
    const response = await api('POST', '/services', {
      type: 'web_service', name, ownerId: e.RENDER_OWNER_ID,
      ...(suite ? {} : { environmentId: e.RENDER_ENVIRONMENT_ID }),
      autoDeployTrigger: 'off', image: { ownerId: e.RENDER_OWNER_ID, imagePath: e.PREVIEW_IMAGE },
      // Initial start is deliberately stopped; it gets no DB URL or auth credentials yet.
      envVars: [{ key: 'NEON_AUTH_PREVIEW_LOCK', value: 'awaiting-configuration' }],
      serviceDetails: { runtime: 'image', plan: 'free', region: 'frankfurt', healthCheckPath: '/health', envSpecificDetails: {} },
    });
    const created = verify(response.service ?? response);
    return { id: created.id, url: created.serviceDetails.url };
  }
  if (!/^srv-[a-z0-9]+$/.test(e.PREVIEW_RENDER_SERVICE_ID ?? '')) throw new Error('Exact reserved service ID required.');
  const path = `/services/${e.PREVIEW_RENDER_SERVICE_ID}`;
  const response = await api('GET', path);
  const service = verify(response.service ?? response);
  const vars = await api('GET', `${path}/env-vars`);
  if (!vars.some((item) => (item.envVar ?? item).key === 'NEON_AUTH_PREVIEW_LOCK') || vars.some((item) => (item.envVar ?? item).key === 'DATABASE_URL')) {
    throw new Error('Refusing a service that is not the fresh reserved preview.');
  }
  if (mode === 'credential') {
    const credentials = vars.map((item) => item.envVar ?? item).filter(({ key }) => key === 'NEON_AUTH_HOSTED_DEMO_SEED_PASSWORD');
    const password = credentials[0]?.value;
    if (credentials.length !== 1 || !/^[A-Za-z0-9]{24,128}$/.test(password ?? '')) throw new Error('The private hosted seed credential was not supplied correctly.');
    return { password };
  }
  if (values.NEON_AUTH_APP_ORIGIN !== service.serviceDetails.url || labels.some((key) => !values[key])) {
    throw new Error('Credentials do not come from the verified disposable preview configuration.');
  }
  if (suite) {
    const issuer = new URL(values.NEON_AUTH_BASE_URL);
    const clientRows = JSON.parse(values[suiteLabels[0]] ?? '[]');
    const plan = planToolsProof(values.NEON_AUTH_APP_ORIGIN, `${run}${attempt.padStart(5, '0')}`, e.NEON_BRANCH_ID);
    const expected = new Map(plan.clients.map(c => [c.tool, c.body]));
    const ids = new Set();
    const match = (c) => {
      if (!c || typeof c !== 'object' || Object.keys(c).sort().join(',') !== 'callback,id,resource,tool' ||
          !/^[A-Za-z0-9_.~-]{6,180}$/.test(c.id) || ids.has(c.id) ||
          c.callback !== expected.get(c.tool)?.redirect_uris[0] || c.resource !== expected.get(c.tool)?.resources[0]) return false;
      ids.add(c.id);
      return true;
    };
    const tokens = suiteLabels.slice(1).map(key => values[key]);
    if (issuer.protocol !== 'https:' || issuer.pathname !== '/allegria_tools_auth_preview/auth' ||
        !issuer.hostname.endsWith('.neon.tech') || issuer.username || issuer.password || issuer.port || issuer.hash || issuer.search ||
        !Array.isArray(clientRows) || clientRows.length !== 3 || !clientRows.every(match) ||
        clientRows.map(c => c.tool).sort().join(',') !== 'jitsi,mailpit,nextcloud' ||
        tokens.some(token => !/^[A-Za-z0-9_-]{32,160}$/.test(token ?? '')) || new Set(tokens).size !== 3 ||
        values.NEON_AUTH_EMAIL_LINKS_MODE) throw new Error('Refusing incomplete or non-isolated suite runtime settings.');
  }
  const emailMode = values.NEON_AUTH_EMAIL_LINKS_MODE;
  if (emailMode && emailMode !== 'capture') throw new Error('Only private captured auth email is allowed in preview.');
  const expiry = Date.parse(e.NEON_AUTH_PILOT_EXPIRES_AT ?? '');
  if (pilot && (!Number.isFinite(expiry) || expiry <= Date.now() || expiry > Date.now() + 240 * 60_000)) throw new Error('A bounded Render pilot expiration is required.');
  await api('PUT', `${path}/env-vars`, [
    ...labels.map((key) => ({ key, value: values[key] })),
    ...(suite ? [{ key: 'ALEGRIA_TEAM_OAUTH_MODE', value: 'fictional-probe' }, ...suiteLabels.map(key => ({ key, value: values[key] }))] : []),
    ...(pilot ? [{ key: 'NEON_AUTH_PILOT_EXPIRES_AT', value: e.NEON_AUTH_PILOT_EXPIRES_AT }] : []),
    ...(emailMode ? [{ key: 'NEON_AUTH_EMAIL_LINKS_MODE', value: emailMode }] : []),
    { key: 'PREVIEW_DEPLOYMENT', value: 'true' },
    { key: 'NEON_AUTH_PREVIEW_LOCK', value: 'configured' },
    { key: 'CORS_ORIGIN', value: service.serviceDetails.url },
  ]);
  const committed = await api('GET', `${path}/env-vars`);
  if (committed.some((item) => (item.envVar ?? item).key === 'NEON_AUTH_HOSTED_DEMO_SEED_PASSWORD')) throw new Error('Seed credential was not removed from the service.');
  const deployed = await api('POST', `${path}/deploys`, { imageUrl: e.PREVIEW_IMAGE, clearCache: 'do_not_clear' });
  return { id: service.id, url: service.serviceDetails.url, deployId: deployed.id };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv[2];
  const e = process.env;
  const values = mode === 'deploy' ? Object.fromEntries(readFileSync(e.NEON_AUTH_PREVIEW_ENV_FILE, 'utf8').trimEnd().split('\n')
    .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)])) : {};
  const info = await renderPreview(mode, e, { values });
  if (mode === 'cleanup') {
    console.log(info ? `Deleted and verified absence of the exact disposable Render service ${info.id}.` : 'No disposable Render service for this run exists.');
  } else if (mode === 'credential' || mode === 'seed') {
    if (!e.NEON_AUTH_PILOT_SEED_FILE?.startsWith('/')) throw new Error('A private seed credential file path is required.');
    writeFileSync(e.NEON_AUTH_PILOT_SEED_FILE, `NEON_AUTH_HOSTED_DEMO_SEED_PASSWORD=${info.password}\n`, { flag: 'wx', mode: 0o600 });
    console.log(mode === 'seed' ? 'Generated the private fictional seed credential without printing it.' : 'Received the private seed credential without printing it.');
  } else {
    if (!e.GITHUB_OUTPUT) throw new Error('Expected GitHub workflow output path.');
    appendFileSync(e.GITHUB_OUTPUT, `service_id=${info.id}\nurl=${info.url}\n`);
    console.log(mode === 'reserve' ? 'Reserved one free preview service; no credentials configured.' : 'Requested deployment on the verified free preview service.');
  }
}
