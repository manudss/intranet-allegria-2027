import assert from 'node:assert/strict';
import { createHash, createPublicKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { callbackHost, toolNames } from './job-settings.mjs';

const require = createRequire(new URL('../jitsi/package.json', import.meta.url));
const { chromium } = require('playwright-core');
const [cert, page] = process.argv.slice(2);
if (!cert) throw new Error('Usage: node access/browser-preflight.mjs CERT [ISOLATED-INTRANET-URL]');
const targets = Object.keys(toolNames).map(callbackHost);
const pin = createHash('sha256').update(createPublicKey(readFileSync(cert)).export({format:'der',type:'spki'})).digest('base64');
const options = { headless: true, executablePath: process.env.SUITE_CHROME ?? '/usr/bin/google-chrome', args: [
  '--disable-dev-shm-usage', '--disable-background-networking', '--no-proxy-server',
  `--host-resolver-rules=${targets.map(host => `MAP ${host} 127.0.0.1:19443`).join(', ')}`,
  `--ignore-certificate-errors-spki-list=${pin}`,
] };
try {
  const browser = await chromium.launch(options);
  try {
    const context = await browser.newContext({ ignoreHTTPSErrors: false });
    const tab = await context.newPage();
    for (const host of targets) {
      const origin = `https://${host}`;
      const response = await tab.goto(`${origin}/auth/callback`, {timeout:10000,waitUntil:'domcontentloaded'});
      assert.equal(response?.status(), 401);
      assert.equal(new URL(tab.url()).origin, origin);
      assert.equal((await tab.goto(`${origin}/auth/`, {timeout:10000,waitUntil:'domcontentloaded'}))?.status(), 200);
      console.log(`${host}: private HTTPS callback 401 and entrance 200`);
    }
    if (page) {
      const url = new URL(page);
      assert.ok(url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash && !targets.includes(url.hostname));
      const response = await tab.goto(url.href, {timeout:12000,waitUntil:'domcontentloaded'});
      assert.equal(new URL(tab.url()).origin, url.origin);
      assert.equal(response?.status(), 200);
      console.log('An independent HTTPS origin loaded in the same browser context.');
    }
  } finally { await browser.close(); }
} catch {
  console.error('Private Chromium preflight failed. No browser URLs, form state, or tokens were recorded.');
  process.exitCode = 1;
}
