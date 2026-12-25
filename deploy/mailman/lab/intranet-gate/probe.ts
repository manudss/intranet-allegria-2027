import 'reflect-metadata';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { AuthTokenGuard } from '../../../../apps/api/src/app/core/auth/auth-token.guard';
import { RoleGuard } from '../../../../apps/api/src/app/core/auth/role.guard';
import { AuthService } from '../../../../apps/api/src/app/core/auth/auth.service';
import { AccessRightsService } from '../../../../apps/api/src/app/core/access-rights/access-rights.service';
import {
  MAILMAN_FIXTURE_SOCKET, MailmanFixtureController,
} from '../../../../apps/api/src/app/core/mailing-lists/mailman-fixture.controller';

const domain = 'mailman-recette.alegria.example';
const origin = `https://${domain}`;
const accounts = {
  operator: { id: 71, roles: ['ADMIN'] }, otherAdmin: { id: 72, roles: ['ADMIN'] },
  reader: { id: 71, roles: ['VIEWER'] },
} as const;
async function main() {
  assert(process.argv[2]);
  Object.assign(process.env, {
    NODE_ENV: 'test', ALEGRIA_OVH_MAILMAN_FIXTURE: 'true',
    ALEGRIA_OVH_MAILMAN_FIXTURE_ORIGIN: origin, ALEGRIA_OVH_MAILMAN_FIXTURE_OPERATOR: '71',
    ALEGRIA_OVH_MAILMAN_FIXTURE_EXPIRES: new Date(Date.now() + 600_000).toISOString(),
    NEON_AUTH_APP_ORIGIN: origin, NEON_AUTH_BASE_URL: 'http://127.0.0.1:18729/fixture/auth',
    FAMILY_MAIL_PROVIDER: 'disabled',
  });
  const fixtureAuth = { async resolveSession(header: string) {
    const token = header.split('=')[1] as keyof typeof accounts;
    const account = accounts[token];
    return account && { ...account, email: 'operator@fixture.example' };
  }};
  const mod = await Test.createTestingModule({
    controllers: [MailmanFixtureController],
    providers: [{ provide: MAILMAN_FIXTURE_SOCKET, useValue: process.argv[2] }],
  })
    .overrideGuard(AuthTokenGuard).useValue(new AuthTokenGuard(fixtureAuth as unknown as AuthService))
    .overrideGuard(RoleGuard).useValue(new RoleGuard(new Reflector(), {} as AccessRightsService))
    .compile();
  const app = mod.createNestApplication({ logger: false });
  app.setGlobalPrefix('api');
  await app.listen(0, '127.0.0.1');
  try {
    const { port } = app.getHttpServer().address();
    const path = '/api/mailman-recette';
    const call = (method: string, actor?: keyof typeof accounts, options: {
      host?: string; origin?: string; body?: string; route?: string;
    } = {}) => new Promise<{status: number; data: unknown}>((resolve, reject) => {
      const headers: Record<string, string> = { host: options.host ?? domain };
      if (actor) headers.cookie = `__Secure-neon-auth.session_token=${actor}`;
      if (method === 'POST') headers.origin = options.origin ?? origin;
      if (options.body) {
        headers['content-type'] = 'application/json';
        headers['content-length'] = String(Buffer.byteLength(options.body));
      }
      const req = request({ host: '127.0.0.1', port, path: options.route ?? path, method, headers }, res => {
        let body = '';
        res.on('data', chunk => body += chunk);
        res.on('end', () => resolve({ status: res.statusCode ?? 0, data: JSON.parse(body) }));
      });
      req.setTimeout(3000, () => req.destroy(new Error('fixture route timeout')));
      req.on('error', reject);
      req.end(options.body);
    });
    assert.equal((await call('GET')).status, 401);
    assert.equal((await call('GET', 'reader')).status, 403);
    assert.equal((await call('GET', 'otherAdmin')).status, 403);
    assert.equal((await call('GET', 'operator', {host:'wrong.alegria.example'})).status, 404);
    assert.equal((await call('GET', 'operator', {route:'/api/3.1/system/versions'})).status, 404);
    assert.equal((await call('POST', 'operator', {origin:'https://other.alegria.example'})).status, 403);
    assert.equal((await call('POST', 'operator', {body:'{"arbitrary":"unapproved@fixture.example"}'})).status, 403);
    delete process.env.ALEGRIA_OVH_MAILMAN_FIXTURE;
    assert.equal((await call('GET', 'operator')).status, 404);
    process.env.ALEGRIA_OVH_MAILMAN_FIXTURE = 'true';
    process.env.NEON_AUTH_DURABLE_CANARY = 'true';
    assert.equal((await call('GET', 'operator')).status, 404);
    delete process.env.NEON_AUTH_DURABLE_CANARY;
    const expires = process.env.ALEGRIA_OVH_MAILMAN_FIXTURE_EXPIRES;
    process.env.ALEGRIA_OVH_MAILMAN_FIXTURE_EXPIRES = new Date(0).toISOString();
    assert.equal((await call('GET', 'operator')).status, 404);
    process.env.ALEGRIA_OVH_MAILMAN_FIXTURE_EXPIRES = expires;
    assert.deepEqual(await call('GET', 'operator'), { status: 200, data: { state:'ready' } });
    assert.deepEqual(await call('POST', 'operator'), { status: 202, data: { state:'running' } });
    assert.deepEqual(await call('POST', 'operator'), { status: 202, data: { state:'running' } });
    const deadline = Date.now() + 145_000;
    while (Date.now() < deadline) {
      const outcome = await call('GET', 'operator');
      assert.equal(outcome.status, 200);
      const state = (outcome.data as {state:string}).state;
      if (state === 'passed') {
        assert.deepEqual(await call('POST', 'operator'), { status: 202, data: { state:'passed' } });
        console.log('PASS: actual guarded Intranet HTTP controller -> Unix socket -> real lists, local capture, remove and rebuild.');
        return;
      }
      assert.equal(state, 'running');
      await new Promise(resolve => setTimeout(resolve, 750));
    }
    assert.fail('Timed out awaiting real fixture result');
  } finally {
    await app.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
