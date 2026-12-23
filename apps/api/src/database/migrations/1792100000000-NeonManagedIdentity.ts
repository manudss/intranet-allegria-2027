import { MigrationInterface, QueryRunner } from 'typeorm';

export class NeonManagedIdentity1792100000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    // Keep stable application IDs and role/foreign-key rows; never match an identity by email.
    await q.query('ALTER TABLE users ADD COLUMN neon_auth_id varchar(128) UNIQUE');
    await q.query('ALTER TABLE users DROP COLUMN "passwordHash"');
    await q.query('CREATE TABLE preview_neon_seed_identities (email varchar(255) PRIMARY KEY, neon_auth_id varchar(128) NOT NULL UNIQUE)');
  }

  async down(): Promise<void> {
    throw new Error('The obsolete password hashes cannot be reconstructed. Restore a pre-migration backup instead.');
  }
}
