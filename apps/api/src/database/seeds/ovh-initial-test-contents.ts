import { createHash } from 'node:crypto';
import type { EntityManager, QueryRunner } from 'typeorm';
import { DocumentCategory } from '../../app/core/entities/document-category.entity';
import { insertProgramDemoDay, PROGRAM_SEED_DAYS } from '../../app/core/program/program-demo-seed';
import { DOCUMENT_CATEGORY_SEED } from './document-library-demo-seed';
import { delegationDemoRows, insertDelegationsDemo } from './delegations-demo-seed';
import { insertPlacesDemo, loadPlaceIndex, PLACE_REFS, PLACES_DEMO_SEED } from './places-demo-seed';
import { assertOvhDurableMarker, DURABLE_MARKER_SQL, ovhDurableTarget } from './ovh-auth-durable-target';

export type OvhSeedTarget = ReturnType<typeof ovhDurableTarget>;
export interface MigrationRow { name: string; timestamp: string }
export const OVH_TEST_CONTENTS_MARKER = 'ovh_initial_test_contents';
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const ledgerDigest = (rows: MigrationRow[]) => hash(rows);
export const initialPlanDigest = () => 'sha256:' + hash({
  format: 'ovh-initial-test-contents-v1',
  delegations: delegationDemoRows(), places: PLACES_DEMO_SEED, placeRefs: PLACE_REFS,
  program: PROGRAM_SEED_DAYS, documentCategories: DOCUMENT_CATEGORY_SEED,
});
export const readMigrationLedger = async (q: Pick<QueryRunner, 'query'>): Promise<MigrationRow[]> =>
  await q.query('SELECT name,"timestamp"::text AS timestamp FROM public.migrations ORDER BY id');

export async function takeLifecycleLock(q: QueryRunner, target: OvhSeedTarget) {
  if (!q.isTransactionActive) throw new Error('Lifecycle operation must have a transaction.');
  const [lock] = await q.query('SELECT pg_try_advisory_xact_lock(17821,32) AS available, current_schema() AS schema');
  if (lock?.available !== true || lock.schema !== 'public') throw new Error('Lifecycle lock denied.');
  assertOvhDurableMarker(await q.query(DURABLE_MARKER_SQL), target);
}

async function insertCatalogs(manager: EntityManager) {
  const delegations = await insertDelegationsDemo(manager);
  const locations = await insertPlacesDemo(manager);
  const placeIndex = await loadPlaceIndex(manager);
  let programSequences = 0;
  for (const day of PROGRAM_SEED_DAYS) {
    programSequences += await insertProgramDemoDay(manager, day, {
      teamIds: [], coordinatorId: null, resolvePlace: placeIndex.resolve,
    });
  }
  // The first schema already writes the technical document categories. Verify but never overwrite them.
  const categories = await manager.getRepository(DocumentCategory).find({ order: {sortOrder: 'ASC'} });
  if (JSON.stringify(categories.map(({code,label,sortOrder}) => ({code,label,sortOrder}))) !== JSON.stringify(DOCUMENT_CATEGORY_SEED)) {
    throw new Error('Initial document taxonomy differs from the migration baseline.');
  }
  return { delegations: delegations.length, ...locations, programSequences, documentCategoriesVerified: categories.length };
}

export async function applyInitialOvhTestContents(q: QueryRunner, target: OvhSeedTarget,
  reviewed: { source: string; ledgerSha256: string; planDigest: string }, writeCatalogs = insertCatalogs) {
  if (!/^[0-9a-f]{40}$/.test(reviewed.source) || !/^[0-9a-f]{64}$/.test(reviewed.ledgerSha256) ||
      reviewed.planDigest !== initialPlanDigest()) throw new Error('Initial contents not reviewed for this source.');
  await takeLifecycleLock(q, target);
  const [marker] = await q.query('SELECT to_regclass($1) IS NOT NULL AS present', ['public.' + OVH_TEST_CONTENTS_MARKER]);
  if (marker?.present !== false) throw new Error('Initial contents already attempted or not verifiable.');
  const ledger = await readMigrationLedger(q);
  if (ledger.at(-1)?.name !== 'NeonMagicMailAttempt1792120000000' || ledgerDigest(ledger) !== reviewed.ledgerSha256) {
    throw new Error('Initial contents require the sealed first-schema ledger.');
  }
  // Some historical migrations legitimately seed technical defaults. Only scoped business catalogs
  // and the identity tables created by the bootstrap must be empty here; never delete a row.
  const [state] = await q.query(`SELECT EXISTS(SELECT FROM public.users) OR EXISTS(SELECT FROM public.user_roles) AS identities,
    EXISTS(SELECT FROM public.groups) OR EXISTS(SELECT FROM public.places) OR EXISTS(SELECT FROM public.place_rooms) OR
    EXISTS(SELECT FROM public.program_sequences) OR EXISTS(SELECT FROM public.document_links) AS contents`);
  if (state?.identities !== false || state.contents !== false) throw new Error('Initial test contents require empty catalogs and users.');
  const counts = await writeCatalogs(q.manager);
  const [identity] = await q.query('SELECT EXISTS(SELECT FROM public.users) OR EXISTS(SELECT FROM public.user_roles) AS identities');
  if (identity?.identities !== false || !Object.values(counts).every((x) => Number.isSafeInteger(x) && x > 0)) {
    throw new Error('Seed evidence did not match.');
  }
  await q.query(`CREATE TABLE public.ovh_initial_test_contents (
    singleton boolean PRIMARY KEY CHECK (singleton), source text NOT NULL, ledger_sha256 text NOT NULL,
    plan_digest text NOT NULL, counts jsonb NOT NULL, completed_at timestamptz NOT NULL DEFAULT statement_timestamp())`);
  await q.query('INSERT INTO public.ovh_initial_test_contents(singleton,source,ledger_sha256,plan_digest,counts) VALUES (true,$1,$2,$3,$4::jsonb)',
    [reviewed.source, reviewed.ledgerSha256, reviewed.planDigest, JSON.stringify(counts)]);
  return { ...reviewed, counts, usersCreated: 0, userRoleLinksCreated: 0 };
}
