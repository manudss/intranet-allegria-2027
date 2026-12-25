import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const app = process.argv[2] ?? 'web';
const envKey = `${app.toUpperCase()}_API_URL`;

const configPath = resolve(`apps/${app}/public/app-config.json`);

const normalizeApiBaseUrl = (value) => {
  if (!value) return '';

  const trimmed = value.trim().replace(/\/+$/, '');
  return trimmed.endsWith('/api') ? trimmed.slice(0, -4) : trimmed;
};

const config = {
  apiBaseUrl: normalizeApiBaseUrl(process.env[envKey] ?? process.env.WEB_API_URL),
};
const organizationPreviewOrigin = process.env.WEB_ORGANIZATION_PREVIEW_ORIGIN;
if (app === 'web' && organizationPreviewOrigin) {
  if (config.apiBaseUrl || !/^https:\/\/al-pr[1-9][0-9]{0,5}-(?:full-[1-9][0-9]{0,19}-[1-9][0-9]{0,5}|api-[1-9][0-9]{0,18})\.onrender\.com$/.test(organizationPreviewOrigin)) {
    throw new Error('Organization preview requires an exact full Render preview origin and a same-origin API.');
  }
  config.organizationPreviewOrigin = organizationPreviewOrigin;
}

await mkdir(dirname(configPath), { recursive: true });
await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
console.log(`Runtime ${app} config written to ${configPath}`);
