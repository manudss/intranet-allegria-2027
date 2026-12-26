import { PGlite } from '@electric-sql/pglite';
import type { QueryRunner } from 'typeorm';
import { expect, it } from 'vitest';
import { TeamToolAccess1792210000000 } from '../../../database/migrations/1792210000000-TeamToolAccess';
import { ToolSsoService } from './tool-sso.service';

it('migrates the disposable database with no default grants and keeps identity, account and tool separate', async () => {
  const pg = new PGlite();
  const q = { query: async (sql: string, parameters?: unknown[]) => (await pg.query(sql, parameters)).rows };
  const migration = new TeamToolAccess1792210000000();
  try {
    await pg.exec(`CREATE TABLE public.users (id integer PRIMARY KEY, neon_auth_id varchar(128) NOT NULL, neon_auth_issuer text NOT NULL, "isActive" boolean NOT NULL, UNIQUE(neon_auth_issuer, neon_auth_id));
      INSERT INTO public.users VALUES (1, 'staff-ok', 'fixture', true), (2, 'staff-other', 'fixture', true),
        (3, 'staff-inactive', 'fixture', false), (4, 'staff-ok', 'other-fixture', true);`);
    await migration.up(q as QueryRunner);
    const sso = new ToolSsoService(q as never, { attestToolAccess: async () => undefined } as never, {} as never);
    expect(await sso.allowed('jitsi', 'fixture', 'staff-ok')).toBe(false);
    await pg.exec("INSERT INTO public.team_tool_access VALUES (1, 'jitsi'), (2, 'nextcloud'), (3, 'jitsi')");
    expect(await sso.allowed('jitsi', 'fixture', 'staff-ok')).toBe(true);
    expect(await sso.allowed('jitsi', 'other-fixture', 'staff-ok')).toBe(false);
    expect(await sso.allowed('nextcloud', 'fixture', 'staff-ok')).toBe(false);
    expect(await sso.allowed('nextcloud', 'fixture', 'staff-other')).toBe(true);
    expect(await sso.allowed('jitsi', 'fixture', 'staff-inactive')).toBe(false);
    expect(await sso.allowed('jitsi', 'fixture', 'unlinked-signup')).toBe(false);
    await pg.exec("DELETE FROM public.team_tool_access WHERE user_id=1 AND tool='jitsi'");
    expect(await sso.allowed('jitsi', 'fixture', 'staff-ok')).toBe(false);
    await pg.exec('DELETE FROM public.users WHERE id=2');
    expect(await q.query('SELECT 1 FROM public.team_tool_access WHERE user_id=2')).toEqual([]);
    await migration.down(q as QueryRunner);
    expect(await q.query("SELECT to_regclass('public.team_tool_access') AS name")).toEqual([{ name: null }]);
    expect(await q.query('SELECT id FROM public.users ORDER BY id')).toEqual([{ id: 1 }, { id: 3 }, { id: 4 }]);
  } finally { await pg.close(); }
});
