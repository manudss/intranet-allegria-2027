import { MigrationInterface, QueryRunner } from 'typeorm';
import { isDurableAuthCanary } from '../../app/core/auth/ovh-durable-auth';
import { assertOvhDurableMarker, DURABLE_MARKER_SQL, ovhDurableTarget } from '../seeds/ovh-auth-durable-target';
import { assertDisposableSeed } from '../seeds/neon-demo-identities';

export class NeonManagedIdentity1792100000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    if (isDurableAuthCanary()) {
      assertOvhDurableMarker(await q.query(DURABLE_MARKER_SQL), ovhDurableTarget());
      await q.query('LOCK TABLE public.users IN ACCESS EXCLUSIVE MODE');
      if ((await q.query('SELECT 1 FROM public.users LIMIT 1')).length) {
        throw new Error('OVH durable Auth: preexisting app accounts.');
      }
      // Keep the old field and all IDs. An account must have a legacy or provider identity.
      await q.query('ALTER TABLE public.users ADD COLUMN neon_auth_id varchar(128) UNIQUE');
      await q.query('ALTER TABLE public.users ALTER COLUMN "passwordHash" DROP NOT NULL');
      await q.query(`ALTER TABLE public.users ADD CONSTRAINT users_auth_identity_present
        CHECK ("passwordHash" IS NOT NULL OR (neon_auth_id IS NOT NULL AND length(neon_auth_id) > 0))`);
      return;
    }
    // This first migration is preview-only. An accidental main deployment must stop
    // here before removing the previous credentials from an unapproved database.
    assertDisposableSeed();
    if (process.env.NEON_AUTH_SEED_TARGET !== 'ci-fixture') {
      const [check] = await q.query('SELECT current_database() AS db, purpose FROM preview_neon_seed_safety');
      if (check?.db !== 'allegria_auth_preview' || check.purpose !== 'fictional-auth-preview') {
        throw new Error('Neon Auth cutover refused outside the attested disposable preview database.');
      }
    }
    // Keep stable application IDs and role/foreign-key rows; never match an identity by email.
    await q.query('ALTER TABLE users ADD COLUMN neon_auth_id varchar(128) UNIQUE');
    await q.query('ALTER TABLE users DROP COLUMN "passwordHash"');
    await q.query('CREATE TABLE preview_neon_seed_identities (email varchar(255) PRIMARY KEY, neon_auth_id varchar(128) NOT NULL UNIQUE)');
  }

  async down(): Promise<void> {
    if (isDurableAuthCanary()) throw new Error('OVH durable rollback restores the former image/database pair; no SQL down.');
    throw new Error('The obsolete password hashes cannot be reconstructed. Restore a pre-migration backup instead.');
  }
}
