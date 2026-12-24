import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertDisposableSeed, toolsSeedTarget } from '../seeds/neon-demo-identities';

export class NeonManagedIdentity1792100000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    // This first migration is preview-only. An accidental main deployment must stop
    // here before removing the previous credentials from an unapproved database.
    assertDisposableSeed();
    if (process.env.NEON_AUTH_SEED_TARGET !== 'ci-fixture') {
      const [check] = await q.query('SELECT current_database() AS db, purpose FROM preview_neon_seed_safety');
      const tools = process.env.NEON_AUTH_SEED_TARGET === toolsSeedTarget;
      if (check?.db !== (tools ? 'allegria_tools_auth_preview' : 'allegria_auth_preview') ||
          check.purpose !== (tools ? 'fictional-tools-preview' : 'fictional-auth-preview')) {
        throw new Error('Neon Auth cutover refused outside the attested disposable preview database.');
      }
    }
    // Keep stable application IDs and role/foreign-key rows; never match an identity by email.
    await q.query('ALTER TABLE users ADD COLUMN neon_auth_id varchar(128) UNIQUE');
    await q.query('ALTER TABLE users DROP COLUMN "passwordHash"');
    await q.query('CREATE TABLE preview_neon_seed_identities (email varchar(255) PRIMARY KEY, neon_auth_id varchar(128) NOT NULL UNIQUE)');
  }

  async down(): Promise<void> {
    throw new Error('The obsolete password hashes cannot be reconstructed. Restore a pre-migration backup instead.');
  }
}
