import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const ownerId = 'tea-dbppb5d9fdbs73f1fqf0';
const repo = 'manudss/intranet-allegria-2027';
export const nameOf = (run, attempt) => `alegria-mailman-pr97-${run}-${attempt}`;
const idPattern = /^srv-[a-z0-9]+$/;
const digestPattern = /^ghcr\.io\/manudss\/intranet-allegria-2027@sha256:[a-f0-9]{64}$/;
const expiryAt = (now) => new Date(now + 2 * 3600_000).toISOString().replace(/\.\d{3}Z$/, 'Z');

export async function pilot(mode, e, { request = fetch, sleep = wait, now = Date.now, state }) {
  const { GITHUB_RUN_ID: run, GITHUB_RUN_ATTEMPT: attempt, PREVIEW_IMAGE: image } = e;
  if (!['deploy', 'cleanup'].includes(mode) || e.GITHUB_ACTIONS !== 'true' || e.GITHUB_EVENT_NAME !== 'push' ||
      e.GITHUB_REPOSITORY !== repo || e.GITHUB_REF !== 'refs/heads/ops/mailman-pr97-preview2' || e.GITHUB_ACTOR !== 'manudss' ||
      !/^[1-9][0-9]{0,19}$/.test(run ?? '') || !/^[1-9][0-9]{0,5}$/.test(attempt ?? '') ||
      !digestPattern.test(image ?? '') || !e.RENDER_API_KEY || !state) throw new Error('Exact protected preview2 workflow required.');
  const known = state.get();
  if (mode === 'cleanup' && !known) return null;
  const name = nameOf(run, attempt);
  const host = `${name}.onrender.com`;
  const api = async (method, path, body, absent = false) => {
    const res = await request(new URL(`/v1${path}`, 'https://api.render.com'), {
      method, headers: { authorization: `Bearer ${e.RENDER_API_KEY}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 404 && absent) return null;
    if (!res.ok) throw new Error(`Render ${method} HTTP ${res.status}; no paid fallback.`);
    if (res.status === 204) return {};
    return res.json();
  };
  const owners = await api('GET', '/owners');
  const markerRead = await api('GET', '/services/srv-dbppdod9fdbs73f1o5d0');
  const marker = markerRead.service ?? markerRead;
  if (!owners.some((entry) => (entry.owner ?? entry).id === ownerId) || marker.ownerId !== ownerId ||
      marker.id !== 'srv-dbppdod9fdbs73f1o5d0' || marker.name !== 'iam-demo-apps') throw new Error('Second Render workspace not verified.');
  const verify = (row, allowUnexpectedHost = false) => {
    const s = row.service ?? row;
    if (!idPattern.test(s.id) || s.name !== name || s.ownerId !== ownerId || s.environmentId || s.type !== 'web_service' ||
        s.serviceDetails?.runtime !== 'image' || s.serviceDetails?.plan !== 'free' ||
        (!allowUnexpectedHost && s.serviceDetails?.url !== `https://${host}`)) throw new Error('Unexpected free service identity or hostname.');
    return s;
  };
  if (mode === 'cleanup') {
    if (!idPattern.test(known)) throw new Error('Exact created service record required.');
    const path = `/services/${known}`;
    const row = await api('GET', path, undefined, true);
    if (!row) return null;
    if (verify(row, true).id !== known) throw new Error('Recorded cleanup target does not match.');
    await api('DELETE', path);
    if (await api('GET', path, undefined, true)) throw new Error('The exact rehearsal still exists; operator cleanup is required.');
    return { id: known };
  }
  const password = e.MAILMAN_REHEARSAL_PASSWORD ?? '';
  if (known || !/^[A-Za-z0-9_-]{48,96}$/.test(password)) throw new Error('Fresh state and independent temporary credential required.');
  const listed = await api('GET', `/services?${new URLSearchParams({ ownerId, name, limit: '100' })}`);
  if (listed.some((row) => (row.service ?? row).name === name)) throw new Error('A matching service exists; never adopt it.');
  const expires = expiryAt(now());
  const created = await api('POST', '/services', {
    type: 'web_service', name, ownerId, autoDeployTrigger: 'off', image: { ownerId, imagePath: image },
    serviceDetails: { runtime: 'image', plan: 'free', region: 'frankfurt', healthCheckPath: '/healthz', envSpecificDetails: {} },
    envVars: Object.entries({ ALEGRIA_REHEARSAL_HOST: host, ALEGRIA_REHEARSAL_EXPIRES_UTC: expires,
      ALEGRIA_REHEARSAL_VERIFIER: createHash('sha256').update(password).digest('hex') }).map(([key, value]) => ({ key, value })),
  });
  const recorded = verify(created, true);
  state.save(recorded.id);
  const origin = verify(created).serviceDetails.url;
  const check = async (path, method = 'GET', headers = {}) => request(new URL(path, origin), {
    method, headers, redirect: 'error', signal: AbortSignal.timeout(15_000),
  });
  let ready = false;
  for (let i = 0; i < 40; i++) {
    try {
      if ((await check('/healthz')).status === 200) { ready = true; break; }
    } catch { /* DNS/certificate/startup can lag initial creation. */ }
    await sleep(12_000);
  }
  if (!ready) throw new Error('Render did not confirm HTTPS health.');
  const authorization = 'Basic ' + Buffer.from('recette:' + password).toString('base64');
  const noAuth = await check('/');
  const noWrite = await check('/api/rehearsal', 'POST', { Origin: origin, 'X-Alegria-Fixture': 'run' });
  const foreign = await check('/api/rehearsal', 'POST', { authorization, Origin: 'https://outside.invalid', 'X-Alegria-Fixture': 'run' });
  const page = await check('/', 'GET', { authorization });
  const stateResponse = await check('/api/rehearsal', 'GET', { authorization });
  const core = await check('/3.1/system/versions', 'GET', { authorization });
  if (noAuth.status !== 401 || !noAuth.headers.get('www-authenticate')?.startsWith('Basic ') || noWrite.status !== 401 ||
      foreign.status !== 403 || page.status !== 200 || !(await page.text()).includes('Lancer le sc') ||
      stateResponse.status !== 200 || (await stateResponse.json()).status !== 'ready' || core.status !== 404) {
    throw new Error('Live HTTPS protections did not pass; the service must be removed.');
  }
  return { id: recorded.id, url: origin, expires };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const tmp = process.env.RUNNER_TEMP;
  if (!tmp) throw new Error('Private runner state directory required.');
  const file = join(tmp, 'alegria-mailman-pr97-service');
  const state = { get: () => existsSync(file) ? readFileSync(file, 'utf8').trim() : null,
    save: (id) => writeFileSync(file, id, { mode: 0o600, flag: 'wx' }) };
  const result = await pilot(process.argv[2], process.env, { state });
  if (process.argv[2] === 'deploy') {
    appendFileSync(process.env.GITHUB_OUTPUT, `expires=${result.expires}\n`);
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `Verified protected PR 97 HTTP fixture. Service ID: \`${result.id}\`, expires ${result.expires}. The write button remains unconsumed. Access is delivered separately.\n`);
  } else {
    console.log(result ? `Deleted exact service ${result.id}, verified absent.` : 'No recorded service remains to clean up.');
  }
}
