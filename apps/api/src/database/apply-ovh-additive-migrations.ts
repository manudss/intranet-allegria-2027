import { DataSource, MigrationExecutor, QueryRunner } from 'typeorm';
import { ledgerDigest, MigrationRow, OVH_TEST_CONTENTS_MARKER, OvhSeedTarget, readMigrationLedger, takeLifecycleLock } from './seeds/ovh-initial-test-contents';

export interface ReviewedAdditivePlan {
  source: string;
  ledgerBefore: string;
  ledgerAfter: string;
  migrations: MigrationRow[];
}

export function validateAdditivePlan(plan: ReviewedAdditivePlan, source: string, ledger: MigrationRow[], pending: MigrationRow[]) {
  const same = (a: MigrationRow[], b: MigrationRow[]) => a.length === b.length &&
    a.every((row, i) => row.name === b[i]?.name && row.timestamp === b[i]?.timestamp);
  if (!plan || typeof plan !== 'object' || Object.keys(plan).sort().join(',') !== 'ledgerAfter,ledgerBefore,migrations,source' ||
      !/^[0-9a-f]{40}$/.test(source) || plan.source !== source || !ledger.length || !Array.isArray(plan.migrations) ||
      ledgerDigest(ledger) !== plan.ledgerBefore || pending.length > 50 || !same(pending, plan.migrations)) {
    throw new Error('Additive migration source or explicit review does not match the installed ledger.');
  }
  const names = new Set(ledger.map((row) => row.name));
  let lastTs = Number(ledger.at(-1)?.timestamp);
  for (const row of pending) {
    if (!/^[A-Za-z][A-Za-z0-9]*[0-9]{13}$/.test(row.name) || !/^[1-9][0-9]{12}$/.test(row.timestamp) ||
        !row.name.endsWith(row.timestamp) || names.has(row.name) || Number(row.timestamp) <= lastTs ||
        row.name === 'NeonManagedIdentity1792100000000') throw new Error('Pending migration is not a new reviewed ledger entry.');
    names.add(row.name);
    lastTs = Number(row.timestamp);
  }
  if (ledgerDigest([...ledger, ...pending]) !== plan.ledgerAfter) throw new Error('Reviewed final ledger differs.');
}

export async function applyOvhAdditiveMigrations(dataSource: DataSource, q: QueryRunner, target: OvhSeedTarget,
  source: string, plan: ReviewedAdditivePlan) {
  await takeLifecycleLock(q, target);
  const [seedModes] = await q.query(`SELECT to_regclass('public.ovh_managed_demo_seed') IS NOT NULL AS managed,
    to_regclass('public.${OVH_TEST_CONTENTS_MARKER}') IS NOT NULL AS catalog`);
  if (seedModes.managed === seedModes.catalog) throw new Error('Expected exactly one durable first seed.');
  const marker = seedModes.managed
    ? await q.query(`SELECT source,ledger_sha256,'sha256:' || plan AS plan_digest FROM public.ovh_managed_demo_seed
        WHERE singleton AND status='complete' AND issuer=$1 AND origin=$2 AND capture_domain=$3`,
        [target.issuer,target.origin,target.captureDomain])
    : await q.query(`SELECT source,ledger_sha256,plan_digest FROM public.${OVH_TEST_CONTENTS_MARKER} WHERE singleton`);
  if (marker.length !== 1 || !/^[0-9a-f]{40}$/.test(marker[0].source) || !/^[0-9a-f]{64}$/.test(marker[0].ledger_sha256) ||
      !/^sha256:[0-9a-f]{64}$/.test(marker[0].plan_digest)) throw new Error('The durable initial contents marker is missing.');
  const originalLedger = await readMigrationLedger(q);
  // The appended history must continue the original bootstrap, not an unrelated database plus copied
  // marker. The marker records the ledger as it stood when the seed ran: a migration added afterwards
  // moves the whole-ledger digest away from the bootstrap prefix without changing the history, so both
  // exact digests are accepted. Neither is a snapshot of a count, and any other ledger is still refused.
  const seedBootstrapLast = originalLedger.findIndex((r) => r.name === 'NeonMagicMailAttempt1792120000000');
  const continuesBootstrap = seedBootstrapLast >= 0 &&
    (ledgerDigest(originalLedger.slice(0, seedBootstrapLast + 1)) === marker[0].ledger_sha256 ||
      ledgerDigest(originalLedger) === marker[0].ledger_sha256);
  if (!continuesBootstrap) {
    throw new Error('Installed history does not continue the first preproduction release.');
  }
  const executor = new MigrationExecutor(dataSource, q);
  executor.transaction = 'all';
  executor.fake = false;
  const normalize = (rows: { name: string; timestamp: number }[]) => rows.map((r) => ({ name: r.name, timestamp: String(r.timestamp) }));
  const pending = normalize(await executor.getPendingMigrations());
  validateAdditivePlan(plan, source, originalLedger, pending);
  if (pending.length > 0 && ledgerDigest(normalize(await executor.executePendingMigrations())) !== ledgerDigest(pending)) {
    throw new Error('Executor result differs from approved additive plan.');
  }
  const actual = await readMigrationLedger(q);
  if (ledgerDigest(actual) !== plan.ledgerAfter) throw new Error('Post-migration ledger mismatches reviewed plan.');
  return {source, ledgerBefore: plan.ledgerBefore, ledgerAfter: plan.ledgerAfter, migrationsApplied: pending.length, seedRun: false};
}
