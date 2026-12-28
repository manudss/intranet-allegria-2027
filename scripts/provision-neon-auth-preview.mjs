#!/usr/bin/env node
// Operator tool. Never wired to push/main; use for one confirmed throwaway PR branch.
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const DATABASE = 'allegria_auth_preview';
const ROLE = 'allegria_auth_preview_owner';
const REPO = 'manudss/intranet-allegria-2027';
const PREVIEW2_PROJECT = 'noisy-wind-48690750';
const FICTIONAL_TEMPLATE = 'br-winter-river-b2h8ysln';
const apiOrigin = 'https://console.neon.tech';
const branchId = /^br-[a-z0-9-]{1,59}$/;
const projectId = /^[a-z0-9-]{1,60}$/;
const noDelay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const diagnosticStages = new Set([
  'input', 'child', 'template', 'auth-absence', 'database-absence', 'role-absence', 'role-create', 'database-create',
  'endpoint', 'direct-connection', 'pooled-connection', 'auth-create', 'auth-url', 'webhooks-readback',
  'magic-link-disable', 'magic-link-readback', 'oauth-inventory', 'oauth-disable', 'oauth-readback',
  'password-open', 'fictional-identity', 'fictional-role', 'password-close', 'password-readback',
  'origin-allow', 'localhost-close', 'origin-readback', 'database-attestation', 'runtime-file',
]);

class PreviewProviderError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export function previewProvisionDiagnostic(stage, error) {
  const safeStage = diagnosticStages.has(stage) ? stage : 'unknown';
  const status = error instanceof PreviewProviderError && Number.isInteger(error.status) && error.status >= 100 && error.status <= 599
    ? `http-${error.status}` : null;
  const detail = status ?? (error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'timeout-or-abort' : 'check-failed');
  return `Managed preview provision failed: ${safeStage} (${detail}).`;
}

