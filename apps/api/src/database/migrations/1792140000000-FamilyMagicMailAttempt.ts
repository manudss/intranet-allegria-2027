import { MigrationInterface, QueryRunner } from 'typeorm';

export class FamilyMagicMailAttempt1792140000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE family_magic_mail_attempt (
      id_hash text PRIMARY KEY, browser_hash text NOT NULL, issuer text NOT NULL, email varchar(128) NOT NULL,
      expires_at timestamptz NOT NULL DEFAULT (CURRENT_TIMESTAMP + interval '5 minutes')
    )`);
    await q.query('CREATE INDEX family_magic_mail_attempt_expires ON family_magic_mail_attempt (expires_at)');
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE family_magic_mail_attempt');
  }
}
