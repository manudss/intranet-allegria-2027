import { request } from 'node:http';
import { Controller, Get, type INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { HomeController } from '../home/home.controller';
import { HomeService } from '../home/home.service';
import { AccessRightsService } from '../access-rights/access-rights.service';
import { RoleGuard } from './role.guard';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { User, UserRole } from '../entities';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthTokenGuard } from './auth-token.guard';
import { GlobalAuthGuard } from './global-auth.guard';
import { MagicMailAttempt } from './magic-mail-attempt';
import { NeonAuth } from './neon-auth';
import { PublicProgramController } from '../program/public-program.controller';
import { ProgramService } from '../program/program.service';
import { ProgramController } from '../program/program.controller';
import { ProgramMissionTimingService } from '../program/program-mission-timing.service';
import { DURABLE_DEMO_ORIGINS } from './ovh-durable-auth';

@Controller('test-business')
class TestBusinessController {
  @Get()
  business() { return { syntheticBusinessData: true }; }
}

const origin = 'https://app.example.invalid';
const DURABLE_DB = 'fixture_auth';
const DURABLE_ENDPOINT = 'ep-fictional-fixture';
const DURABLE_RUNTIME_ROLE = 'fixture_runtime';
const captureDomain = 'capture.example.invalid';
const base = '/api/auth/test-account';
const suffix = '.eu-central-1.aws.neon.tech';
const issuer = `https://${DURABLE_ENDPOINT}.neonauth${suffix}/${DURABLE_DB}/auth`;
const mail = `recette-http-fixture@${captureDomain}`;
const pwd = 'fixture-only-passphrase';
const cookie = '__Secure-neon-auth.session_token=fixture-test-cookie';
const fetchLocal = globalThis.fetch;
const response = (value: unknown, status = 200, headers?: HeadersInit) => new Response(JSON.stringify(value), { status, headers });

