import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { NeonMagicMailAttempt1792120000000 } from '../../../database/migrations/1792120000000-NeonMagicMailAttempt';
import { MagicMailAttempt, newMagicAttempt } from './magic-mail-attempt';

const from = (cookie: string) => cookie.split(';', 1)[0];

describe('preuve de navigateur pour un lien magique Neon', () => {
  it('réserve la preuve au navigateur, à la destination et au sujet, la consomme une seule fois puis expire le reste', async () => {
    const pg = new PGlite();
    try {
      const q = { query: async (sql: string, args?: string[]) => (await pg.query(sql, args)).rows } as never;
      const migration = new NeonMagicMailAttempt1792120000000();
      await migration.up(q);
      const attempts = new MagicMailAttempt(q);
      const first = newMagicAttempt();
      const other = newMagicAttempt();
      expect(first.secret).not.toBe(first.id);
      await attempts.remember(first, 'neon-fixture-subject', 'mobile');
      const stored = JSON.stringify((await pg.query('SELECT * FROM neon_magic_mail_attempt')).rows);
      expect(stored).not.toContain(first.secret);
      expect(stored).not.toContain(first.id);
      expect(await attempts.take(first.id, from(other.cookie), 'mobile')).toBeNull();
      expect(await attempts.take(first.id, from(first.cookie), 'web')).toBeNull();
      expect(await attempts.take(first.id, `${from(first.cookie)}; ${from(first.cookie)}`, 'mobile')).toBeNull();
      expect(await attempts.take(first.id, from(first.cookie), 'mobile')).toBe('neon-fixture-subject');
      expect(await attempts.take(first.id, from(first.cookie), 'mobile')).toBeNull();
      await attempts.remember(other, 'neon-fixture-subject', 'web');
      await pg.exec("UPDATE neon_magic_mail_attempt SET expires_at = CURRENT_TIMESTAMP - interval '1 minute'");
      expect(await attempts.take(other.id, from(other.cookie), 'web')).toBeNull();
      await attempts.remember(newMagicAttempt(), 'another-fixture-subject', 'mobile');
      expect((await pg.query('SELECT subject FROM neon_magic_mail_attempt')).rows).toEqual([{ subject: 'another-fixture-subject' }]);
      await migration.down(q);
    } finally { await pg.close(); }
  });
});
