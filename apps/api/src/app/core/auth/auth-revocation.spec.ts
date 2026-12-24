import { it, expect, vi } from 'vitest';
import { AuthService } from './auth.service';
import { browserCookies, neonCookie } from './neon-auth';

it('checks the authenticated Neon subject and fresh Alegria roles for each protected request', async () => {
  let active = true;
  let roles = ['HEALTH'];
  let id = 'branch-user';
  const subject = () => ({ id, email: 'same-address@allegria.local' });
  const getSession = vi.fn(async (cookie: string) => cookie ? subject() : null);
  const user = { id: 1, email: subject().email };
  const service = new AuthService(
    { findOneBy: async (where: { neonAuthId: string; isActive: boolean }) =>
      where.neonAuthId === 'branch-user' && active === where.isActive ? user : null } as never,
    { find: async () => roles.map((code) => ({ role: { code } })) } as never,
    { getSession } as never,
    {} as never,
  );
  const cookie = '__Secure-neon-auth.session_token=fixture';
  expect((await service.resolveSession(cookie))?.roles).toEqual(['HEALTH']);
  roles = [];
  expect((await service.resolveSession(cookie))?.roles).toEqual([]);
  active = false;
  expect(await service.resolveSession(cookie)).toBeNull();
  active = true;
  id = 'different-neon-user';
  expect(await service.resolveSession(cookie)).toBeNull();
  expect(getSession).toHaveBeenCalledTimes(4);
});

it('uses only the managed session token and sends a host-only, HttpOnly, same-origin cookie', () => {
  const headers = new Headers();
  headers.append('set-cookie', '__Secure-neon-auth.session_token=fixture; Domain=.neon.tech; Path=/wrong; SameSite=None; Partitioned; Max-Age=60');
  headers.append('set-cookie', '__Secure-neon-auth.session_data=stale; Secure');
  expect(browserCookies(headers)).toEqual(['__Secure-neon-auth.session_token=fixture; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=60']);
  expect(neonCookie('other=cookie; __Secure-neon-auth.session_token=fixture; __Secure-neon-auth.session_data=stale'))
    .toBe('__Secure-neon-auth.session_token=fixture');
  expect(neonCookie('__Secure-neon-auth.session_token=one; __Secure-neon-auth.session_token=two')).toBe('');
});
