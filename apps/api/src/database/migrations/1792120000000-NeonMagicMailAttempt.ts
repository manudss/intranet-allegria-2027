import { MigrationInterface, QueryRunner } from 'typeorm';

export class NeonMagicMailAttempt1792120000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE neon_magic_mail_attempt (
      id_hash text PRIMARY KEY, browser_hash text NOT NULL, subject varchar(128) NOT NULL,
      surface varchar(6) NOT NULL CHECK (surface IN ('web','mobile')),
      expires_at timestamptz NOT NULL DEFAULT (CURRENT_TIMESTAMP + interval '5 minutes')
    )`);
    await q.query('CREATE INDEX neon_magic_mail_attempt_expires ON neon_magic_mail_attempt (expires_at)');
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE neon_magic_mail_attempt');
  }
}
