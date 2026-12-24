#!/usr/bin/env node
// Opt-in only. Reads no client configuration and emits no browser URLs, state, screenshots or secrets.
import { execFileSync } from 'node:child_process';
import { createHash, createPublicKey } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SUITE_PROOF_REF } from './suite-proof-target.mjs';

const launcherSHA = '1b858dcc8060c60ec45399d9923a11350a5d2549';
const repo = fileURLToPath(new URL('../', import.meta.url));
const hosts = ['cloud', 'visio', 'mailpit'].map(n => `${n}.suite-rehearsal.invalid`);
const maxWait = 14_000;
const check = (condition) => { if (!condition) throw new Error('Browser stage check failed.'); };
const publicGuards = ['GITHUB_ACTIONS', 'GITHUB_REF', 'GITHUB_REPOSITORY', 'NEON_TEAM_PROOF_APPLY'];
let stage = 'runner attestation';

function readPrivate(path) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = fstatSync(fd);
    check(st.isFile() && st.uid === process.getuid() && (st.mode & 0o777) === 0o600 && st.size > 0 && st.size < 4096);
    return readFileSync(fd, 'utf8');
  } finally { closeSync(fd); }
}

async function main() {
  const e = process.env;
  const root = resolve(e.RUNNER_TEMP ?? '');
  const run = e.NEON_TEAM_PROOF_RUN_ID;
  const launcher = join(root, 'neon-team-launcher');
  const cert = join(root, 'neon-team-tls.crt');
  const seed = join(root, 'neon-team-seed.env');
  const runtime = join(root, 'neon-team-runtime.env');
  const origin = e.SUITE_EXPECTED_INTRANET_ORIGIN;
  check(e.GITHUB_ACTIONS === 'true' && e.GITHUB_REF === SUITE_PROOF_REF &&
      e.GITHUB_REPOSITORY === 'manudss/intranet-allegria-2027' && e.NEON_TEAM_PROOF_APPLY === 'isolated-fiction-only' &&
      root === e.RUNNER_TEMP && root !== '/' && /^[1-9][0-9]{0,23}$/.test(run ?? '') &&
      new RegExp(`^https://al-ts-${run}-api(?:-[a-z0-9]+)?\\.onrender\\.com$`).test(origin ?? '') && !e.NEON_API_KEY && !e.RENDER_API_KEY &&
      !e.DEBUG && !e.PWDEBUG && !e.RUNNER_DEBUG && e.ACTIONS_STEP_DEBUG !== 'true');
  check(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: launcher, encoding: 'utf8', stdio: ['ignore','pipe','ignore'] }).trim() === launcherSHA);
  const match = /^NEON_AUTH_HOSTED_DEMO_SEED_PASSWORD=([A-Za-z0-9]{24,128})\n?$/.exec(readPrivate(seed));
  check(match);
  const password = match[1];
  const executable = e.SUITE_CHROME ?? '/usr/bin/google-chrome';
  check(['/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].includes(executable));
  const browserEnv = Object.fromEntries(['PATH','HOME','LANG','LC_ALL','TMPDIR','XDG_RUNTIME_DIR'].filter(k => e[k]).map(k => [k, e[k]]));
  const require = createRequire(join(launcher, 'deploy/tools-rehearsal/jitsi/package.json'));
  const { chromium } = require('playwright-core');
  const pin = createHash('sha256').update(createPublicKey(readFileSync(cert)).export({ format: 'der', type: 'spki' })).digest('base64');
  const where = (page, targetOrigin, path) => {
    const url = new URL(page.url());
    check(url.origin === targetOrigin && url.pathname === path);
    return url;
  };
  const nav = (page, url) => page.goto(url, { waitUntil: 'domcontentloaded', timeout: maxWait });
  const press = async (page, selector) => (await Promise.all([
    page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: maxWait }), page.locator(selector).click({ timeout: maxWait }),
  ]))[0];
  const submit = async (page, email) => {
    where(page, origin, '/api/sso/team/login');
    if (email) {
      await page.locator('#email').fill(email, { timeout: maxWait });
      await page.locator('#password').fill(password, { timeout: maxWait });
    }
    return press(page, `button[name="action"][value="${email ? 'sign-in' : 'continue'}"]`);
  };
  const args = ['--disable-dev-shm-usage','--disable-background-networking','--no-proxy-server',
    `--host-resolver-rules=${hosts.map(host => `MAP ${host} 127.0.0.1:19443`).join(', ')}`,
    `--ignore-certificate-errors-spki-list=${pin}`];
  // No HAR, persistent profile, traces, screenshots, download path, developer logging or TLS bypass outside the pinned key.
  stage = 'private Chromium startup';
  const browser = await chromium.launch({ headless: true, executablePath: executable, env: browserEnv, args });
  try {
    const context = await browser.newContext({ ignoreHTTPSErrors: false, acceptDownloads: false });
    const tab = await context.newPage();
    const deniedContext = await browser.newContext({ ignoreHTTPSErrors: false, acceptDownloads: false });
    const deniedTab = await deniedContext.newPage();
    for (const host of hosts) {
      const tool = `https://${host}`;
      stage = `${host}: private HTTPS/callback and no session`;
      check((await nav(tab, `${tool}/auth/callback`))?.status() === 401);
      where(tab, tool, '/auth/callback');
      check((await nav(deniedTab, `${tool}/auth/probe`))?.status() === 401);
      where(deniedTab, tool, '/auth/probe');
      stage = `${host}: denied staff fixture`;
      await nav(deniedTab, `${tool}/auth/signin`);
      check((await submit(deniedTab, 'sante@test.alegria2027.fr'))?.status() === 403);
      where(deniedTab, origin, '/api/sso/team/login');
      check((await nav(deniedTab, `${tool}/auth/probe`))?.status() === 401);
      stage = `${host}: allowed staff fixture and consent`;
      await nav(tab, `${tool}/auth/signin`);
      check((await submit(tab, host === hosts[0] ? 'admin@test.alegria2027.fr' : null))?.status() === 200);
      where(tab, origin, '/api/sso/team/consent');
      check((await press(tab, 'button[name="decision"][value="accept"]'))?.status() === 200);
      const returned = where(tab, tool, '/auth/probe');
      check(!returned.search && !returned.hash);
    }
    stage = 'exact fictional entitlement removal';
    const revokerEnv = { PATH: e.PATH, ...Object.fromEntries(publicGuards.map(k => [k, e[k]])) };
    execFileSync(process.execPath, [`--env-file=${runtime}`, '--import', 'tsx', 'scripts/seed-neon-tools-entitlements.ts', 'revoke'],
      { cwd: repo, env: revokerEnv, stdio: 'ignore', timeout: maxWait });
    for (const host of hosts) {
      stage = `${host}: revocation in the same browser session`;
      const tool = `https://${host}`;
      check((await nav(tab, `${tool}/auth/probe`))?.status() === 403);
      where(tab, tool, '/auth/probe');
    }
  } finally { await browser.close(); }
}

try {
  await main();
  console.log('Three private callbacks and portal grants verified. Active browser sessions denied after revocation. No tool application tested.');
} catch {
  console.error(`Isolated OAuth portal proof stopped at ${stage}. No browser URLs, state or credentials were logged.`);
  process.exitCode = 1;
}
