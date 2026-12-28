import { applyOvhSignupAcl } from './apply-ovh-signup-acl';
import { createHash } from 'node:crypto';
import { DataSource, MigrationExecutor, QueryRunner } from 'typeorm';
import { assertOvhDurableMarker, DURABLE_MARKER_SQL, DURABLE_MARKER_TABLE, ovhDurableTarget } from './seeds/ovh-auth-durable-target';

export async function applyOvhDurableSql(dataSource: DataSource, q: QueryRunner, target: ReturnType<typeof ovhDurableTarget>) {
  if (!q.isTransactionActive) throw new Error('Dedicated candidate transaction required.');
  const [lock] = await q.query('SELECT pg_try_advisory_xact_lock(17821,32) AS available, current_schema() AS schema');
  if (lock?.available !== true || lock.schema !== 'public') throw new Error('Cannot lock the dedicated test target.');
  // Same direct backend for independent attestation, all DDL, history and commit.
  assertOvhDurableMarker(await q.query(DURABLE_MARKER_SQL), target);
  const otherObjects = await q.query(`SELECT 1 FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','f','S') AND c.relname <> $1 LIMIT 1`, [DURABLE_MARKER_TABLE]);
  if (otherObjects.length) throw new Error('Dedicated logical database is not an empty migration target.');
  const executor = new MigrationExecutor(dataSource, q);
  executor.transaction = 'all';
  executor.fake = false;
  const applied = await executor.executePendingMigrations();
  const ledger = (await q.query('SELECT name,"timestamp"::text AS timestamp FROM public.migrations ORDER BY id')) as {name: string; timestamp: string}[];
  if (!ledger.length || applied.length !== dataSource.migrations.length || ledger.length !== applied.length ||
      applied.some((m, i) => m.name !== ledger[i].name || String(m.timestamp) !== ledger[i].timestamp) ||
      ledger.filter(m => m.name === 'NeonManagedIdentity1792100000000').length !== 1 ||
      ledger.filter(m => m.name === 'NeonMagicMailAttempt1792120000000').length !== 1) throw new Error('Unexpected migration ledger.');
  const columns = await q.query(`SELECT column_name, is_nullable FROM information_schema.columns
    WHERE table_schema='public' AND table_name='users' AND column_name IN ('passwordHash','neon_auth_id')`);
  const [facts] = await q.query(`SELECT EXISTS (SELECT 1 FROM public.users) AS users,
    EXISTS (SELECT 1 FROM public.user_roles) AS links,
    EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.users'::regclass
      AND conname='users_auth_identity_present' AND convalidated) AS identity_guard,
    EXISTS (SELECT 1 FROM pg_constraint p JOIN pg_attribute a ON a.attrelid=p.conrelid
      AND a.attname='neon_auth_id' WHERE p.conrelid='public.users'::regclass AND p.contype='u'
      AND p.convalidated AND p.conkey=ARRAY[a.attnum]) AS subject_unique`);
  if (columns.length !== 2 || columns.some((c: {is_nullable: string}) => c.is_nullable !== 'YES') ||
      facts?.users !== false || facts?.links !== false || facts?.identity_guard !== true || facts?.subject_unique !== true) throw new Error('Unexpected Auth schema.');
  await applyOvhSignupAcl(q, target);
  return {count: ledger.length, first: ledger[0].name, last: ledger[ledger.length - 1].name,
    ledgerSha256: createHash('sha256').update(JSON.stringify(ledger)).digest('hex')};
}
