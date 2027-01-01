import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { createHmac } from 'node:crypto';
import { DataSource } from 'typeorm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service';
import { AuthTokenGuard } from './auth-token.guard';
import { GlobalAuthGuard } from './global-auth.guard';
import { NeonAuth } from './neon-auth';
import { ToolSsoController } from './tool-sso.controller';
import { ToolSsoService } from './tool-sso.service';

const origin = 'https://intranet.fixture.test';
const issuer = 'https://ep-tools.neonauth.us-east-1.aws.neon.tech/fixture/auth';
const callback = 'https://cloud.fixture.test/apps/user_oidc/code';
const mailpitCallback = 'https://mailpit.fixture.test/oauth2/callback';
const cookie = '__Secure-neon-auth.session_token=fiction';
const identity = { issuer, subject: 'staff-fixture', user: { id: 17, email: 'staff@fixture.test', roles: [] } };
const bridge = 'a'.repeat(48);
const jitsiKey = 'b'.repeat(48);
const mailpitBridge = 'c'.repeat(48);
const query = new URLSearchParams({ client_id: 'nextcloud-fixture', redirect_uri: callback, response_type: 'code', state: 'fixture-state',
  scope: 'openid email profile', code_challenge_method: 'S256', code_challenge: 'Y'.repeat(43), sig: 'signed-fixture' }).toString();
const mailpitQuery = new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(query)),
  client_id: 'mailpit-fixture', redirect_uri: mailpitCallback, state: 'mailpit-state' }).toString();
const form = (raw = query) => new URLSearchParams({ decision: 'accept', oauth_query: raw });

let app: INestApplication;
const auth = { resolveToolIdentity: vi.fn(), resolveSession: vi.fn(), resolveToken: vi.fn(), attestToolIssuer: vi.fn() };
const db = { query: vi.fn() };
const neon = { continueTeamOAuth: vi.fn(), consentTeamOAuth: vi.fn() };
const call = async (path: string, init: RequestInit = {}) => fetch(`${await app.getUrl()}/api/sso/team/${path}`, { redirect: 'manual', ...init });
const post = (body: BodyInit = form(), headers: Record<string, string> = {}): RequestInit => ({ method: 'POST', headers: { origin, cookie, ...headers }, body });

beforeEach(async () => {
  vi.resetAllMocks();
  for (const [k, v] of Object.entries({ NEON_AUTH_BASE_URL: issuer, NEON_AUTH_APP_ORIGIN: origin,
    ALEGRIA_NEXTCLOUD_OIDC_ENABLED: 'true', ALEGRIA_NEXTCLOUD_OIDC_CLIENT_ID: 'nextcloud-fixture', ALEGRIA_NEXTCLOUD_OIDC_CALLBACK: callback,
    ALEGRIA_NEXTCLOUD_ACCESS_TOKEN: bridge, ALEGRIA_MAILPIT_OIDC_ENABLED: 'true', ALEGRIA_MAILPIT_OIDC_CLIENT_ID: 'mailpit-fixture',
    ALEGRIA_MAILPIT_OIDC_CALLBACK: mailpitCallback, ALEGRIA_MAILPIT_ACCESS_TOKEN: mailpitBridge, ALEGRIA_JITSI_SSO_ENABLED: 'true', ALEGRIA_JITSI_DOMAIN: 'visio.fixture.test',
    ALEGRIA_JITSI_JWT_SUBJECT: 'meet.jitsi', ALEGRIA_JITSI_APP_ID: 'alegria-fixture', ALEGRIA_JITSI_AUDIENCE: 'jitsi', ALEGRIA_JITSI_APP_SECRET: jitsiKey })) vi.stubEnv(k, v);
  auth.resolveToolIdentity.mockResolvedValue(identity);
  auth.resolveSession.mockResolvedValue(identity.user);
  db.query.mockResolvedValue([1]);
  const mod = await Test.createTestingModule({
    imports: [ThrottlerModule.forRoot([{ name: 'tool-sso', ttl: 600000, limit: 8 }])],
    controllers: [ToolSsoController],
    providers: [ToolSsoService, AuthTokenGuard, { provide: APP_GUARD, useClass: GlobalAuthGuard },
      { provide: DataSource, useValue: db }, { provide: AuthService, useValue: auth }, { provide: NeonAuth, useValue: neon }],
  }).compile();
  app = mod.createNestApplication();
  app.setGlobalPrefix('api');
  await app.listen(0, '127.0.0.1');
});
afterEach(async () => { await app?.close(); vi.unstubAllEnvs(); });

