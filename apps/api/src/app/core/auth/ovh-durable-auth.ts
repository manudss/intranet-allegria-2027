import { ServiceUnavailableException } from '@nestjs/common';

export const DURABLE_MODE = 'durable-ovh-preprod';
export const DURABLE_DEMO_SIGN_IN = 'seeded-preprod-v1';
export const DURABLE_SEEDED_CAPTURE = 'capture-with-seed-v1';
export const DURABLE_DOMAIN_CAPTURE = 'capture-domain-with-seed-v1';
const dotAtom = String.raw`[a-z0-9!#$%&'*+/=?^_\x60{|}~-]+`;
export const durableDomainLocalPattern = String.raw`^${dotAtom}(?:\.${dotAtom})*$`;
const durableDomainLocal = new RegExp(durableDomainLocalPattern);
export const DURABLE_DEMO_ORIGINS = [
  'https://test-intranet.alegria2027.fr',
  'https://test-m.alegria2027.fr',
  'https://test-site.alegria2027.fr',
] as const;

export function isDurableAuthCanary(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NEON_AUTH_DURABLE_CANARY !== undefined || env.NEON_AUTH_SEED_TARGET === DURABLE_MODE ||
    env.NEON_AUTH_OVH_TEST_SIGNUP !== undefined || env.NEON_AUTH_OVH_TEST_SIGNUP_EXPIRES_AT !== undefined ||
    env.NEON_AUTH_OVH_DEMO_SIGN_IN !== undefined;
}

export function assertIdentityWritesEnabled(env: NodeJS.ProcessEnv = process.env): void {
  if (isDurableAuthCanary(env)) {
    throw new ServiceUnavailableException('La gestion des comptes est désactivée pendant la recette.');
  }
}

const identifier = /^[a-z][a-z0-9_]{0,62}$/;
const dnsName = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function durableEndpointPair(env: NodeJS.ProcessEnv, migration: boolean) {
  const branch = env.OVH_AUTH_TARGET_BRANCH ?? '';
  const endpoint = env.OVH_AUTH_TARGET_ENDPOINT ?? '';
  const database = env.OVH_AUTH_TARGET_DATABASE ?? '';
  const origin = env.OVH_AUTH_TARGET_ORIGIN ?? '';
  const runtimeRole = env.OVH_AUTH_TARGET_RUNTIME_ROLE ?? '';
  const migrationRole = env.OVH_AUTH_TARGET_MIGRATION_ROLE ?? '';
  const captureDomain = env.OVH_AUTH_TARGET_CAPTURE_DOMAIN ?? '';
  if (!/^br-[a-z0-9-]{1,60}$/.test(branch) || !/^ep-[a-z0-9-]{1,60}$/.test(endpoint) ||
      ![database, runtimeRole, migrationRole].every(value => identifier.test(value)) ||
      ['postgres', 'neondb', 'template0', 'template1'].includes(database) ||
      [runtimeRole, migrationRole].some(role => role === 'postgres' || role === 'neondb_owner' || /^(neon_|pg_)/.test(role)) ||
      runtimeRole === migrationRole || !dnsName.test(captureDomain) ||
      env.NEON_AUTH_DURABLE_CANARY !== 'true' || env.ALEGRIA_PREPROD_STRICT_DB !== 'true' ||
      env.NEON_AUTH_APP_ORIGIN !== origin || env.NEON_DATABASE_URL !== undefined || env.PREVIEW_DEPLOYMENT === 'true' ||
      env.NEON_AUTH_EMAIL_LINKS_MODE !== undefined || env.NEON_AUTH_SERVICE_EMAIL !== undefined ||
      env.NEON_AUTH_SERVICE_PASSWORD !== undefined ||
      (!migration && (env.DATABASE_URL_DIRECT !== undefined || env.NEON_AUTH_SEED_TARGET !== undefined))) return null;
  try {
    const app = new URL(origin);
    if (app.origin !== origin || app.protocol !== 'https:' || app.port || !dnsName.test(app.hostname)) return null;
    const issuer = new URL(env.NEON_AUTH_BASE_URL ?? '');
    const prefix = `${endpoint}.neonauth`;
    const suffix = issuer.hostname.startsWith(prefix) ? issuer.hostname.slice(prefix.length) : '';
    if (!/^(?:\.c-[0-9]+)?\.[a-z0-9-]+\.[a-z0-9-]+\.neon\.tech$/.test(suffix) ||
        issuer.protocol !== 'https:' || issuer.port || issuer.username || issuer.password || issuer.search || issuer.hash ||
        ![`/${database}/auth`, `/${database}/auth/`].includes(issuer.pathname)) return null;
    function validDsn(input: string | undefined, role: string, pooled = false) {
      const url = new URL(input ?? '');
      return url.protocol === 'postgresql:' && url.hostname === `${endpoint}${pooled ? '-pooler' : ''}${suffix}` &&
        url.username === role && !!url.password && (!url.port || url.port === '5432') &&
        url.pathname === `/${database}` && url.search === '?sslmode=verify-full' && !url.hash;
    }
    if (!validDsn(env.DATABASE_URL, runtimeRole, true) ||
        (migration && !validDsn(env.DATABASE_URL_DIRECT, migrationRole))) return null;
    return { issuer: issuer.href.replace(/\/$/, ''), origin, branch, endpoint, database, runtimeRole, migrationRole, captureDomain };
  } catch { return null; }
}

