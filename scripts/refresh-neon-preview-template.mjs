import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export function selectTemplate(branches, id) {
  const candidate = branches.find((branch) => branch.name === 'preview/template');
  if (!id || !candidate || candidate.id !== id || candidate.default || candidate.protected || candidate.expires_at) {
    throw new Error('Disposable Neon template not found at the expected branch ID. No writes were made.');
  }
  return candidate;
}

export function verifiedTemplateConnection(uri, endpoint) {
  const target = new URL(uri);
  // Neon can advertise different cluster aliases for the same compute. The exact
  // first label is the verified read/write endpoint ID, never a pooled variant.
  if (!/^ep-[a-z0-9-]+$/.test(endpoint?.id ?? '') ||
    !/^ep-[a-z0-9-]+(?:\.[a-z0-9-]+)+\.neon\.tech$/.test(target.hostname) ||
    target.hostname.split('.')[0] !== endpoint.id ||
    (endpoint.host && endpoint.host.split('.')[0] !== endpoint.id) ||
    target.protocol !== 'postgresql:' || target.pathname !== '/neondb' ||
    (target.port && target.port !== '5432') || target.hash ||
    target.username !== 'neondb_owner' || !target.password) {
    throw new Error('Neon URL did not match the verified direct template endpoint. No writes were made.');
  }
  target.search = '?sslmode=verify-full';
  return target;
}

async function main() {
  const { NEON_API_KEY, NEON_PROJECT_ID, NEON_PREVIEW_TEMPLATE_BRANCH_ID } = process.env;
  if (!NEON_API_KEY || !/^[a-z0-9-]+$/.test(NEON_PROJECT_ID ?? '')) throw new Error('Neon preview configuration missing.');
  const base = `https://console.neon.tech/api/v2/projects/${NEON_PROJECT_ID}`;
  const get = async (path) => {
    const response = await fetch(`${base}${path}`, { headers: { Authorization: `Bearer ${NEON_API_KEY}` }, redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`Neon preview metadata request failed (${response.status}).`);
    return response.json();
  };
  const { branches } = await get('/branches');
  const { id } = selectTemplate(branches, NEON_PREVIEW_TEMPLATE_BRANCH_ID);
  const { endpoints } = await get(`/branches/${encodeURIComponent(id)}/endpoints`);
  const primary = endpoints.find((endpoint) => endpoint.type === 'read_write' && endpoint.branch_id === id);
  if (!primary) throw new Error('Missing write endpoint for the verified disposable branch.');
  const params = new URLSearchParams({ branch_id: id, endpoint_id: primary.id, database_name: 'neondb', role_name: 'neondb_owner', pooled: 'false' });
  const { uri } = await get(`/connection_uri?${params}`);
  const target = verifiedTemplateConnection(uri, primary);
  console.log(`::add-mask::${target.href}`);
  if (target.password) console.log(`::add-mask::${decodeURIComponent(target.password)}`);
  const env = { ...process.env, DATABASE_URL: target.href, DATABASE_URL_DIRECT: target.href };
  delete env.NEON_API_KEY;
  for (const args of [['run', 'migration:run'], ['exec', '--', 'tsx', 'apps/api/src/database/seeds/seed.ts', '--profile=medium']]) {
    if (spawnSync('npm', args, { env, stdio: 'inherit' }).status !== 0) throw new Error('Disposable preview template update failed.');
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
