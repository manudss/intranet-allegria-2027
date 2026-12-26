import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Repository } from 'typeorm';
import type { User, UserRole } from '../entities';
import { AuthService } from './auth.service';
import type { MagicMailAttempt } from './magic-mail-attempt';
import type { NeonAuth } from './neon-auth';
import { durableDemoSignInTarget, durableSignupEnabled, DURABLE_DEMO_ORIGINS } from './ovh-durable-auth';
import { assertAuthOrigin } from './auth-token.guard';
import { browserCookies, neonConfig } from './neon-auth';

const email = 'admin@capture.example.invalid';
const identity = { id: 'synthetic-subject', email, emailVerified: true };
const cookie = '__Secure-neon-auth.session_token=fixture';
const binding = vi.fn();
const roles = vi.fn();
const provider = { signIn: vi.fn(), signOut: vi.fn(), getSession: vi.fn() };
const service = new AuthService({ query: binding } as unknown as Repository<User>,
  { find: roles } as unknown as Repository<UserRole>, provider as unknown as NeonAuth, {} as MagicMailAttempt);

beforeEach(() => {
  vi.stubEnv('NEON_AUTH_DURABLE_CANARY', 'true');
  vi.stubEnv('NEON_AUTH_OVH_DEMO_SIGN_IN', 'seeded-preprod-v1');
  vi.stubEnv('ALEGRIA_PREPROD_STRICT_DB', 'true');
  vi.stubEnv('OVH_AUTH_TARGET_BRANCH', 'br-fixture-separated');
  vi.stubEnv('OVH_AUTH_TARGET_ENDPOINT', 'ep-fixture');
  vi.stubEnv('OVH_AUTH_TARGET_DATABASE', 'fixture_auth');
  vi.stubEnv('OVH_AUTH_TARGET_RUNTIME_ROLE', 'fixture_runtime');
  vi.stubEnv('OVH_AUTH_TARGET_MIGRATION_ROLE', 'fixture_migration');
  vi.stubEnv('OVH_AUTH_TARGET_CAPTURE_DOMAIN', 'capture.example.invalid');
  vi.stubEnv('OVH_AUTH_TARGET_ORIGIN', 'https://test-intranet.alegria2027.fr');
  vi.stubEnv('NEON_AUTH_APP_ORIGIN', 'https://test-intranet.alegria2027.fr');
  vi.stubEnv('NEON_AUTH_BASE_URL', 'https://ep-fixture.neonauth.eu-central-1.aws.neon.tech/fixture_auth/auth');
  vi.stubEnv('DATABASE_URL', 'postgresql://fixture_runtime:fixture@ep-fixture-pooler.eu-central-1.aws.neon.tech/fixture_auth?sslmode=verify-full');
  binding.mockReset().mockResolvedValue([{ id: 42 }]);
  roles.mockReset().mockResolvedValue([{ role: { code: 'HEALTH' } }]);
  provider.signIn.mockReset().mockResolvedValue({ user: identity, cookie, cookies: [cookie] });
  provider.getSession.mockReset().mockResolvedValue(identity);
  provider.signOut.mockReset().mockResolvedValue([]);
});
afterEach(() => vi.unstubAllEnvs());

describe('durable seeded demo login', () => {
  it('keeps seeded verified subjects and roles usable with signup closed', async () => {
    expect(durableSignupEnabled()).toBe(false);
    expect(await service.login(email, 'fixture-password')).toEqual({ user: { id: 42, email, roles: ['HEALTH'] }, cookies: [cookie] });
    expect(await service.resolveSession(cookie)).toEqual({ id: 42, email, roles: ['HEALTH'] });
    const [sql, params] = binding.mock.calls[0];
    expect(sql).toContain("s.status='complete'");
    expect(sql).toContain('b.subject=$1 AND b.email=$2 AND u.neon_auth_id=$1');
    expect(params).toEqual([identity.id, email, process.env.NEON_AUTH_BASE_URL, process.env.NEON_AUTH_APP_ORIGIN,
      'capture.example.invalid', 'fixture_auth', 'fixture_runtime', 'br-fixture-separated', 'ep-fixture']);
  });

  it('rejects unverified identities and accounts without a completed seed binding', async () => {
    provider.getSession.mockResolvedValueOnce({ ...identity, emailVerified: false });
    expect(await service.resolveSession(cookie)).toBeNull();
    expect(binding).not.toHaveBeenCalled();
    binding.mockResolvedValue([]);
    await expect(service.login(email, 'fixture-password')).rejects.toThrow('Ce compte');
    expect(roles).not.toHaveBeenCalled();
    expect(provider.signOut).toHaveBeenCalledWith(cookie);
  });

  it('pins auth writes to the same trusted test host and never shares cookies between hosts', () => {
    for (const origin of DURABLE_DEMO_ORIGINS) {
      expect(() => assertAuthOrigin({ headers: { origin, host: new URL(origin).host } })).not.toThrow();
      expect(() => assertAuthOrigin({ headers: { origin, host: 'outside.example.invalid' } })).toThrow('Origine');
    }
    for (const origin of ['https://intranet.alegria2027.fr', 'https://test-m.alegria2027.fr.evil.invalid', 'http://test-m.alegria2027.fr']) {
      expect(() => assertAuthOrigin({ headers: { origin, host: new URL(origin).host } })).toThrow('Origine');
    }
    expect(browserCookies(new Headers({ 'set-cookie': `${cookie}; Domain=.alegria2027.fr; Path=/; Secure; HttpOnly` })))
      .toEqual([`${cookie}; Path=/; HttpOnly; Secure; SameSite=Strict`]);
  });

  it('keeps the private provider bound to the same exact database target and never opens signup', () => {
    vi.stubEnv('OVH_AUTH_PRIVATE_TRANSPORT', 'unix-v1');
    vi.stubEnv('NEON_AUTH_BASE_URL', `${DURABLE_DEMO_ORIGINS[0]}/api/auth`);
    expect(neonConfig()).toMatchObject({ privateTransport: true });
    expect(durableDemoSignInTarget()).toMatchObject({ privateTransport: true });
    expect(durableSignupEnabled()).toBe(false);
    vi.stubEnv('DATABASE_URL', 'postgresql://fixture_runtime:fixture@ep-other-pooler.eu-central-1.aws.neon.tech/fixture_auth?sslmode=verify-full');
    expect(durableDemoSignInTarget()).toBeNull();
    expect(() => neonConfig()).toThrow('Configuration');
  });

  it('cannot combine the public signup window with a seeded runtime', async () => {
    vi.stubEnv('NEON_AUTH_OVH_TEST_SIGNUP', 'capture-only');
    vi.stubEnv('NEON_AUTH_OVH_TEST_SIGNUP_EXPIRES_AT', new Date(Date.now() + 60_000).toISOString());
    expect(durableDemoSignInTarget()).toBeNull();
    expect(durableSignupEnabled()).toBe(false);
    expect(await service.resolveSession(cookie)).toBeNull();
    expect(binding).not.toHaveBeenCalled();
  });
});