// A deployment switch is insufficient by itself: AuthService also verifies the
// committed seed marker and the explicit subject binding inside PostgreSQL.
export function durableDemoSignInTarget(env: NodeJS.ProcessEnv = process.env) {
  if (env.NEON_AUTH_OVH_DEMO_SIGN_IN !== DURABLE_DEMO_SIGN_IN ||
      (env.NEON_AUTH_OVH_TEST_SIGNUP !== undefined && !seededOtpMode(env)) ||
      env.NEON_AUTH_OVH_TEST_SIGNUP_EXPIRES_AT !== undefined) return null;
  const target = durableEndpointPair(env, false);
  return target?.origin === DURABLE_DEMO_ORIGINS[0] ? target : null;
}

export function isDurableDemoOrigin(origin: string | undefined, host: string | undefined): boolean {
  return DURABLE_DEMO_ORIGINS.some((allowed) => origin === allowed && host === new URL(allowed).host);
}

export function isDurableDemoEmail(email: string, captureDomain: string): boolean {
  const [local, domain, ...extra] = email.split('@');
  return email.length <= 254 && extra.length === 0 && /^[a-z0-9][a-z0-9.-]{0,63}$/.test(local) &&
    dnsName.test(captureDomain) && domain === captureDomain;
}

// Activate only after independent readback of the verified-email and capture-only provider settings.
export function durableSignupEnabled(env: NodeJS.ProcessEnv = process.env, now = Date.now()): boolean {
  if (seededOtpMode(env)) return !!durableDemoSignInTarget(env);
  const expiresAt = env.NEON_AUTH_OVH_TEST_SIGNUP_EXPIRES_AT ?? '';
  const expires = Date.parse(expiresAt);
  return env.NEON_AUTH_OVH_DEMO_SIGN_IN === undefined && env.NEON_AUTH_OVH_TEST_SIGNUP === 'capture-only' &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(expiresAt) &&
    expires > now && expires <= now + 4 * 60 * 60_000 && !!durableEndpointPair(env, false);
}

export function isDurableSignupAddress(email: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const [local, domain, ...extra] = email.split('@');
  const captureDomain = env.OVH_AUTH_TARGET_CAPTURE_DOMAIN ?? '';
  const validLocal = env.NEON_AUTH_OVH_TEST_SIGNUP === DURABLE_DOMAIN_CAPTURE
    ? local.length <= 64 && durableDomainLocal.test(local) : /^recette-[a-z0-9-]{1,42}$/.test(local);
  return email.length <= 254 && extra.length === 0 && validLocal &&
    dnsName.test(captureDomain) && domain === captureDomain;
}

const seededOtpMode = (env: NodeJS.ProcessEnv) => env.NEON_AUTH_OVH_TEST_SIGNUP === DURABLE_SEEDED_CAPTURE ||
  env.NEON_AUTH_OVH_TEST_SIGNUP === DURABLE_DOMAIN_CAPTURE;

export function durableSignupUsesOtp(env: NodeJS.ProcessEnv = process.env): boolean {
  return seededOtpMode(env) && !!durableDemoSignInTarget(env);
}
