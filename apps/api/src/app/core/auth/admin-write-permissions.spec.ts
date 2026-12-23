import { fixtureSession } from './fixture-session.spec-util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import { APP_GUARD } from '@nestjs/core';
import { AuthService } from './auth.service';
import { GlobalAuthGuard } from './global-auth.guard';
import { AuthTokenGuard } from './auth-token.guard';
import { defaultEffectiveForRoles } from '../access-rights/access-defaults';
import { AccessRightsService } from '../access-rights/access-rights.service';
import { RoleGuard } from './role.guard';
import { RolesController } from './roles.controller';
import { UsersController } from './users.controller';
import { RolesService } from './roles.service';
import { UsersService } from './users.service';
beforeEach(() => {
  vi.stubEnv('NEON_AUTH_APP_ORIGIN', 'https://fixture.example.test');
  vi.stubEnv('NEON_AUTH_BASE_URL', 'https://ep-fixture.neonauth.us-east-1.aws.neon.tech/fixture/auth');
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('Administrative mutations require ADMIN through the real HTTP guards', () => {
  it('rejects anonymous and ordinary users, allows ADMIN, preserves ordinary reads and self lookup', async () => {
    let writes = 0;
    const write = () => {
      writes++;
      return { id: 1, neonAuthId: 'never-return-this' };
    };
    const module = await Test.createTestingModule({
      controllers: [RolesController, UsersController],
      providers: [
        RoleGuard,
        {
          provide: AccessRightsService,
          useValue: {
            effective: async (_id: number, roles: string[]) => defaultEffectiveForRoles(roles),
          },
        },
        AuthTokenGuard,
        { provide: APP_GUARD, useClass: GlobalAuthGuard },
        {
          provide: AuthService,
          useValue: {
            resolveSession: async (cookie: string) => {
              const token = cookie.split('=')[1];
              return ['ADMIN', 'VIEWER'].includes(token)
                ? { id: 1, email: 'fiction@example.test', roles: [token] }
                : null;
            },
          },
        },
        {
          provide: RolesService,
          useValue: { create: write, assignRole: write, unassignRole: write, findAll: () => [] },
        },
        {
          provide: UsersService,
          useValue: {
            create: write,
            update: write,
            findAll: () => [],
            findOne: () => ({ id: 1, neonAuthId: 'hidden' }),
          },
        },
      ],
    }).compile();
    const app = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
    const url = await app.getUrl();
    try {
      for (const [route, method] of [
        ['/roles', 'POST'],
        ['/roles/users/1/1', 'POST'],
        ['/roles/users/1/1', 'DELETE'],
        ['/users', 'POST'],
        ['/users/1', 'PATCH'],
      ]) {
        const before = writes;
        expect((await fetch(url + route, { method })).status).toBe(401);
        expect(
          (await fetch(url + route, { method, headers: { ...fixtureSession('VIEWER') } }))
            .status,
        ).toBe(403);
        expect(writes).toBe(before);
        const allowed = await fetch(url + route, {
          method,
          headers: { ...fixtureSession('ADMIN'), 'content-type': 'application/json' },
          ...(route === '/users' ? { body: JSON.stringify({ email: 'demo@allegria.local', password: 'fixture-only' }) } : route === '/users/1' ? { body: '{}' } : {}),
        });
        expect(allowed.status).toBe(method === 'POST' ? 201 : 200);
        if (route.startsWith('/users')) expect(await allowed.text()).not.toContain('neonAuthId');
        expect(writes).toBe(before + 1);
      }
      for (const route of ['/roles', '/users', '/users/1', '/users/me']) {
        const res = await fetch(url + route, { headers: { ...fixtureSession('VIEWER') } });
        expect(res.status).toBe(200);
        expect(await res.text()).not.toContain('neonAuthId');
      }
    } finally {
      await app.close();
    }
  });
});
