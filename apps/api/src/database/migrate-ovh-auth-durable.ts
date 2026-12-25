import { applyOvhDurableSql } from './apply-ovh-durable-sql';
import dataSource from './typeorm.config';
import { DURABLE_MARKER_TABLE, ovhDurableTarget } from './seeds/ovh-auth-durable-target';

async function run() {
  const target = ovhDurableTarget();
  const source = process.env.OVH_AUTH_SOURCE_COMMIT ?? '';
  const migrationManifest = process.env.OVH_AUTH_BUILD_MANIFEST ?? '';
  const runtimeManifest = process.env.OVH_AUTH_RUNTIME_MANIFEST ?? '';
  if (!/^[a-f0-9]{40}$/.test(source) || !/^sha256:[a-f0-9]{64}$/.test(migrationManifest) ||
      !/^sha256:[a-f0-9]{64}$/.test(runtimeManifest)) throw new Error('Missing staged build provenance.');
  const safeLog = () => undefined;
  dataSource.setOptions({ schema: 'public', installExtensions: false, extra: { options: '-c search_path=public' },
    logger: { log: safeLog, logMigration: safeLog, logQuery: safeLog, logQueryError: safeLog,
      logQuerySlow: safeLog, logSchemaBuild: safeLog } });
  await dataSource.initialize();
  const q = dataSource.createQueryRunner();
  let state = 'not-started';
  let summary: {count: number; first: string; last: string; ledgerSha256: string} | undefined;
  try {
    await q.connect();
    await q.startTransaction();
    state = 'in-transaction';
    summary = await applyOvhDurableSql(dataSource, q, target);
    state = 'commit-pending';
    await q.commitTransaction();
    state = 'committed';
  } catch {
    if (state === 'in-transaction' && q.isTransactionActive) {
      await q.rollbackTransaction().catch(() => undefined);
    }
    throw new Error(state === 'commit-pending' ? 'Commit uncertain; inspect the ledger without retrying.' : 'Migration did not confirm commit.');
  } finally {
    const released = await q.release().then(() => true, () => false);
    const destroyed = await dataSource.destroy().then(() => true, () => false);
    if (!released || !destroyed) {
      // Never represent an uncertain commit or cleanup as a successful receipt.
      process.stderr.write(`OVH durable Auth: cleanup not confirmed, SQL state ${state}; do not retry blindly.\n`);
      process.exitCode = 1;
    }
  }
  if (process.exitCode || !summary) return;
  process.stdout.write(JSON.stringify({ utc: new Date().toISOString(), source, migrationManifest, runtimeManifest,
    ...target, marker: DURABLE_MARKER_TABLE, wasEmpty: true, ...summary,
    users: 0, userRoleLinks: 0, legacyHashPreserved: true, uniqueProviderIdentity: true,
    sql: 'committed', connection: 'closed' }) + '\n');
}

run().catch((err: unknown) => {
  // Report only an internally recognizable ambiguous commit, never provider exception text.
  const ambiguous = err instanceof Error && err.message === 'Commit uncertain; inspect the ledger without retrying.';
  process.stderr.write(ambiguous ? 'OVH durable Auth: commit uncertain; inspect the ledger without retrying.\n' :
    'OVH durable Auth: migration stopped; verify target and ledger without retrying.\n');
  process.exitCode = 1;
});
