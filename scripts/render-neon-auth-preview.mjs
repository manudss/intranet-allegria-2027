#!/usr/bin/env node
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const repository = 'manudss/intranet-allegria-2027';
const imagePattern = /^ghcr\.io\/manudss\/intranet-allegria-2027@sha256:[a-f0-9]{64}$/;
const labels = ['DATABASE_URL', 'DB_SSL', 'NEON_AUTH_BASE_URL', 'NEON_AUTH_APP_ORIGIN', 'NEON_AUTH_SERVICE_EMAIL', 'NEON_AUTH_SERVICE_PASSWORD', 'FAMILY_HEALTH_ENCRYPTION_KEY'];

export async function renderPreview(mode, e, { fetcher = fetch, values = {} } = {}) {
  const pr = e.PR_NUMBER ?? '';
  if (!['reserve', 'deploy'].includes(mode) || e.GITHUB_REPOSITORY !== repository ||
    !/^[1-9][0-9]{0,5}$/.test(pr) || e.RENDER_NEON_AUTH_FREE_PILOT !== 'approved' ||
    !/^tea-[a-z0-9]+$/.test(e.RENDER_OWNER_ID ?? '') || !/^(env|evm)-[a-z0-9]+$/.test(e.RENDER_ENVIRONMENT_ID ?? '') ||
    !e.RENDER_API_KEY || !imagePattern.test(e.PREVIEW_IMAGE ?? '')) {
    throw new Error('A verified Alegria Render workspace, development environment and explicit free pilot gate are required.');
  }
  const origin = new RegExp(`^https://al-pr${pr}-api(?:-[a-z0-9]+)?\\.onrender\\.com$`);
  const name = `al-pr${pr}-api`;
  const api = async (method, path, body) => {
    const response = await fetcher(new URL(`/v1${path}`, 'https://api.render.com'), {
      method, redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { authorization: `Bearer ${e.RENDER_API_KEY}`, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) throw new Error(`Render ${method} ${path.split('?')[0]}: HTTP ${response.status}. No paid fallback.`);
    return response.status === 204 ? {} : response.json();
  };
  const owners = await api('GET', '/owners');
  if (!owners.some((item) => (item.owner ?? item).id === e.RENDER_OWNER_ID)) throw new Error('Render owner was not verified.');
  const verify = (service) => {
    if (!/^srv-[a-z0-9]+$/.test(service.id) || service.name !== name || service.ownerId !== e.RENDER_OWNER_ID ||
      service.environmentId !== e.RENDER_ENVIRONMENT_ID || service.type !== 'web_service' ||
      service.serviceDetails?.runtime !== 'image' || service.serviceDetails?.plan !== 'free' ||
      !origin.test(service.serviceDetails?.url ?? '')) throw new Error('Not the verified free image service for this PR.');
    return service;
  };
  if (mode === 'reserve') {
    const services = await api('GET', `/services?${new URLSearchParams({ ownerId: e.RENDER_OWNER_ID, name, limit: '100' })}`);
    if (services.some((item) => (item.service ?? item).name === name)) throw new Error('PR service already exists. Refusing to adopt it.');
    const response = await api('POST', '/services', {
      type: 'web_service', name, ownerId: e.RENDER_OWNER_ID, environmentId: e.RENDER_ENVIRONMENT_ID,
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
  if (values.NEON_AUTH_APP_ORIGIN !== service.serviceDetails.url || labels.some((key) => !values[key])) {
    throw new Error('Credentials do not come from the verified disposable preview configuration.');
  }
  const vars = await api('GET', `${path}/env-vars`);
  if (!vars.some((item) => (item.envVar ?? item).key === 'NEON_AUTH_PREVIEW_LOCK') || vars.some((item) => (item.envVar ?? item).key === 'DATABASE_URL')) {
    throw new Error('Refusing a service that is not the fresh reserved preview.');
  }
  await api('PUT', `${path}/env-vars`, [
    ...labels.map((key) => ({ key, value: values[key] })),
    { key: 'PREVIEW_DEPLOYMENT', value: 'true' },
    { key: 'NEON_AUTH_PREVIEW_LOCK', value: 'configured' },
    { key: 'CORS_ORIGIN', value: service.serviceDetails.url },
  ]);
  const deployed = await api('POST', `${path}/deploys`, { imageUrl: e.PREVIEW_IMAGE, clearCache: 'do_not_clear' });
  return { id: service.id, url: service.serviceDetails.url, deployId: deployed.id };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv[2];
  const e = process.env;
  const values = mode === 'deploy' ? Object.fromEntries(readFileSync(e.NEON_AUTH_PREVIEW_ENV_FILE, 'utf8').trimEnd().split('\n')
    .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)])) : {};
  const info = await renderPreview(mode, e, { values });
  if (!e.GITHUB_OUTPUT) throw new Error('Expected GitHub workflow output path.');
  appendFileSync(e.GITHUB_OUTPUT, `service_id=${info.id}\nurl=${info.url}\n`);
  console.log(mode === 'reserve' ? 'Reserved one free preview service; no credentials configured.' : 'Requested deployment on the verified free preview service.');
}