export async function provisionPreview(env, {
  fetcher = fetch, delay = noDelay, attestDatabase, attestSmtp, now = Date.now, observeStage = () => {},
} = {}) {
  observeStage('input');
  const pr = env.PR_NUMBER ?? '';
  const run = env.NEON_AUTH_PROOF_RUN_ID ?? '';
  const relayRun = env.NEON_AUTH_PREVIEW2_RUN;
  const relay = relayRun !== undefined;
  const relayName = `al-pr${pr}-api-${relayRun}`;
  const proof = env.GITHUB_ACTIONS === 'true' && /^[1-9][0-9]{0,23}$/.test(run) && !pr;
  const hosted = proof && env.NEON_AUTH_HOSTED_PILOT === 'true' && ['refs/heads/feat/neon-managed-auth', 'refs/heads/feat/neon-auth-review'].includes(env.GITHUB_REF);
  const localProof = proof && !hosted;
  const expectedName = relay ? `preview/${relayName}` : proof ? `preview/neon-auth-proof-${run}` : `preview/pr-${pr}`;
  const branch = env.NEON_BRANCH_ID ?? '';
  const project = env.NEON_PROJECT_ID ?? '';
  const appOrigin = env.NEON_AUTH_APP_ORIGIN ?? '';
  const capture = env.NEON_AUTH_EMAIL_LINKS_MODE === 'capture';
  const receiver = env.NEON_AUTH_CAPTURE_SMTP_HOST ?? '';
  const mailPort = Number(env.NEON_AUTH_CAPTURE_SMTP_PORT);
  if (relay && (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_EVENT_NAME !== 'issue_comment' ||
      env.GITHUB_REF !== 'refs/heads/main' || env.GITHUB_ACTOR_ID !== '1046806' || env.GITHUB_RUN_ATTEMPT !== '1' ||
      !/^[1-9][0-9]{0,18}$/.test(relayRun) || relayRun !== env.GITHUB_RUN_ID || run ||
      project !== PREVIEW2_PROJECT || capture || env.NEON_AUTH_PREVIEW2_EXPIRY !== undefined)) {
    throw new Error('Requires the owner-triggered password-only preview2 scope.');
  }
  if (env.NEON_AUTH_EMAIL_LINKS_MODE && !capture) throw new Error('Unsupported preview mail mode.');
  if (capture && (!(hosted || (!proof && pr)) ||
      receiver !== 'mailpit.alegria2027.fr' || ![465, 587].includes(mailPort) ||
      !env.NEON_AUTH_CAPTURE_SMTP_USERNAME || !env.NEON_AUTH_CAPTURE_SMTP_PASSWORD)) {
    throw new Error('Select the verified private Alegria capture SMTP host, TLS port and credentials for this hosted fictional preview.');
  }
  if (env.GITHUB_REPOSITORY !== REPO || (!proof && !/^[1-9][0-9]{0,5}$/.test(pr)) || !branchId.test(branch) ||
      !projectId.test(project) || !env.NEON_API_KEY || env.NEON_AUTH_PROVISION_SCOPE !== 'fictional-preview-only' ||
      (relay ? appOrigin !== `https://${relayName}.onrender.com` : localProof ? appOrigin !== 'http://localhost:3000' : !new RegExp(`^https://${hosted ? `al-na-${run}` : `al-pr${pr}`}-api(?:-[a-z0-9]+)?\\.onrender\\.com$`).test(appOrigin))) {
    throw new Error('Requires a verified internal PR, exact preview Render URL and explicit fictional-preview-only scope.');
  }
  const projectPath = `/api/v2/projects/${project}`;
  const target = `${projectPath}/branches/${branch}`;
  const api = async (method, path, body, { notFound = false, emptyCreated = false, bodylessOk = false } = {}) => {
    const res = await fetcher(new URL(path, apiOrigin), {
      method,
      redirect: 'error',
      headers: { authorization: `Bearer ${env.NEON_API_KEY}`, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    if (notFound && res.status === 404) return null;
    if (!res.ok) throw new PreviewProviderError(`Neon ${method} ${path.split('?')[0]}: HTTP ${res.status}`, res.status);
    if (res.status === 204 || (emptyCreated && res.status === 201) || (bodylessOk && res.status === 200)) return {};
    try {
      return await res.json();
    } catch {
      throw new Error(`Neon ${method} ${path.split('?')[0]}: expected JSON after HTTP ${res.status}.`);
    }
  };
  const waitOperations = async (operations = []) => {
    for (const operation of operations) {
      if (!/^[a-f0-9-]{36}$/.test(operation.id)) throw new Error('Invalid Neon operation ID.');
      let status = operation.status;
      for (let i = 0; status !== 'finished' && i < 24; i++) {
        if (['failed', 'error', 'cancelled', 'canceled', 'skipped'].includes(status)) throw new Error(`Neon operation ${status}.`);
        await delay(1_500);
        ({ operation: { status } } = await api('GET', `${projectPath}/operations/${operation.id}`));
      }
      if (status !== 'finished') throw new Error('Neon operation did not finish.');
    }
  };
  observeStage('child');
  const { branch: child } = await api('GET', target);
  if (child.id !== branch || child.project_id !== project || child.name !== expectedName ||
      child.default !== false || child.protected !== false || !branchId.test(child.parent_id ?? '')) {
    throw new Error('Refusing a branch other than this exact disposable PR preview.');
  }
  if (relay) {
    // Regle A : la preview vit tant que sa PR est ouverte. Le child ne doit donc porter
    // aucune expiration automatique, et aucune variable d'expiration ne doit subsister.
    if (child.expires_at) throw new Error('Preview2 child must not carry an automatic expiry.');
  }
  observeStage('template');
  const { branch: parent } = await api('GET', `${projectPath}/branches/${child.parent_id}`);
  if (parent.id !== child.parent_id || parent.project_id !== project || parent.name !== 'preview/template' || parent.default !== false ||
      ((proof || relay) && parent.id !== FICTIONAL_TEMPLATE) || (relay && (parent.protected !== false || parent.expires_at))) {
    throw new Error('Unverified preview/template parent. No Neon writes made.');
  }
  observeStage('auth-absence');
  if (await api('GET', `${target}/auth`, undefined, { notFound: true })) {
    throw new Error('This branch already has auth. Refusing to adopt or overwrite it.');
  }
  if (capture) {
    if (typeof attestSmtp !== 'function') throw new Error('Verified TLS and SMTP authentication are required.');
    await attestSmtp({ host: receiver, port: mailPort, user: env.NEON_AUTH_CAPTURE_SMTP_USERNAME, pass: env.NEON_AUTH_CAPTURE_SMTP_PASSWORD });
  }
  observeStage('database-absence');
  const { databases } = await api('GET', `${target}/databases`);
  if (databases.some(({ name }) => name === DATABASE)) {
    throw new Error('Dedicated database already exists. Refusing to adopt or overwrite a partial run.');
  }
  observeStage('role-absence');
  const { roles } = await api('GET', `${target}/roles`);
  if (roles.some(({ name }) => name === ROLE)) throw new Error('Dedicated role already exists.');
  observeStage('role-create');
  const { role, operations: roleOperations } = await api('POST', `${target}/roles`, { role: { name: ROLE } });
  if (role.branch_id !== branch || role.name !== ROLE) throw new Error('Unexpected branch role.');
  await waitOperations(roleOperations);
  observeStage('database-create');
  const { database, operations: dbOperations } = await api('POST', `${target}/databases`, { database: { name: DATABASE, owner_name: ROLE } });
  if (database.branch_id !== branch || database.name !== DATABASE || database.owner_name !== ROLE) throw new Error('Unexpected dedicated database.');
  await waitOperations(dbOperations);
  observeStage('endpoint');
  const { endpoints } = await api('GET', `${target}/endpoints`);
  const writable = endpoints.filter((ep) => ep.branch_id === branch && ep.type === 'read_write');
  if (writable.length !== 1 || !/^ep-[a-z0-9-]+$/.test(writable[0].id)) throw new Error('Expected exactly one dedicated read/write endpoint.');
  const ep = writable[0].id;
  const conn = async (pooled) => {
    const params = new URLSearchParams({ branch_id: branch, endpoint_id: ep, database_name: DATABASE, role_name: ROLE, pooled: String(pooled) });
    const { uri } = await api('GET', `${projectPath}/connection_uri?${params}`);
    const url = new URL(uri);
    if (url.protocol !== 'postgresql:' || url.username !== ROLE || url.pathname !== `/${DATABASE}` ||
      !url.hostname.endsWith('.neon.tech') || url.hostname.split('.')[0] !== (pooled ? `${ep}-pooler` : ep)) {
      throw new Error('Connection URI does not match the verified isolated DB endpoint.');
    }
    if (relay) {
      if (!url.password || url.hash || (url.port && url.port !== '5432')) throw new Error('Incomplete preview2 connection URI.');
      url.search = '?sslmode=verify-full';
    }
    return url.href;
  };
  observeStage('direct-connection');
  const direct = await conn(false);
  observeStage('pooled-connection');
  const pooled = await conn(true);
  observeStage('auth-create');
  const { base_url: base, auth_provider: provider } = await api('POST', `${target}/auth`, { auth_provider: 'better_auth', database_name: DATABASE });
  observeStage('auth-url');
  const endpoint = new URL(base);
  if (provider !== 'better_auth' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
      endpoint.protocol !== 'https:' || endpoint.port || !endpoint.hostname.startsWith(`${ep}.neonauth.`) ||
      !endpoint.hostname.endsWith('.neon.tech') || endpoint.pathname.replace(/\/$/, '') !== `/${DATABASE}/auth`) {
    throw new Error('Auth URL does not match the verified isolated DB endpoint.');
  }
  if (relay) {
    // The relay does not configure SMTP or exercise mail; bind only the password flow.
    observeStage('webhooks-readback');
    const hook = await api('GET', `${target}/auth/webhooks`);
    if (hook.enabled !== false) throw new Error('Preview2 requires webhook delivery to be disabled.');
    observeStage('magic-link-disable');
    await api('PATCH', `${target}/auth/plugins/magic-link`, { enabled: false, disable_sign_up: true });
    observeStage('magic-link-readback');
    const plugins = await api('GET', `${target}/auth/plugins`);
    if (plugins.magic_link?.enabled !== false) throw new Error('Preview2 password-only settings did not pass readback.');
    observeStage('oauth-inventory');
    const providers = await api('GET', `${target}/auth/oauth_providers`);
    if (!Array.isArray(providers.providers) || providers.providers.length > 1 || providers.providers.some((provider) =>
      provider.id !== 'google' || provider.type !== 'shared')) {
      throw new Error('Unexpected Neon Auth OAuth provider on the disposable preview2 branch.');
    }
    observeStage('oauth-disable');
    // Neon documents a successful OAuth DELETE as HTTP 200 with no response schema.
    // Only the subsequent branch-local list, not the DELETE response, proves OAuth is off.
    for (const provider of providers.providers) {
      await api('DELETE', `${target}/auth/oauth_providers/${provider.id}`, undefined, { bodylessOk: true });
    }
    observeStage('oauth-readback');
    const remainingProviders = (await api('GET', `${target}/auth/oauth_providers`))?.providers;
    if (!Array.isArray(remainingProviders) || remainingProviders.length !== 0) {
      throw new Error('Preview2 OAuth was not disabled.');
    }
  }
  const conf = {
    enabled: true, require_email_verification: false, send_verification_email_on_sign_up: false,
    send_verification_email_on_sign_in: false,
    ...(capture || relay ? { revoke_sessions_on_password_reset: true } : {}),
  };
  observeStage('password-open');
  await api('PATCH', `${target}/auth/email_and_password`, { ...conf, disable_sign_up: false });
  const email = `provision-${randomBytes(8).toString('hex')}@allegria.local`;
  const password = randomBytes(32).toString('base64url');
  let signupStage = 'fictional-identity';
  let signupFailed = false;
  try {
    // The management API creates a user without a password. Bootstrap one service identity
    // using ordinary documented signup, only on this unpublished branch, then close signup.
    observeStage('fictional-identity');
    const signUp = await fetcher(new URL(`${endpoint.href.replace(/\/$/, '')}/sign-up/email`), {
      method: 'POST', redirect: 'error',
      headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' },
      body: JSON.stringify({ email, password, name: 'Alegria preview provisioning service' }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!signUp.ok) throw new PreviewProviderError(`Neon signup on disposable branch: HTTP ${signUp.status}`, signUp.status);
    const { user } = await signUp.json();
    if (user?.email !== email || !/^[a-zA-Z0-9_-]{1,128}$/.test(user?.id ?? '')) throw new Error('Unverified service identity.');
    signupStage = 'fictional-role';
    observeStage(signupStage);
    await api('PUT', `${target}/auth/users/${encodeURIComponent(user.id)}/role`, { roles: ['admin'] });
  } catch (error) {
    signupFailed = true;
    throw error;
  } finally {
    observeStage('password-close');
    await api('PATCH', `${target}/auth/email_and_password`, { ...conf, disable_sign_up: true });
    if (signupFailed) observeStage(signupStage);
  }
  observeStage('password-readback');
  const settings = await api('GET', `${target}/auth/email_and_password`);
  if (settings.disable_sign_up !== true || settings.enabled !== true || settings.require_email_verification !== false ||
      (relay && (settings.send_verification_email_on_sign_up !== false || settings.send_verification_email_on_sign_in !== false))) {
    throw new Error('Neon auth settings did not match the isolated preview policy.');
  }
  if (capture) {
    // The branch was fresh, unpublished and previously proven to have no Auth.
    // Nevertheless, no inherited webhook may divert any captured message.
    const hook = await api('GET', `${target}/auth/webhooks`);
    if (hook.enabled !== false) throw new Error('Preview mail requires webhook delivery to be disabled.');
    const sender = 'auth-preview@test.alegria2027.fr';
    await api('PATCH', `${target}/auth/email_provider`, {
      type: 'standard', host: receiver, port: mailPort,
      username: env.NEON_AUTH_CAPTURE_SMTP_USERNAME, password: env.NEON_AUTH_CAPTURE_SMTP_PASSWORD,
      sender_email: sender, sender_name: 'Alegria (preview)',
    });
    await api('PATCH', `${target}/auth/plugins/magic-link`, { enabled: true, expires_in: 5, disable_sign_up: true });
    const [mail, plugins] = await Promise.all([
      api('GET', `${target}/auth/email_provider`), api('GET', `${target}/auth/plugins`),
    ]);
    if (mail.type !== 'standard' || mail.host !== receiver || mail.port !== mailPort || mail.sender_email !== sender ||
        plugins.magic_link?.enabled !== true || plugins.magic_link?.disable_sign_up !== true || plugins.magic_link?.expires_in !== 5 ||
        settings.revoke_sessions_on_password_reset !== true) throw new Error('Preview mail settings did not pass readback.');
  }
  observeStage('origin-allow');
  if (!localProof) await api('POST', `${target}/auth/domains`, { domain: appOrigin, auth_provider: 'better_auth' }, { emptyCreated: true });
  observeStage('localhost-close');
  await api('PATCH', `${target}/auth/allow_localhost`, { allow_localhost: localProof });
  observeStage('origin-readback');
  const [authCheck, domainsCheck, localhostCheck] = await Promise.all([
    api('GET', `${target}/auth`), api('GET', `${target}/auth/domains`), api('GET', `${target}/auth/allow_localhost`),
  ]);
  if (authCheck.branch_id !== branch || authCheck.db_name !== DATABASE || authCheck.auth_provider !== 'better_auth' ||
      authCheck.base_url?.replace(/\/$/, '') !== endpoint.href.replace(/\/$/, '') || localhostCheck.allow_localhost !== localProof ||
      (!localProof && !domainsCheck.domains?.some((x) => x.domain === appOrigin))) throw new Error('Neon branch and origin review failed.');
  observeStage('database-attestation');
  await attestDatabase(direct);
  return {
    DATABASE_URL: pooled, DATABASE_URL_DIRECT: direct, DB_SSL: 'true',
    NEON_AUTH_BASE_URL: base, NEON_AUTH_APP_ORIGIN: appOrigin,
    NEON_AUTH_SERVICE_EMAIL: email, NEON_AUTH_SERVICE_PASSWORD: password,
    NEON_AUTH_SEED_TARGET: 'disposable-preview',
    ...(!localProof ? { NEON_AUTH_DEMO_EMAIL_DOMAIN: 'test.alegria2027.fr' } : {}),
    ...(capture ? { NEON_AUTH_EMAIL_LINKS_MODE: 'capture' } : {}),
    ...(proof ? { NEON_AUTH_PROOF_RUN_ID: run } : {}),
  };
}

export async function attestPreviewSmtp({ host, port, user, pass }) {
  const { createTransport } = await import('nodemailer');
  const transport = createTransport({
    host, port, secure: port === 465, requireTLS: port === 587,
    auth: { user, pass }, tls: { servername: host, rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    connectionTimeout: 8_000, greetingTimeout: 8_000, socketTimeout: 8_000, logger: false, debug: false,
  });
  try {
    // verify() negotiates certificate-checked TLS and SMTP AUTH without sending any mail.
    await transport.verify();
  } catch {
    throw new Error('Could not attest trusted TLS and authenticated capture SMTP.');
  } finally { transport.close(); }
}

export async function attestPreviewDatabase(connectionString) {
  const { Client } = await import('pg');
  const client = new Client({ connectionString, ssl: { rejectUnauthorized: true } });
  await client.connect();
  try {
    const { rows: [{ name, existing }] } = await client.query(
      "SELECT current_database() AS name, to_regclass('public.users') AS existing",
    );
    if (name !== DATABASE || existing !== null) throw new Error('Preview database is not fresh.');
    await client.query('CREATE TABLE preview_neon_seed_safety (purpose text PRIMARY KEY)');
    await client.query("INSERT INTO preview_neon_seed_safety(purpose) VALUES ('fictional-auth-preview')");
  } finally { await client.end(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = process.env.NEON_AUTH_PREVIEW_ENV_FILE;
  if (!out || !out.startsWith('/')) throw new Error('An absolute private NEON_AUTH_PREVIEW_ENV_FILE is required.');
  // Reserve the output before any mutation; fail rather than overwrite an existing credential file.
  await writeFile(out, '', { flag: 'wx', mode: 0o600 });
  const variables = await provisionPreview(process.env, {
    attestSmtp: attestPreviewSmtp, attestDatabase: attestPreviewDatabase,
  });
  await writeFile(out, Object.entries(variables).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 });
  console.log('Verified branch-local Auth; credentials written to the private env file.');
}