// Services run through actual Nest HTTP routes and the default app guard. Only
// the external provider, mailbox transport and data repositories are fixtures.
describe('OVH test signup', () => {
  let app: INestApplication;
  const capturedMail: { to: string; continueAt: string }[] = [];
  const provider = vi.fn<typeof fetch>();
  const businessLookup = vi.fn();
  const accessGrants = vi.fn();
  let signup: boolean, verified: boolean, session: boolean, autoSignIn: boolean, linked: boolean;
  const rolelessBinding = vi.fn();
  const usersList = vi.fn();

  beforeEach(async () => {
    signup = verified = session = autoSignIn = linked = false;
    usersList.mockReset().mockResolvedValue([{ email: 'fixture-business-record@example.invalid' }]);
    rolelessBinding.mockReset().mockImplementation(async (sql: string, params: string[]) => {
      if (sql.startsWith('SELECT public.ovh_create_test_signup')) {
        expect(params).toEqual([mail, 'fixture-subject']);
        expect(verified).toBe(true);
        linked = true;
      } else {
        expect(sql).toContain('public.ovh_test_signup_bindings');
        expect(params).toEqual(['fixture-subject', mail]);
      }
      return linked ? [{ id: 42 }] : [];
    });
    capturedMail.length = 0;
    businessLookup.mockReset().mockResolvedValue(null);
    accessGrants.mockReset().mockResolvedValue({});
    vi.stubEnv('NEON_AUTH_DURABLE_CANARY', 'true');
    vi.stubEnv('OVH_AUTH_TARGET_BRANCH', 'br-fixture-isolated');
    vi.stubEnv('OVH_AUTH_TARGET_ENDPOINT', DURABLE_ENDPOINT);
    vi.stubEnv('OVH_AUTH_TARGET_DATABASE', DURABLE_DB);
    vi.stubEnv('OVH_AUTH_TARGET_ORIGIN', origin);
    vi.stubEnv('OVH_AUTH_TARGET_RUNTIME_ROLE', DURABLE_RUNTIME_ROLE);
    vi.stubEnv('OVH_AUTH_TARGET_MIGRATION_ROLE', 'fixture_migration');
    vi.stubEnv('OVH_AUTH_TARGET_CAPTURE_DOMAIN', captureDomain);
    vi.stubEnv('NEON_AUTH_OVH_TEST_SIGNUP', 'capture-only');
    vi.stubEnv('NEON_AUTH_OVH_TEST_SIGNUP_EXPIRES_AT', new Date(Date.now() + 90_000).toISOString());
    vi.stubEnv('ALEGRIA_PREPROD_STRICT_DB', 'true');
    vi.stubEnv('NEON_AUTH_APP_ORIGIN', origin);
    vi.stubEnv('NEON_AUTH_BASE_URL', issuer);
    vi.stubEnv('DATABASE_URL', `postgresql://${DURABLE_RUNTIME_ROLE}:fixture@${DURABLE_ENDPOINT}-pooler${suffix}/${DURABLE_DB}?sslmode=verify-full`);
    const user = () => ({ id: 'fixture-subject', email: mail, emailVerified: verified });
    provider.mockReset().mockImplementation(async (input, init) => {
      expect(String(input).startsWith(`${issuer}/`)).toBe(true);
      expect(new Headers(init?.headers).get('origin')).toBe(origin);
      const path = String(input).slice(issuer.length + 1);
      if (path === 'sign-up/email') {
        expect(JSON.parse(String(init?.body))).toEqual({ email: mail, password: pwd, name: 'Compte de recette', callbackURL: `${origin}${base}` });
        signup = true;
        capturedMail.push({ to: mail, continueAt: `${origin}${base}` });
        session = autoSignIn;
        return response({ user: user() }, 200, autoSignIn ? { 'set-cookie': `${cookie}; Secure; HttpOnly; Path=/` } : undefined);
      }
      if (path === 'sign-in/email') {
        if (!signup) return response(null, 401);
        session = true;
        return response({ user: user() }, 200, { 'set-cookie': `${cookie}; Secure; HttpOnly; Path=/` });
      }
      if (path === 'get-session?disableCookieCache=true') {
        if (!session || new Headers(init?.headers).get('cookie') !== cookie) return response(null, 401);
        return response({ user: user(), session: { userId: 'fixture-subject' } });
      }
      if (path === 'sign-out') {
        expect(new Headers(init?.headers).get('cookie')).toBe(cookie);
        session = false;
        return response({ success: true });
      }
      throw new Error('Unexpected outbound request');
    });
    vi.stubGlobal('fetch', provider);
    const mod = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ name: 'auth-mail', ttl: 600000, limit: 8 }])],
      controllers: [AuthController, TestBusinessController, UsersController, HomeController, PublicProgramController, ProgramController],
      providers: [AuthService, NeonAuth, AuthTokenGuard, HomeService, RoleGuard,
        { provide: AccessRightsService, useValue: { effective: accessGrants } },
        { provide: DataSource, useValue: { query: businessLookup } },
        { provide: ProgramService, useValue: { getPublicProgramDay: (date: string) => ({ date, updatedAt: null, sequences: [] }),
          getDay: (date: string) => ({ date, sequences: [{ id: 1 }] }) } },
        { provide: ProgramMissionTimingService, useValue: {} },
        { provide: UsersService, useValue: { findAll: usersList } }, { provide: APP_GUARD, useClass: GlobalAuthGuard },
        { provide: MagicMailAttempt, useValue: {} },
        { provide: getRepositoryToken(User), useValue: { findOneBy: businessLookup, query: rolelessBinding } },
        { provide: getRepositoryToken(UserRole), useValue: { find: businessLookup } }],
    }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.listen(0, '127.0.0.1');
  });

  afterEach(async () => {
    await app?.close();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  async function call(path: string, form?: Record<string, string>, token?: string, from = origin) {
    return fetchLocal(`${await app.getUrl()}${path}`, { redirect: 'manual', method: form ? 'POST' : 'GET',
      headers: { ...(form ? { origin: from } : {}), ...(token ? { cookie: token } : {}) },
      body: form ? new URLSearchParams(form) : undefined });
  }

  it('captures the verification, isolates business access, and logs a test session out', async () => {
    const page = await call(base);
    expect(page.headers.get('content-type')).toContain('text/html');
    expect(await page.text()).toContain('Créer un compte de test');
    const setup = await call(`${base}/signup`, { email: mail, password: pwd });
    expect(setup.status).toBe(303);
    expect(setup.headers.get('location')).toBe(`${base}?status=check`);
    expect(setup.headers.has('set-cookie')).toBe(false);
    expect(capturedMail).toEqual([{ to: mail, continueAt: `${origin}${base}` }]);
    expect(await (await call(`${base}?status=check`)).text()).toContain('boîte de capture');
    const beforeVerification = await call(`${base}/login`, { email: mail, password: pwd });
    expect(beforeVerification.status).toBe(401);
    expect(beforeVerification.headers.has('set-cookie')).toBe(false);
    expect(session).toBe(false);
    // Model the verification confirmed by the provider, not a local flag or app write.
    verified = true;
    const login = await call(`${base}/login`, { email: mail, password: pwd });
    expect(login.status).toBe(303);
    expect(login.headers.get('location')).toBe('/accueil');
    expect(login.headers.get('set-cookie')).toContain(`${cookie}; Path=/; HttpOnly; Secure; SameSite=Strict`);
    expect(login.headers.get('set-cookie')).not.toContain('Domain=');
    expect(await (await call(base, undefined, cookie)).text()).toContain('Connecté avec un compte de test vérifié');
    expect(await (await call('/api/users/me', undefined, cookie)).json()).toEqual({ id: 42, email: mail, roles: [] });
    const home = await call('/api/home', undefined, cookie);
    expect(home.status).toBe(200);
    expect(await home.json()).toMatchObject({ tasks: [], events: [], name: null, gathering: null });
    expect((await call('/api/users', undefined, cookie)).status).toBe(403);
    expect(usersList).not.toHaveBeenCalled();
    expect((await call('/api/test-business', undefined, cookie)).status).toBe(403);
    expect(businessLookup).not.toHaveBeenCalled();
    const logout = await call(`${base}/logout`, {}, cookie);
    expect(logout.status).toBe(303);
    expect(logout.headers.get('set-cookie')).toContain('Max-Age=0');
    expect(await (await call(base, undefined, cookie)).text()).not.toContain('Connecté avec un compte');
    expect((await call('/api/users/me', undefined, cookie)).status).toBe(401);
  });

  it('fails closed on wrong address, origin, target, unapproved fields and expiry', async () => {
    expect((await call(`${base}/verify`, { email: mail, otp: '012345' })).status).toBe(404);
    expect((await call(`${base}/signup`, { email: mail, password: pwd }, undefined, 'https://other.invalid')).status).toBe(403);
    expect((await call(`${base}/signup`, { email: 'actual@example.invalid', password: pwd })).status).toBe(401);
    expect((await call(`${base}/signup`, { email: mail, password: pwd, role: 'ADMIN' })).status).toBe(400);
    vi.stubEnv('NEON_AUTH_BASE_URL', issuer.replace(`/${DURABLE_DB}/`, '/neondb/'));
    expect((await call(base)).status).toBe(404);
    vi.stubEnv('NEON_AUTH_BASE_URL', issuer);
    vi.stubEnv('NEON_AUTH_OVH_TEST_SIGNUP_EXPIRES_AT', new Date(Date.now() - 1000).toISOString());
    expect((await call(`${base}/signup`, { email: mail, password: pwd })).status).toBe(404);
    expect(provider).not.toHaveBeenCalled();
  });

  it('closes an already issued application session after expiry', async () => {
    await call(`${base}/signup`, { email: mail, password: pwd });
    verified = true;
    expect((await call(`${base}/login`, { email: mail, password: pwd })).status).toBe(303);
    vi.stubEnv('NEON_AUTH_OVH_TEST_SIGNUP_EXPIRES_AT', new Date(Date.now() - 1000).toISOString());
    expect((await call('/api/users/me', undefined, cookie)).status).toBe(401);
    expect((await call(base, undefined, cookie)).status).toBe(404);
  });

  it('rejects and revokes an automatically issued signup session', async () => {
    autoSignIn = true;
    const result = await call(`${base}/signup`, { email: mail, password: pwd });
    expect(result.status).toBe(503);
    expect(result.headers.has('set-cookie')).toBe(false);
    expect(session).toBe(false);
  });

  it('accepts verified fictional registration alongside the seeded profile, without roles', async () => {
    const canonical = DURABLE_DEMO_ORIGINS[0];
    const mail = `inscription.sans-prefixe+test@${captureDomain}`;
    vi.stubEnv('OVH_AUTH_TARGET_ORIGIN', canonical);
    vi.stubEnv('NEON_AUTH_APP_ORIGIN', canonical);
    vi.stubEnv('NEON_AUTH_OVH_TEST_SIGNUP', 'capture-domain-with-seed-v1');
    vi.stubEnv('NEON_AUTH_OVH_TEST_SIGNUP_EXPIRES_AT', undefined);
    vi.stubEnv('NEON_AUTH_OVH_DEMO_SIGN_IN', 'seeded-preprod-v1');
    // This verifies both independent bindings in one real Nest process.
    const admin = `admin@${captureDomain}`;
    const subject = 'fixture-seeded-admin';
    const adminCookie = '__Secure-neon-auth.session_token=fictional-seeded-admin';
    const adminIdentity = {id:subject,email:admin,emailVerified:true};
    const simulated = provider.getMockImplementation()!;
    provider.mockImplementation(async (input, init) => {
      const headers = new Headers(init?.headers);
      expect(headers.get('origin')).toBe(canonical);
      const action = String(input).slice(issuer.length + 1);
      if (action === 'sign-up/email') {
        signup = true; capturedMail.push({to:mail,continueAt:`${canonical}${base}`});
        return response({ user: {id:'fixture-subject',email:mail,emailVerified:false} });
      }
      if (action === 'email-otp/verify-email') {
        const body = JSON.parse(String(init?.body));
        expect(body.email).toBe(mail);
        if (body.otp !== '082451') return response(null,400);
        verified=true;
        return response({status:true,token:null,user:{id:'fixture-subject',email:mail,emailVerified:true}});
      }
      if (action === 'sign-in/email' && JSON.parse(String(init?.body)).email === admin) {
        return response({user:adminIdentity},200,{'set-cookie':adminCookie});
      }
      if (action === 'get-session?disableCookieCache=true' && headers.get('cookie') === adminCookie) {
        return response({user:adminIdentity,session:{userId:subject}});
      }
      const identity = {id:'fixture-subject',email:mail,emailVerified:verified};
      if (action === 'sign-in/email') return response({user:identity},200,{'set-cookie':cookie});
      if (action === 'get-session?disableCookieCache=true' && headers.get('cookie') === cookie)
        return response({user:identity,session:{userId:identity.id}});
      const forwarded = new Headers(init?.headers);
      forwarded.set('origin', origin);
      return simulated(input,{...init,headers:forwarded});
    });
    rolelessBinding.mockImplementation(async (sql: string, params: string[]) => {
      if (sql.includes('ovh_managed_demo_accounts')) return params[0] === subject && params[1] === admin ? [{id:7}] : [];
      if (sql.startsWith('SELECT public.ovh_create_test_signup')) { expect(verified).toBe(true); linked = true; }
      else { expect(sql).toContain("s.status='complete'"); expect(params.slice(0, 2)).toEqual(['fixture-subject',mail]); }
      return linked ? [{id:42}] : [];
    });
    businessLookup.mockResolvedValue([{role:{code:'ADMIN'}}]);
    const send = (path: string, form?: Record<string,string>) => new Promise<number>((resolve,reject) => {
      const body = form ? new URLSearchParams(form).toString() : undefined;
      void app.getUrl().then(url => {
        const req = request(`${url}${path}`,{method:body?'POST':'GET',headers:{host:new URL(canonical).host,
          ...(body ? {origin:canonical,'content-type':'application/x-www-form-urlencoded','content-length':Buffer.byteLength(body)} : {})}},res=>{
          res.resume(); resolve(res.statusCode!);
        });
        req.on('error',reject); req.end(body);
      },reject);
    });
    expect(await send(`${base}/signup`,{email:'hors-domaine@example.net',password:pwd})).toBe(401);
    expect(await send(`${base}/signup`,{email:mail,password:pwd})).toBe(303);
    expect(capturedMail).toEqual([{to:mail,continueAt:`${canonical}${base}`}]);
    expect(await send(`${base}/login`,{email:mail,password:pwd})).toBe(401);
    expect(await send(`${base}/verify`,{email:mail,otp:'oops'})).toBe(400);
    expect(await send(`${base}/verify`,{email:mail,otp:'082452'})).toBe(401);
    expect(await send(`${base}/verify`,{email:mail,otp:'082451'})).toBe(303);
    expect(await send(`${base}/login`,{email:mail,password:pwd})).toBe(303);
    expect(await (await call('/api/users/me',undefined,cookie)).json()).toEqual({id:42,email:mail,roles:[]});
    expect((await call('/api/test-business',undefined,cookie)).status).toBe(403);
    expect(await (await call('/api/users/me',undefined,adminCookie)).json()).toEqual({id:7,email:admin,roles:['ADMIN']});
    expect((await call('/api/test-business',undefined,adminCookie)).status).toBe(200);
    vi.stubEnv('NEON_AUTH_OVH_TEST_SIGNUP',undefined);
    expect((await call('/api/users/me',undefined,cookie)).status).toBe(401);
    expect((await call('/api/users/me',undefined,adminCookie)).status).toBe(200);
  });

  it('signs in on the real intranet and Jour J host headers, and serves the public programme anonymously', async () => {
    const [intranet, mobile, publicSite] = DURABLE_DEMO_ORIGINS;
    vi.stubEnv('NEON_AUTH_OVH_TEST_SIGNUP', undefined);
    vi.stubEnv('NEON_AUTH_OVH_TEST_SIGNUP_EXPIRES_AT', undefined);
    vi.stubEnv('NEON_AUTH_OVH_DEMO_SIGN_IN', 'seeded-preprod-v1');
    vi.stubEnv('OVH_AUTH_TARGET_ORIGIN', intranet);
    vi.stubEnv('NEON_AUTH_APP_ORIGIN', intranet);
    const account = `admin@${captureDomain}`;
    const id = 'fixture-approved-subject';
    const approvedUser = { id, email: account, emailVerified: true };
    const issued: string[] = [];
    rolelessBinding.mockImplementation(async (sql: string, params: string[]) => {
      expect(sql).toContain('public.ovh_managed_demo_accounts');
      expect(params.slice(0, 4)).toEqual([id, account, issuer, intranet]);
      return [{ id: 42 }];
    });
    businessLookup.mockResolvedValue([{ role: { code: 'ADMIN' } }]);
    accessGrants.mockResolvedValue({ AGENDA: { pairs: [{ level: 'VIEW', scope: 'ALL' }] } });
    provider.mockImplementation(async (input, init) => {
      const headers = new Headers(init?.headers);
      expect(headers.get('origin')).toBe(intranet);
      if (input === `${issuer}/sign-in/email`) {
        const fixtureCookie = `__Secure-neon-auth.session_token=fictional-${issued.length + 1}`;
        issued.push(fixtureCookie);
        return response({ user: approvedUser }, 200, { 'set-cookie': `${fixtureCookie}; Domain=.alegria2027.fr; Secure; HttpOnly; Path=/` });
      }
      if (input === `${issuer}/get-session?disableCookieCache=true` && issued.includes(headers.get('cookie') ?? '')) {
        return response({ user: approvedUser, session: { userId: id } });
      }
      throw new Error('Unexpected outbound request in seeded profile');
    });
    const jar = new Map<string, string>();
    const server = await app.getUrl();
    const http = (path: string, site: string, post = false, host = new URL(site).host) =>
      new Promise<{ status: number; cookies: string[]; body: unknown }>((done, fail) => {
        const body = post ? JSON.stringify({ email: account, password: pwd }) : undefined;
        const req = request(`${server}${path}`, { method: post ? 'POST' : 'GET',
          headers: { host, ...(body ? { origin: site, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } : {}),
            ...(jar.has(host) ? { cookie: jar.get(host) } : {}) } }, (res) => {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => { text += chunk; });
          res.on('end', () => {
            try { done({ status: res.statusCode!, cookies: res.headers['set-cookie'] ?? [], body: text ? JSON.parse(text) : null }); }
            catch (error) { fail(error); }
          });
          res.on('error', fail);
        });
        req.on('error', fail);
        req.end(body);
      });
    expect((await http('/api/auth/login', mobile, true, new URL(intranet).host)).status).toBe(403);
    expect(issued).toEqual([]);
    for (const site of [intranet, mobile]) {
      expect((await http('/api/users/me', site)).status).toBe(401);
      const login = await http('/api/auth/login', site, true);
      expect(login.status).toBe(200);
      expect(login.cookies).toEqual([`${issued[issued.length - 1]}; Path=/; HttpOnly; Secure; SameSite=Strict`]);
      jar.set(new URL(site).host, login.cookies[0].split(';')[0]);
      expect((await http('/api/users/me', site)).body).toEqual({ id: 42, email: account, roles: ['ADMIN'] });
      expect((await http('/api/program/days/2027-10-31', site)).body).toEqual({ date: '2027-10-31', sequences: [{ id: 1 }] });
      expect((await http('/api/auth/test-account', site)).status).toBe(404);
    }
    expect(issued).toHaveLength(2);
    expect((await http('/api/users/me', publicSite)).status).toBe(401);
    expect(await http('/api/public/program/2027-10-31', publicSite)).toEqual({ status: 200, cookies: [], body: { date: '2027-10-31', updatedAt: null, sequences: [] } });
  });

});
