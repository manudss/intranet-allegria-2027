#!/usr/bin/env node
import { randomBytes } from 'node:crypto';

// A free, dedicated Render demo. Never reads, updates or reuses another service's configuration.
const e = process.env;
const ENVIRONMENT = 'evm-dbhn6u8ae00c73e74u8g';
const PROJECT = 'prj-dahc1mp42hec73fmns3g';
const OWNER = 'tea-dagn51gu01pc738kbmgg';
const NAME = 'al-pr90-api-image';
if (e.RENDER_OWNER_ID !== OWNER || e.RENDER_ENVIRONMENT_ID !== ENVIRONMENT)
  throw new Error('wrong Render workspace or environment');
if (!/^ghcr\.io\/manudss\/intranet-allegria-2027-demo@sha256:[a-f0-9]{64}$/.test(e.DEMO_IMAGE ?? ''))
  throw new Error('expected an immutable demo image');
for (const k of ['RENDER_API_KEY', 'DEMO_DB_URL', 'DEMO_DB_URL_DIRECT', 'DEMO_HEALTH_KEY'])
  if (!e[k]) throw new Error(`missing ${k}`);
if (Buffer.from(e.DEMO_HEALTH_KEY, 'base64').length !== 32) throw new Error('invalid demo key');
for (const k of ['DEMO_DB_URL', 'DEMO_DB_URL_DIRECT']) {
  const db = new URL(e[k]);
  if (!['postgres:', 'postgresql:'].includes(db.protocol) || !db.hostname.endsWith('.neon.tech'))
    throw new Error('unexpected demo database target');
}

async function render(path, body) {
  const res = await fetch(`https://api.render.com/v1${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${e.RENDER_API_KEY}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`Render ${body ? 'create service' : 'read'} returned HTTP ${res.status}`);
  return res.json();
}
const env = await render(`/environments/${ENVIRONMENT}`);
if (env.id !== ENVIRONMENT || env.projectId !== PROJECT || env.name !== 'dev')
  throw new Error('live Render environment is not the dedicated Alegria dev environment');
const existing = await render(`/services?ownerId=${OWNER}&name=${NAME}&limit=10`);
if (existing.some(x => (x.service ?? x).name === NAME))
  throw new Error('the service name already exists; refusing to update it');
const result = await render('/services', {
  type: 'web_service', name: NAME, ownerId: OWNER, environmentId: ENVIRONMENT,
  autoDeployTrigger: 'off', image: { ownerId: OWNER, imagePath: e.DEMO_IMAGE },
  envVars: Object.entries({
    DATABASE_URL: e.DEMO_DB_URL, DATABASE_URL_DIRECT: e.DEMO_DB_URL_DIRECT,
    DB_SSL: 'true', PREVIEW_DEPLOYMENT: 'true', JWT_SECRET: randomBytes(48).toString('hex'),
    FAMILY_HEALTH_DEMO_OPEN: 'fictional-only', FAMILY_HEALTH_ENCRYPTION_KEY: e.DEMO_HEALTH_KEY,
  }).map(([key, value]) => ({ key, value })),
  serviceDetails: { runtime: 'image', plan: 'free', region: 'frankfurt', healthCheckPath: '/health', envSpecificDetails: {} },
});
const service = result.service ?? result;
if (service.name !== NAME || service.serviceDetails?.plan !== 'free' || !service.id)
  throw new Error('unexpected Render creation response; do not retry');
console.log(JSON.stringify({ id: service.id, name: service.name, url: service.serviceDetails.url, dashboardUrl: service.dashboardUrl }));
if (e.GITHUB_STEP_SUMMARY) {
  const { appendFileSync } = await import('node:fs');
  appendFileSync(e.GITHUB_STEP_SUMMARY, `Dedicated, free Alegria Render demo (no mail provider configured): ${service.serviceDetails.url}\n`);
}
