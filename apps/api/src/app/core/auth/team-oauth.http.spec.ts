import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataSource } from 'typeorm';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TeamOAuthController } from './team-oauth.controller';
import { TeamOAuthService } from './team-oauth.service';
import { NeonAuth } from './neon-auth';

const origin = 'https://al-na-20271225-api.onrender.com';
const issuer = 'https://ep-fiction.neonauth.us-east-1.aws.neon.tech/allegria_tools_auth_preview/auth';
const callback = 'https://outil.fixture.test/auth/callback';
const resource = 'https://outil.fixture.test/';
const cookie = '__Secure-neon-auth.session_token=fixture-session';
const query = new URLSearchParams({ client_id: 'fixture-nextcloud', scope: 'openid profile email', redirect_uri: callback,
  response_type: 'code', state: 'fixture-state', code_challenge_method: 'S256', code_challenge: 'y'.repeat(43), resource, sig: 'fiction' }).toString();
const credential = 'a'.repeat(43);
const realFetch = globalThis.fetch;
const json = (body: unknown, headers?: HeadersInit) => new Response(JSON.stringify(body), { headers });

describe('parcours SSO équipe et contrôle outil sur HTTP, gestionnaire fictif', () => {
  let app: INestApplication;
  const upstream = vi.fn<typeof fetch>();
  const db = { query: vi.fn() };
  beforeEach(async () => {
    vi.stubEnv('ALEGRIA_TEAM_OAUTH_MODE', 'fictional-probe');
    vi.stubEnv('PREVIEW_DEPLOYMENT', 'true');
    vi.stubEnv('NEON_AUTH_PILOT_EXPIRES_AT', new Date(Date.now() + 300000).toISOString());
    vi.stubEnv('NEON_AUTH_APP_ORIGIN', origin);
    vi.stubEnv('NEON_AUTH_BASE_URL', issuer);
    vi.stubEnv('ALEGRIA_TEAM_OAUTH_CLIENTS', JSON.stringify([{ id: 'fixture-nextcloud', tool: 'nextcloud', callback, resource }]));
    vi.stubEnv('ALEGRIA_NEXTCLOUD_ACCESS_TOKEN', credential);
    vi.stubGlobal('fetch', upstream);
    upstream.mockReset();
    db.query.mockReset();
    const mod = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ name: 'auth-mail', ttl: 600000, limit: 8 }])],
      controllers: [TeamOAuthController],
      providers: [TeamOAuthService, NeonAuth, { provide: DataSource, useValue: db }],
    }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.listen(0, '127.0.0.1');
  });
  afterEach(async () => { await app?.close(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
  async function request(path: string, body?: BodyInit, headers: HeadersInit = {}) {
    return realFetch(`${await app.getUrl()}/api/sso/team/${path}`, { method: body ? 'POST' : 'GET', body, headers, redirect: 'manual' });
  }
  const form = (extras: Record<string, string>) => new URLSearchParams({ oauth_query: query, ...extras });
  const user = { id: 'staff-1', email: 'membre@fixture.test' };
  const session = () => json({ user, session: { userId: user.id } });

  it('rend le login et le consentement, puis reprend la demande signée sans changer son URL de retour', async () => {
    const login = await request(`login?${query}`);
    const markup = await login.text();
    expect(login.status).toBe(200);
    expect(login.headers.get('referrer-policy')).toBe('no-referrer');
    expect(markup).toContain('Connexion équipe');
    expect(markup).not.toContain(user.email);
    db.query.mockResolvedValue([1]);
    upstream.mockResolvedValueOnce(json({ user }, { 'set-cookie': `${cookie}; Domain=neon.tech; Path=/auth; Secure` }))
      .mockResolvedValueOnce(json({ url: `${origin}/api/sso/team/consent?${query}`, redirect: true }))
      .mockResolvedValueOnce(session()).mockResolvedValueOnce(session())
      .mockResolvedValueOnce(json({ url: `${callback}?code=fiction&state=fixture-state`, redirect: true }));
    const submission = await request('login', form({ action: 'sign-in', email: user.email, password: 'fixture-pass' }), { origin });
    expect(submission.status).toBe(303);
    expect(submission.headers.getSetCookie()).toEqual([`${cookie}; Path=/; HttpOnly; Secure; SameSite=Strict`]);
    expect(submission.headers.get('location')).toBe(`${origin}/api/sso/team/consent?${query}`);
    const consent = await request(`consent?${query}`, undefined, { cookie });
    const consentMarkup = await consent.text();
    expect(consent.status).toBe(200);
    expect(consentMarkup).toContain('Nom et profil');
    const approval = await request('consent', form({ decision: 'accept' }), { origin, cookie });
    expect(approval.status).toBe(303);
    expect(approval.headers.get('location')).toBe(`${callback}?code=fiction&state=fixture-state`);
    expect(upstream).toHaveBeenNthCalledWith(2, `${issuer}/oauth2/continue`, expect.objectContaining({ body: JSON.stringify({ selected: true, oauth_query: query }) }));
    expect(upstream).toHaveBeenNthCalledWith(5, `${issuer}/oauth2/consent`, expect.objectContaining({ body: JSON.stringify({ accept: true, oauth_query: query }) }));
    const previewDir = process.env.TEAM_OAUTH_VISUAL_DIR;
    if (previewDir) {
      for (const [name, html] of [['login', markup], ['consent', consentMarkup]]) {
        const logo = readFileSync(resolve('apps/web/public/assets/logo-allegria.svg')).toString('base64');
        writeFileSync(resolve(previewDir, `${name}.html`), html.replace('/assets/logo-allegria.svg', `data:image/svg+xml;base64,${logo}`));
      }
    }
  });

  it('refuse une origine de formulaire incorrecte et demande une preuve serveur pour lire le droit', async () => {
    expect((await request('login', form({ action: 'continue' }), { origin: 'https://other.fixture.test', cookie })).status).toBe(403);
    const body = JSON.stringify({ iss: issuer, sub: user.id });
    expect((await request('entitlements/nextcloud', body, { 'content-type': 'application/json' })).status).toBe(404);
    expect(db.query).not.toHaveBeenCalled();
    db.query.mockResolvedValueOnce([1]).mockResolvedValueOnce([]);
    const headers = { authorization: `Bearer ${credential}`, 'content-type': 'application/json' };
    expect(await (await request('entitlements/nextcloud', body, headers)).json()).toEqual({ allowed: true });
    expect(await (await request('entitlements/nextcloud', body, headers)).json()).toEqual({ allowed: false });
    expect(upstream).not.toHaveBeenCalled();
  });
});
