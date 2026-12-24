import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { getRepositoryToken } from '@nestjs/typeorm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { User, UserRole } from '../entities';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { NeonAuth } from './neon-auth';
import { MagicMailAttempt, newMagicAttempt, type MailSurface } from './magic-mail-attempt';

const origin = 'https://al-pr93-api.onrender.com';
const upstream = 'https://ep-test.neonauth.eu-west-1.aws.neon.tech/allegria_auth_preview/auth';
const email = 'admin@test.alegria2027.fr';
const sessionCookie = '__Secure-neon-auth.session_token=manager-session';
const identity = { id: 'managed-user', email };
const account = { id: 1, email, neonAuthId: identity.id, isActive: true };
const mail = { email, surface: 'mobile' };

const realFetch = globalThis.fetch;
const reply = (value: unknown, headers?: HeadersInit) => new Response(JSON.stringify(value), { headers });

describe('preview auth emails, HTTP against a fictitious manager', () => {
  let app: INestApplication;
  const provider = vi.fn<typeof fetch>();
  beforeEach(async () => {
    vi.stubEnv('NEON_AUTH_BASE_URL', upstream);
    vi.stubEnv('NEON_AUTH_APP_ORIGIN', origin);
    vi.stubEnv('PREVIEW_DEPLOYMENT', 'true');
    vi.stubEnv('NEON_AUTH_EMAIL_LINKS_MODE', 'capture');
    provider.mockReset();
    const pending = new Map<string, { secret: string; subject: string; surface: MailSurface }>();
    const attempts = {
      remember: async (a: ReturnType<typeof newMagicAttempt>, subject: string, surface: MailSurface) => { pending.set(a.id, { subject, surface, secret: a.secret }); },
      take: async (id: string, cookie: string, surface: MailSurface) => {
        const entry = pending.get(id);
        if (!entry || entry.surface !== surface || !cookie?.split(';').map(x => x.trim()).includes(`__Host-allegria.magic-attempt=${entry.secret}`)) return null;
        pending.delete(id);
        return entry.subject;
      },
    };

    vi.stubGlobal('fetch', provider);
    const mod = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ name: 'auth-mail', ttl: 600000, limit: 8 }])],
      controllers: [AuthController],
      providers: [AuthService, NeonAuth, { provide: MagicMailAttempt, useValue: attempts },
        { provide: getRepositoryToken(User), useValue: { findOneBy: async (criteria: { email?: string; neonAuthId?: string; isActive: boolean }) =>
          criteria.isActive && (criteria.email === email || criteria.neonAuthId === identity.id) ? account : null } },
        { provide: getRepositoryToken(UserRole), useValue: { find: async () => [{ role: { code: 'ADMIN' } }] } },
      ],
    }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.listen(0, '127.0.0.1');
  });
  afterEach(async () => {
    await app?.close();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  async function call(path: string, { data, from = origin, cookie }: { data?: unknown; from?: string; cookie?: string } = {}) {
    return realFetch(`${await app.getUrl()}${path}`, {
      method: data ? 'POST' : 'GET', redirect: 'manual',
      headers: { ...(data ? { 'content-type': 'application/json', origin: from } : {}), ...(cookie ? { cookie } : {}) },
      body: data ? JSON.stringify(data) : undefined,
    });
  }

  it('keeps mail off on persistent origins and refuses cross-origin and injected redirect input', async () => {
    expect((await call('/api/auth/password-reset/request', { data: mail, from: 'https://other.example' })).status).toBe(403);
    expect((await call('/api/auth/magic-link/request', { data: { ...mail, callbackURL: 'https://other.example/' } })).status).toBe(400);
    expect(await (await call('/api/auth/email-options')).json()).toEqual({ enabled: true });
    vi.stubEnv('NEON_AUTH_APP_ORIGIN', 'https://alegria.example');
    expect(await (await call('/api/auth/email-options')).json()).toEqual({ enabled: false });
    expect((await call('/api/auth/magic-link/request', { data: mail, from: 'https://alegria.example' })).status).toBe(404);
    expect(provider).not.toHaveBeenCalled();
  });

  it('does not contact real inboxes or a non-application identity; throttles repeated requests', async () => {
    for (const address of ['person@example.com', 'provision-service@allegria.local', 'unlisted@test.alegria2027.fr', 'x@test.alegria2027.fr', 'y@test.alegria2027.fr']) {
      const response = await call('/api/auth/password-reset/request', { data: { ...mail, email: address } });
      expect(response.status).toBe(202);
      expect(await response.text()).toBe('');
    }
    expect((await call('/api/auth/password-reset/request', { data: mail })).status).toBe(429);
    expect(provider).not.toHaveBeenCalled();
  });

  it('uses the managed reset endpoints, removes the token from the application URL and never sends it to JS', async () => {
    provider.mockResolvedValueOnce(reply({ status: true })).mockResolvedValueOnce(reply({ status: true }));
    expect((await call('/api/auth/password-reset/request', { data: mail })).status).toBe(202);
    expect(provider).toHaveBeenNthCalledWith(1, `${upstream}/request-password-reset`, expect.objectContaining({
      body: JSON.stringify({ email, redirectTo: `${origin}/api/auth/password-reset/callback/mobile` }), redirect: 'error',
    }));
    const callback = await call('/api/auth/password-reset/callback/mobile?token=manager-reset');
    expect(callback.status).toBe(303);
    expect(callback.headers.get('location')).toBe('/m/login?auth=reset');
    expect(callback.headers.get('referrer-policy')).toBe('no-referrer');
    const cookie = callback.headers.getSetCookie()[0];
    expect(cookie).toMatch(/HttpOnly; Secure; SameSite=Strict/);
    expect(await callback.text()).not.toContain('manager-reset');
    const reset = { newPassword: 'fixture-new-password' };
    expect((await call('/api/auth/password-reset/complete', { data: reset, cookie: cookie.split(';')[0] })).status).toBe(204);
    expect(provider).toHaveBeenNthCalledWith(2, `${upstream}/reset-password`, expect.objectContaining({
      body: JSON.stringify({ token: 'manager-reset', ...reset }),
    }));
    expect((await call('/api/auth/password-reset/complete', { data: reset })).status).toBe(400);
    expect(provider).toHaveBeenCalledTimes(2);
  });

  it('exchanges Neon’s magic proof only after consuming the Alegria browser proof', async () => {
    provider.mockResolvedValueOnce(reply({ status: true }))
      .mockResolvedValueOnce(reply({}, { 'set-cookie': `${sessionCookie}; Domain=neon.tech; Path=/api/auth; Secure` }))
      .mockResolvedValueOnce(reply({ user: identity, session: { userId: identity.id } }));
    const unknown = await call('/api/auth/magic-link/request', { data: { ...mail, email: 'unknown@test.alegria2027.fr' } });
    expect(unknown.status).toBe(202);
    expect(unknown.headers.getSetCookie()[0]).toMatch(/^__Host-allegria\.magic-attempt=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=300$/);
    const started = await call('/api/auth/magic-link/request', { data: mail });
    expect(started.status).toBe(202);
    const startCookie = started.headers.getSetCookie()[0];
    expect(startCookie).toMatch(/^__Host-allegria\.magic-attempt=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=300$/);
    const cookie = startCookie.split(';')[0];
    const { callbackURL } = JSON.parse(String(provider.mock.calls[0][1]?.body));
    const callback = new URL(callbackURL);
    expect(callback.origin).toBe(origin);
    expect(callback.pathname).toBe('/api/auth/magic-link/callback/mobile');
    expect(callback.searchParams.get('attempt')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(cookie).not.toContain(callback.searchParams.get('attempt'));
    callback.searchParams.set('neon_auth_session_verifier', 'ml-manager-verifier');
    const route = `${callback.pathname}${callback.search}`;
    const missing = await call(route, { cookie: 'other=ignored' });
    expect(missing.status).toBe(303);
    expect(missing.headers.get('location')).toBe('/m/login?auth=magic-error');
    const wrongSurface = await call(route.replace('/mobile?', '/web?'), { cookie });
    expect(wrongSurface.headers.get('location')).toBe('/login?auth=magic-error');
    expect(provider).toHaveBeenCalledTimes(1);
    const finished = await call(route, { cookie: `${cookie}; other=ignored` });
    expect(finished.status).toBe(303);
    expect(finished.headers.get('location')).toBe('/m/');
    expect(finished.headers.getSetCookie()).toContain(`${sessionCookie}; Path=/; HttpOnly; Secure; SameSite=Strict`);
    expect(await finished.text()).not.toContain('ml-manager-verifier');
    expect(provider).toHaveBeenNthCalledWith(2, `${upstream}/get-session?neon_auth_session_verifier=ml-manager-verifier&disableCookieCache=true`,
      expect.objectContaining({ headers: expect.objectContaining({ 'x-neon-auth-middleware': 'true' }) }));
    expect(provider.mock.calls[1][1]?.headers).not.toHaveProperty('cookie');
    expect(provider).toHaveBeenNthCalledWith(3, `${upstream}/get-session?disableCookieCache=true`,
      expect.objectContaining({ headers: expect.objectContaining({ cookie: sessionCookie }) }));
    expect((await call(route, { cookie })).headers.get('location')).toBe('/m/login?auth=magic-error');
    expect(provider).toHaveBeenCalledTimes(3);
  });
  it('does not install a valid manager session for a different subject than the original request', async () => {
    const other = { ...identity, id: 'different-manager-subject' };
    provider.mockResolvedValueOnce(reply({ status: true }))
      .mockResolvedValueOnce(reply({}, { 'set-cookie': `${sessionCookie}; Secure` }))
      .mockResolvedValueOnce(reply({ user: other, session: { userId: other.id } }))
      .mockResolvedValueOnce(reply({ success: true }));
    const initiation = await call('/api/auth/magic-link/request', { data: mail });
    const cookie = initiation.headers.getSetCookie()[0].split(';')[0];
    const callback = new URL(JSON.parse(String(provider.mock.calls[0][1]?.body)).callbackURL);
    callback.searchParams.set('neon_auth_session_verifier', 'ml-fixture-other-account');
    const response = await call(`${callback.pathname}${callback.search}`, { cookie });
    expect(response.headers.get('location')).toBe('/m/login?auth=magic-error');
    expect(response.headers.getSetCookie()).not.toEqual(expect.arrayContaining([expect.stringContaining(sessionCookie)]));
    expect(provider).toHaveBeenNthCalledWith(4, `${upstream}/sign-out`,
      expect.objectContaining({ headers: expect.objectContaining({ cookie: sessionCookie }) }));
  });

});
