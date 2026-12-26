import { DataSource, MigrationExecutor, QueryRunner } from 'typeorm';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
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

const normalize = (rows: { name: string; timestamp: number }[]) => rows.map((r) => ({ name: r.name, timestamp: String(r.timestamp) }));

async function inspectOvhAdditiveMigrations(dataSource: DataSource, q: QueryRunner, target: OvhSeedTarget, managedOnly: boolean) {
  await takeLifecycleLock(q, target);
  const [seedModes] = await q.query(`SELECT to_regclass('public.ovh_managed_demo_seed') IS NOT NULL AS managed,
    to_regclass('public.${OVH_TEST_CONTENTS_MARKER}') IS NOT NULL AS catalog`);
  if (seedModes.managed === seedModes.catalog || (managedOnly && seedModes.managed !== true)) throw new Error('Expected exactly one durable first seed.');
  const marker = seedModes.managed
    ? await q.query(`SELECT source,ledger_sha256,'sha256:' || plan AS plan_digest FROM public.ovh_managed_demo_seed
        WHERE singleton AND status='complete' AND issuer=$1 AND origin=$2 AND capture_domain=$3`,
        [target.issuer,target.origin,target.captureDomain])
    : await q.query(`SELECT source,ledger_sha256,plan_digest FROM public.${OVH_TEST_CONTENTS_MARKER} WHERE singleton`);
  if (marker.length !== 1 || !/^[0-9a-f]{40}$/.test(marker[0].source) || !/^[0-9a-f]{64}$/.test(marker[0].ledger_sha256) ||
      !/^sha256:[0-9a-f]{64}$/.test(marker[0].plan_digest)) throw new Error('The durable initial contents marker is missing.');
  const originalLedger = await readMigrationLedger(q);
  // The appended history must continue the original bootstrap, not an unrelated database plus copied marker.
  const seedBootstrapLast = originalLedger.findIndex((r) => r.name === 'NeonMagicMailAttempt1792120000000');
  if (seedBootstrapLast < 0 || ledgerDigest(originalLedger.slice(0, seedBootstrapLast + 1)) !== marker[0].ledger_sha256) {
    throw new Error('Installed history does not continue the first preproduction release.');
  }
  const executor = new MigrationExecutor(dataSource, q);
  executor.transaction = 'all';
  executor.fake = false;
  const pending = normalize(await executor.getPendingMigrations());
  return {originalLedger,pending,executor};
}

export async function describeManagedAdditiveMigrations(dataSource: DataSource, q: QueryRunner, target: OvhSeedTarget,
  source: string): Promise<ReviewedAdditivePlan> {
  const {originalLedger,pending}=await inspectOvhAdditiveMigrations(dataSource,q,target,true);
  const approved=JSON.parse(readFileSync('deploy/ovh/managed-auth/approved-additive-migrations.json','utf8')) as unknown;
  verifyManagedMigrationSources(pending,approved);
  const plan={source,ledgerBefore:ledgerDigest(originalLedger),ledgerAfter:ledgerDigest([...originalLedger,...pending]),migrations:pending};
  validateAdditivePlan(plan,source,originalLedger,pending);
  return plan;
}

export function verifyManagedMigrationSources(pending: MigrationRow[], approved: unknown,
  read: (file:string)=>Buffer = (file)=>readFileSync(file)) {
  if (!approved || typeof approved!=='object' || Array.isArray(approved)) throw new Error('Missing reviewed migration manifest.');
  const rules=approved as Record<string,unknown>;
  for (const row of pending) {
    const reviewed=Object.prototype.hasOwnProperty.call(rules,row.name)?rules[row.name]:null;
    if (!reviewed || typeof reviewed!=='object' || Object.keys(reviewed).sort().join()!=='file,sha256')
      throw new Error('Pending migration has no managed deployment review.');
    const {file,sha256}=reviewed as {file:string;sha256:string};
    if (!/^[a-f0-9]{64}$/.test(sha256) || !/^apps\/api\/src\/database\/(?:managed-)?migrations\/[a-zA-Z0-9-]+\.ts$/.test(file) ||
        !file.split('/').at(-1)?.startsWith(`${row.timestamp}-`) || createHash('sha256').update(read(file)).digest('hex')!==sha256)
      throw new Error('The reviewed migration file or SHA changed.');
  }
}

export async function applyOvhAdditiveMigrations(dataSource: DataSource, q: QueryRunner, target: OvhSeedTarget,
  source: string, plan: ReviewedAdditivePlan, managedOnly=false) {
  const {originalLedger,pending,executor}=await inspectOvhAdditiveMigrations(dataSource,q,target,managedOnly);
  if (managedOnly) verifyManagedMigrationSources(pending,JSON.parse(readFileSync('deploy/ovh/managed-auth/approved-additive-migrations.json','utf8')));
  validateAdditivePlan(plan, source, originalLedger, pending);
  if (pending.length > 0 && ledgerDigest(normalize(await executor.executePendingMigrations())) !== ledgerDigest(pending)) {
    throw new Error('Executor result differs from approved additive plan.');
  }
  const actual = await readMigrationLedger(q);
  if (ledgerDigest(actual) !== plan.ledgerAfter) throw new Error('Post-migration ledger mismatches reviewed plan.');
  return {source, ledgerBefore: plan.ledgerBefore, ledgerAfter: plan.ledgerAfter, migrationsApplied: pending.length, seedRun: false};
}
