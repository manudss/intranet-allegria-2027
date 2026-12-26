import dataSource from './typeorm.config';
import { activateOvhSeededTestSignup } from './activate-ovh-seeded-test-signup';
import { applyOvhAdditiveMigrations, describeManagedAdditiveMigrations, ReviewedAdditivePlan } from './apply-ovh-additive-migrations';
import { applyInitialOvhTestContents } from './seeds/ovh-initial-test-contents';
import { ovhDurableTarget } from './seeds/ovh-auth-durable-target';

async function run(mode: string) {
  if (mode !== 'initial-seed' && mode !== 'additive' && mode !== 'plan-managed-additive' && mode !== 'managed-demo-seed' && mode !== 'activate-seeded-test-signup') throw new Error('Unknown preprod maintenance operation.');
  const target = ovhDurableTarget();
  const source = process.env.OVH_AUTH_SOURCE_COMMIT ?? '';
  const migrationManifest = process.env.OVH_AUTH_BUILD_MANIFEST ?? '';
  const runtimeManifest = process.env.OVH_AUTH_RUNTIME_MANIFEST ?? '';
  if (!/^[0-9a-f]{40}$/.test(source) || ![migrationManifest,runtimeManifest].every((x) => /^sha256:[0-9a-f]{64}$/.test(x))) {
    throw new Error('Missing pinned image source.');
  }
  const log = () => undefined;
  dataSource.setOptions({ schema: 'public', installExtensions: false, extra: { options: '-c search_path=public' },
    logger: { log, logMigration:log, logQuery:log, logQueryError:log, logQuerySlow:log, logSchemaBuild:log } });
  if (mode === 'managed-demo-seed') {
    // ts-node's deployed CommonJS entry resolves the .ts source rather than a built .js file.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { seedManagedDemo } = require('./seeds/seed') as typeof import('./seeds/seed');
    const receipt = await seedManagedDemo();
    process.stdout.write(JSON.stringify({ mode, ...receipt, source, migrationManifest, runtimeManifest,
      application: 'alegria', environment: 'preproduction', sql: 'committed' }) + '\n');
    return;
  }
  const managedOnly = process.env.OVH_AUTH_ADDITIVE_PROFILE === 'managed-auth-v1';
  if (mode === 'plan-managed-additive' && !managedOnly) throw new Error('Expected the guarded managed release profile.');
  if ((mode === 'plan-managed-additive' || mode === 'additive') && managedOnly) {
    // Fresh managed installs first prove the historical bootstrap and apply this overlay only after seeding.
    dataSource.setOptions({migrations:['apps/api/src/database/migrations/*.ts','apps/api/src/database/managed-migrations/*.ts']});
  }
  await dataSource.initialize();
  const q = dataSource.createQueryRunner();
  let state = 'before-transaction';
  let receipt: object | undefined;
  try {
    await q.connect();
    await q.startTransaction();
    state = 'transaction';
    if (mode === 'initial-seed') {
      receipt = await applyInitialOvhTestContents(q, target, { source,
        ledgerSha256: process.env.OVH_AUTH_INITIAL_LEDGER_SHA256 ?? '', planDigest: process.env.OVH_AUTH_INITIAL_PLAN_DIGEST ?? '' });
    } else if (mode === 'activate-seeded-test-signup') {
      receipt = await activateOvhSeededTestSignup(q, target, { source,
        ledger: process.env.OVH_AUTH_INITIAL_LEDGER_SHA256 ?? '', providerProof: process.env.OVH_AUTH_CAPTURE_PROOF_SHA256 ?? '',
        seedSource: process.env.OVH_AUTH_MANAGED_SEED_SOURCE_COMMIT, wholeDomain: process.env.OVH_AUTH_SIGNUP_POLICY === 'capture-domain' });
    } else if (mode === 'plan-managed-additive') {
      receipt = {additivePlan:await describeManagedAdditiveMigrations(dataSource,q,target,source)};
    } else {
      const planText = process.env.OVH_AUTH_REVIEWED_ADDITIVE_PLAN ?? '';
      if (!planText || planText.length > 16_384) throw new Error('Missing reviewed additive maintenance plan.');
      const plan = JSON.parse(planText) as ReviewedAdditivePlan;
      receipt = await applyOvhAdditiveMigrations(dataSource, q, target, source, plan, managedOnly);
    }
    state = 'commit-pending';
    if (mode === 'plan-managed-additive') await q.rollbackTransaction();
    else await q.commitTransaction();
    state = 'committed';
  } catch {
    if (state === 'transaction' && q.isTransactionActive) await q.rollbackTransaction().catch(() => undefined);
    if (state === 'commit-pending') process.stderr.write('Commit uncertain; reconcile remote preprod marker/ledger. Do not replay.\n');
    else process.stderr.write('Persistent preprod step stopped. Read the remote marker/ledger and journal before recovery.\n');
    process.exitCode = 1;
  } finally {
    const clean = await q.release().then(() => true, () => false);
    const disconnected = await dataSource.destroy().then(() => true, () => false);
    if (!clean || !disconnected) {
      process.stderr.write('DB cleanup not confirmed. Do not replay.\n');
      process.exitCode = 1;
    }
  }
  if (!process.exitCode && receipt) process.stdout.write(JSON.stringify({ mode, ...receipt,
    migrationManifest, runtimeManifest, application: 'alegria', environment: 'preproduction', sql: mode === 'plan-managed-additive' ? 'no-write' : 'committed' }) + '\n');
}

run(process.argv[2]).catch((error) => {
  if (error instanceof Error && error.name === 'DemoSeedError') process.stderr.write(`${error.message}\n`);
  process.stderr.write('Refused persistent preproduction operation. No retry was performed.\n');
  process.exitCode = 1;
});