describe('OVH tools SSO HTTP (fictional session, provider and DB)', () => {
  it('requires explicit flags and does not affect the disabled default', async () => {
    vi.stubEnv('ALEGRIA_NEXTCLOUD_OIDC_ENABLED', 'false');
    vi.stubEnv('ALEGRIA_JITSI_SSO_ENABLED', 'false');
    vi.stubEnv('ALEGRIA_MAILPIT_OIDC_ENABLED', 'false');
    expect((await call(`login?${query}`)).status).toBe(404);
    expect((await call(`login?${mailpitQuery}`)).status).toBe(404);
    expect((await call('jitsi/rooms', { method: 'POST', headers: { origin, cookie } })).status).toBe(404);
    expect(db.query).not.toHaveBeenCalled();
  });

  it('continues and consents in the existing team session, preserving the exact signed Nextcloud data', async () => {
    neon.continueTeamOAuth.mockResolvedValue(`${origin}/api/sso/team/consent?${query}`);
    neon.consentTeamOAuth.mockResolvedValue(`${callback}?code=fiction&state=fixture-state`);
    const page = await call(`login?${query}`);
    expect(page.status).toBe(200);
    expect(page.headers.get('referrer-policy')).toBe('same-origin');
    expect(await page.text()).toContain('Continuer avec ma session');
    const continued = await call('login', post());
    expect(continued.status).toBe(303);
    expect(continued.headers.get('location')).toBe(`${origin}/api/sso/team/consent?${query}`);
    expect(neon.continueTeamOAuth).toHaveBeenCalledWith(query, cookie);
    const consent = await call('consent', post());
    expect(consent.status).toBe(303);
    expect(consent.headers.get('location')).toBe(`${callback}?code=fiction&state=fixture-state`);
    expect(neon.consentTeamOAuth).toHaveBeenCalledWith(query, cookie, true);
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('"isActive"=true'), [identity.subject, 'nextcloud']);
    expect(auth.attestToolIssuer).toHaveBeenCalledWith(issuer);
  });

  it('rejects wrong origin, absent/inactive sessions, wrong client/redirect, missing PKCE and absent rights', async () => {
    expect((await call('login', post(form(), { origin: 'https://other.fixture.test' }))).status).toBe(403);
    expect((await call('login', post(form(), { cookie: '' }))).status).toBe(401);
    auth.resolveToolIdentity.mockResolvedValueOnce(null);
    expect((await call('login', post())).status).toBe(401);
    expect((await call('login', post(form(`${query}&client_id=another`)))).status).toBe(400);
    expect((await call('login', post(form(query.replace(/https%3A%2F%2Fcloud\./, 'https%3A%2F%2Fother.'))))).status).toBe(400);
    expect((await call('login', post(form(query.replace('S256', 'plain'))))).status).toBe(400);
    // Le fournisseur repete ba_param une fois par parametre transmis : la page doit s'afficher.
    expect((await call(`login?${query}&ba_iat=1&ba_param=client_id&ba_param=redirect_uri`)).status).toBe(200);
    expect((await call(`login?${query}&ba_param=client%20id`)).status).toBe(400);
    expect((await call(`login?${query}&state=other`)).status).toBe(400);
    db.query.mockResolvedValueOnce([]);
    expect((await call('consent', post())).status).toBe(403);
    expect(neon.continueTeamOAuth).not.toHaveBeenCalled();
    expect(neon.consentTeamOAuth).not.toHaveBeenCalled();
  });

  it('does not redirect to an unregistered host or accept state substitution', async () => {
    neon.continueTeamOAuth.mockResolvedValueOnce('https://other.fixture.test/?code=fiction&state=fixture-state')
      .mockResolvedValueOnce(`${callback}?code=fiction&state=wrong`);
    expect((await call('login', post())).status).toBe(503);
    expect((await call('login', post())).status).toBe(503);
  });

  it('rechecks stored Nextcloud entitlement for a verified issuer and subject, without browser credentials', async () => {
    const body = JSON.stringify({ iss: issuer, sub: identity.subject });
    const path = 'entitlements/nextcloud';
    const headers = { authorization: `Bearer ${bridge}`, 'content-type': 'application/json' };
    expect((await call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body })).status).toBe(404);
    expect((await call(path, { method: 'POST', headers, body: JSON.stringify({ iss: `${issuer}-other`, sub: identity.subject }) })).status).toBe(400);
    expect(db.query).not.toHaveBeenCalled();
    expect(await (await call(path, { method: 'POST', headers, body })).json()).toEqual({ allowed: true });
    db.query.mockResolvedValueOnce([]);
    expect(await (await call(path, { method: 'POST', headers, body })).json()).toEqual({ allowed: false });
  });

  it('keeps the Mailpit web login bound to its own client, callback and explicit staff entitlement', async () => {
    const page = await call(`login?${mailpitQuery}`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('Connexion à la boîte de test Mailpit');
    // Le referent doit rester lisible pour la meme origine, sinon le navigateur omet Origin
    // sur le POST et le controle d origine refuse la connexion.
    expect(page.headers.get('referrer-policy')).toBe('same-origin');
    expect((await call('login', post(form(mailpitQuery), { cookie: '' }))).status).toBe(401);
    db.query.mockResolvedValueOnce([]);
    expect((await call('login', post(form(mailpitQuery)))).status).toBe(403);
    expect(neon.continueTeamOAuth).not.toHaveBeenCalled();
    const wrongCallback = new URLSearchParams(mailpitQuery);
    wrongCallback.set('redirect_uri', callback);
    expect((await call('login', post(form(wrongCallback.toString())))).status).toBe(400);
    neon.continueTeamOAuth.mockResolvedValue(`${origin}/api/sso/team/consent?${mailpitQuery}`);
    neon.consentTeamOAuth.mockResolvedValueOnce(`${callback}?code=fiction&state=mailpit-state`)
      .mockResolvedValueOnce(`${mailpitCallback}?code=fiction&state=mailpit-state`);
    expect((await call('login', post(form(mailpitQuery)))).status).toBe(303);
    expect((await call('consent', post(form(mailpitQuery)))).status).toBe(503);
    const consent = await call('consent', post(form(mailpitQuery)));
    expect(consent.status).toBe(303);
    expect(consent.headers.get('location')).toBe(`${mailpitCallback}?code=fiction&state=mailpit-state`);
    expect(db.query).toHaveBeenCalledWith(expect.any(String), [identity.subject, 'mailpit']);
  });

  it('rejects crossed credentials for the Mailpit guard and applies a fresh decision on every call', async () => {
    const headers = { authorization: `Bearer ${mailpitBridge}`, 'content-type': 'application/json' };
    const body = JSON.stringify({ iss: issuer, sub: identity.subject });
    const path = 'entitlements/mailpit';
    expect((await call('entitlements/nextcloud', { method: 'POST', headers, body })).status).toBe(404);
    expect((await call(path, { method: 'POST', headers: { ...headers, authorization: `Bearer ${bridge}` }, body })).status).toBe(404);
    expect((await call(path, { method: 'POST', headers, body: JSON.stringify({ iss: `${issuer}-wrong`, sub: identity.subject }) })).status).toBe(400);
    expect(db.query).not.toHaveBeenCalled();
    expect(await (await call(path, { method: 'POST', headers, body })).json()).toEqual({ allowed: true });
    db.query.mockResolvedValueOnce([]);
    expect(await (await call(path, { method: 'POST', headers, body })).json()).toEqual({ allowed: false });
    expect(db.query).toHaveBeenLastCalledWith(expect.any(String), [identity.subject, 'mailpit']);
  });

  it('fails closed when the two tools share a registered client or when the durable canary is enabled', async () => {
    vi.stubEnv('ALEGRIA_MAILPIT_OIDC_CLIENT_ID', 'nextcloud-fixture');
    expect((await call(`login?${query}`)).status).toBe(503);
    vi.stubEnv('NEON_AUTH_DURABLE_CANARY', 'true');
    expect((await call(`login?${query}`)).status).toBe(404);
    // Main's global guard refuses first: with the canary on and no complete endpoint pair,
    // the managed identity configuration itself is invalid, so nothing is issued (503, not 401).
    expect((await call('jitsi/rooms', { method: 'POST', headers: { origin, cookie } })).status).toBe(503);
    expect(db.query).not.toHaveBeenCalled();
  });

  it('allows a second entitled staff session in the same room through a scoped invitation', async () => {
    vi.stubEnv('ALEGRIA_JITSI_INVITATION_SECRET', 'k'.repeat(48));
    vi.stubEnv('ALEGRIA_JITSI_JWT_SUBJECT', 'meet.jitsi');
    const created = await call('jitsi/rooms', { method: 'POST', headers: { origin, cookie } });
    expect(created.status).toBe(200);
    const first = await created.json();
    expect(typeof first.invitation).toBe('string');
    expect(first.domain).toBe('visio.fixture.test');
    expect(JSON.parse(Buffer.from(first.jwt.split('.')[1], 'base64url').toString())).toMatchObject({ sub: 'meet.jitsi', context: { user: { moderator: true } } });
    const join = (invitation: string, authCookie = cookie) => call('jitsi/join', {
      method: 'POST', headers: { origin, cookie: authCookie, 'content-type': 'application/json' }, body: JSON.stringify({ invitation }),
    });
    expect((await join(first.invitation, '')).status).toBe(401);
    auth.resolveToolIdentity.mockResolvedValueOnce({ ...identity, subject: 'another-entitled-person' });
    const invited = await join(first.invitation, '__Secure-neon-auth.session_token=second-fixture');
    expect(invited.status).toBe(200);
    const second = await invited.json();
    expect(second.room).toBe(first.room);
    expect(JSON.parse(Buffer.from(second.jwt.split('.')[1], 'base64url').toString())).toMatchObject({ context: { user: { moderator: false } } });
    expect(second.invitation).toBeUndefined();
    expect(db.query).toHaveBeenLastCalledWith(expect.any(String), ['another-entitled-person', 'jitsi']);
    db.query.mockResolvedValueOnce([]);
    expect((await join(first.invitation)).status).toBe(403);
    vi.stubEnv('ALEGRIA_JITSI_INVITATION_SECRET', 'z'.repeat(48));
    expect((await join(first.invitation)).status).toBe(403);
  });

  it('does not infer the JWT subject from the public host', async () => {
    vi.stubEnv('ALEGRIA_JITSI_JWT_SUBJECT', '');
    expect((await call('jitsi/rooms', { method: 'POST', headers: { origin, cookie } })).status).toBe(503);
    expect(db.query).not.toHaveBeenCalled();
  });

  it('issues only a short room-specific Jitsi token and denies new tokens after rights are removed', async () => {
    const path = 'jitsi/rooms';
    const headers = { origin, cookie };
    expect((await call(path, { method: 'POST', headers: { origin } })).status).toBe(401);
    expect((await call(path, { method: 'POST', headers: { ...headers, origin: 'https://other.fixture.test' } })).status).toBe(403);
    const response = await call(path, { method: 'POST', headers });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const result = await response.json();
    const [encodedHeader, encodedClaims, signature] = result.jwt.split('.');
    expect(JSON.parse(Buffer.from(encodedHeader, 'base64url').toString())).toEqual({ alg: 'HS256', typ: 'JWT' });
    const claims = JSON.parse(Buffer.from(encodedClaims, 'base64url').toString());
    expect(claims).toMatchObject({ iss: 'alegria-fixture', aud: 'jitsi', sub: 'meet.jitsi', room: result.room });
    expect(claims.exp - claims.iat).toBe(90);
    expect(result.room).toMatch(/^alegria-[a-f0-9]{24}$/);
    expect(signature).toBe(createHmac('sha256', jitsiKey).update(`${encodedHeader}.${encodedClaims}`).digest('base64url'));
    expect(db.query).toHaveBeenCalledWith(expect.any(String), [identity.subject, 'jitsi']);
    db.query.mockResolvedValueOnce([]);
    expect((await call(path, { method: 'POST', headers })).status).toBe(403);
  });
});
