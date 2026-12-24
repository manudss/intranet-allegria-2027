#!/usr/bin/env node
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { verifyPreviewCapture } from './verify-neon-auth-preview-capture.mjs';

const repository = 'manudss/intranet-allegria-2027';
const imagePattern = /^ghcr\.io\/manudss\/intranet-allegria-2027@sha256:[a-f0-9]{64}$/;
const labels = ['DATABASE_URL', 'DB_SSL', 'NEON_AUTH_BASE_URL', 'NEON_AUTH_APP_ORIGIN', 'NEON_AUTH_SERVICE_EMAIL', 'NEON_AUTH_SERVICE_PASSWORD', 'FAMILY_HEALTH_ENCRYPTION_KEY'];
// SMTP credentials are rejected on Render. Only a validated non-secret capture flag may be added.
const captureKeys = ['NEON_AUTH_CAPTURE_SMTP_USERNAME', 'NEON_AUTH_CAPTURE_SMTP_PASSWORD'];

export async function renderPreview(mode, e, { fetcher = fetch, values = {}, captureScope, captureReview } = {}) {
  const pr = e.PR_NUMBER ?? '';
  const run = e.GITHUB_RUN_ID ?? '';
  const attempt = e.GITHUB_RUN_ATTEMPT ?? '';
  const pilot = e.GITHUB_ACTIONS === 'true' && e.GITHUB_REF === 'refs/heads/feat/neon-auth-review-preview2' && !pr &&
    /^[1-9][0-9]{0,18}$/.test(run) && /^[1-9][0-9]{0,4}$/.test(attempt) &&
    e.NEON_AUTH_HOSTED_PILOT === 'true' && e.RENDER_OWNER_ID === 'tea-dbppb5d9fdbs73f1fqf0' && !e.RENDER_ENVIRONMENT_ID;
  if (!pilot || !['reserve', 'credential', 'deploy', 'cleanup'].includes(mode) || e.GITHUB_REPOSITORY !== repository ||
    !e.RENDER_API_KEY || !imagePattern.test(e.PREVIEW_IMAGE ?? '')) {
    throw new Error('A verified Alegria Render workspace, development environment and explicit free pilot gate are required.');
  }
  const name = `al-na-${run}${attempt.padStart(5, '0')}-api`;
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
  const markerRead = await api('GET', '/services/srv-dbppdod9fdbs73f1o5d0');
  const marker = markerRead.service ?? markerRead;
  if (marker?.id !== 'srv-dbppdod9fdbs73f1o5d0' || marker.ownerId !== e.RENDER_OWNER_ID || marker.name !== 'iam-demo-apps') {
    throw new Error('Could not independently identify the second workspace.');
  }
  const verify = (service) => {
    if (!/^srv-[a-z0-9]+$/.test(service.id) || service.name !== name || service.ownerId !== e.RENDER_OWNER_ID ||
      service.environmentId || service.type !== 'web_service' ||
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
    const rows = (key) => vars.map((item) => item.envVar ?? item).filter((item) => item.key === key);
    const seeds = rows('NEON_AUTH_HOSTED_DEMO_SEED_PASSWORD');
    const password = seeds[0]?.value;
    if (seeds.length !== 1 || !/^[A-Za-z0-9]{24,128}$/.test(password ?? '')) throw new Error('The private hosted seed credential was not supplied correctly.');
    const supplied = captureKeys.map(rows);
    if (supplied.some((items) => items.length)) {
      throw new Error('The review pilot accepts the fictional seed only, not mail capture credentials.');
    }
    return { password };
  }
  if (values.NEON_AUTH_APP_ORIGIN !== service.serviceDetails.url || labels.some((key) => !values[key])) {
    throw new Error('Credentials do not come from the verified disposable preview configuration.');
  }
  if (Object.hasOwn(values, 'NEON_AUTH_EMAIL_LINKS_MODE') || captureKeys.some(key => Object.hasOwn(values, key) ||
    vars.some(item => (item.envVar ?? item).key === key))) {
    throw new Error('Only separately reviewed, non-secret capture mode may reach the disposable runtime.');
  }
  let capture = false;
  if (Object.hasOwn(e, 'NEON_AUTH_EMAIL_LINKS_MODE')) {
    if (e.NEON_AUTH_EMAIL_LINKS_MODE !== 'capture') throw new Error('Unsupported preview capture mode.');
    const proof = verifyPreviewCapture(captureScope, captureReview);
    if (proof.branchId !== e.NEON_AUTH_CAPTURE_BRANCH_ID || proof.approvedSha !== e.NEON_AUTH_EXPECTED_RUNTIME_SHA ||
        proof.issuer !== values.NEON_AUTH_BASE_URL.replace(/\/$/, '') || proof.origin !== service.serviceDetails.url ||
        proof.renderServiceId !== service.id || proof.renderWorkspaceId !== service.ownerId || proof.image !== e.PREVIEW_IMAGE ||
        Date.parse(proof.expiresAt) !== Date.parse(e.NEON_AUTH_PILOT_EXPIRES_AT ?? '')) {
      throw new Error('Capture review does not match the exact reserved service, branch and digest.');
    }
    capture = true;
  }
  const expiry = Date.parse(e.NEON_AUTH_PILOT_EXPIRES_AT ?? '');
  if (pilot && (!Number.isFinite(expiry) || expiry <= Date.now() || expiry > Date.now() + 240 * 60_000)) throw new Error('A bounded Render pilot expiration is required.');
  await api('PUT', `${path}/env-vars`, [
    ...labels.map((key) => ({ key, value: values[key] })),
    ...(pilot ? [{ key: 'NEON_AUTH_PILOT_EXPIRES_AT', value: e.NEON_AUTH_PILOT_EXPIRES_AT }] : []),
    { key: 'PREVIEW_DEPLOYMENT', value: 'true' },
    ...(capture ? [{ key: 'NEON_AUTH_EMAIL_LINKS_MODE', value: 'capture' }] : []),
    { key: 'NEON_AUTH_PREVIEW_LOCK', value: 'configured' },
    { key: 'CORS_ORIGIN', value: service.serviceDetails.url },
  ]);
  const committed = await api('GET', `${path}/env-vars`);
  if (committed.some((item) => ['NEON_AUTH_HOSTED_DEMO_SEED_PASSWORD', ...captureKeys].includes((item.envVar ?? item).key))) {
    throw new Error('Seed or capture credential was not removed from the service.');
  }
  const flags = committed.map(item => item.envVar ?? item).filter(item => item.key === 'NEON_AUTH_EMAIL_LINKS_MODE');
  if (capture ? (flags.length !== 1 || flags[0].value !== 'capture') : flags.length !== 0) {
    throw new Error('Capture flag could not be verified. No deploy requested.');
  }
  const deployed = await api('POST', `${path}/deploys`, { imageUrl: e.PREVIEW_IMAGE, clearCache: 'do_not_clear' });
  return { id: service.id, url: service.serviceDetails.url, deployId: deployed.id };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv[2];
  const e = process.env;
  const values = mode === 'deploy' ? Object.fromEntries(readFileSync(e.NEON_AUTH_PREVIEW_ENV_FILE, 'utf8').trimEnd().split('\n')
    .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)])) : {};
  let captureInputs = {};
  if (mode === 'deploy' && Object.hasOwn(e, 'NEON_AUTH_EMAIL_LINKS_MODE')) {
    try {
      captureInputs = {
        captureScope: JSON.parse(readFileSync(e.NEON_AUTH_CAPTURE_SCOPE_FILE, 'utf8')),
        captureReview: JSON.parse(readFileSync(e.NEON_AUTH_CAPTURE_REVIEW_FILE, 'utf8')),
      };
    } catch { throw new Error('Private non-secret capture review files are required.'); }
  }
  const info = await renderPreview(mode, e, { values, ...captureInputs });
  if (mode === 'cleanup') {
    console.log(info ? `Deleted and verified absence of the exact disposable Render service ${info.id}.` : 'No disposable Render service for this run exists.');
  } else if (mode === 'credential') {
    if (!e.NEON_AUTH_PILOT_SEED_FILE?.startsWith('/')) throw new Error('A private seed credential file path is required.');
    writeFileSync(e.NEON_AUTH_PILOT_SEED_FILE, `NEON_AUTH_HOSTED_DEMO_SEED_PASSWORD=${info.password}\n`, { flag: 'wx', mode: 0o600 });
    console.log('Received the private seed credential without printing it.');
  } else {
    if (!e.GITHUB_OUTPUT) throw new Error('Expected GitHub workflow output path.');
    appendFileSync(e.GITHUB_OUTPUT, `service_id=${info.id}\nurl=${info.url}\n`);
    console.log(mode === 'reserve' ? 'Reserved one free preview service; no credentials configured.' : 'Requested deployment on the verified free preview service.');
  }
}
