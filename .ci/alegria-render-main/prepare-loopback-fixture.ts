// Only the GitHub runner's disconnected Docker network calls this executable.
// A hosted DSN, provider mode or provider client is intentionally unsupported.
import { readdirSync } from 'node:fs';
import { DataSource, type MigrationInterface, type QueryRunner } from 'typeorm';
import { fixtureIdentityMigration, seedRenderMainFixture } from '../../apps/api/src/database/render-main-fixture-seed';
import { RENDER_MAIN_FIXTURE_DB, RENDER_TEST_PURPOSE, revisionPattern } from '../../apps/api/src/app/config/render-main-release';

const env = process.env;
const source = env.GITHUB_SHA ?? '';
const run = env.GITHUB_RUN_ID ?? '';
const attempt = env.GITHUB_RUN_ATTEMPT ?? '';
if (env.GITHUB_ACTIONS !== 'true' || env.ALEGRIA_RENDER_FIXTURE_ONLY !== 'docker-loopback-v1' || !revisionPattern.test(source) ||
    !/^[1-9][0-9]{0,19}$/.test(run) || !/^[1-9][0-9]{0,5}$/.test(attempt) ||
    Object.keys(env).some(key => /^(?:NEON_|DATABASE_URL|RENDER_API_KEY)/.test(key))) throw new Error('Fixture runner refused.');
const intent = `${run}.${attempt}`;
const migrationPath = 'apps/api/src/database/migrations';
const original = '1792100000000-NeonManagedIdentity.ts';
const sources = readdirSync(migrationPath).filter(file => /\.ts$/.test(file));
if (!sources.includes(original)) throw new Error('Upstream identity migration changed; review the closed variant.');

// Only a schema-compatible, separate fixture migration is substituted; the regular
// Neon/OVH migration and seed remain exactly as shipped.
class RenderMainAuthClosed1792100000000 implements MigrationInterface {
  async up(q: QueryRunner) { await fixtureIdentityMigration(q.query.bind(q), source, intent); }
  async down() { throw new Error('This fixture is discarded, never rolled back in place.'); }
}
const ds = new DataSource({type:'postgres',host:'127.0.0.1',port:5432,database:RENDER_MAIN_FIXTURE_DB,
  username:'fixture_user',password:'disposable_fixture',ssl:false,synchronize:false,installExtensions:false,
  migrations:[...sources.filter(file => file !== original).map(file => `${migrationPath}/${file}`),RenderMainAuthClosed1792100000000]});

async function prepare() {
  await ds.initialize();
  const q = ds.createQueryRunner();
  try {
    await q.connect();
    const [acquired] = await q.query('SELECT pg_try_advisory_lock(4766440) AS held');
    if (!acquired?.held) throw new Error('Fixture locked.');
    const [fresh] = await q.query(`SELECT current_database() AS db, current_user AS role, host(inet_server_addr()) AS address,
      (SELECT count(*)::int FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname NOT IN ('information_schema','public')) AS schemas,
      (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public') AS relations`);
    if (fresh?.db !== RENDER_MAIN_FIXTURE_DB || fresh.role !== 'fixture_user' || fresh.address !== '127.0.0.1' ||
        fresh.schemas !== 0 || fresh.relations !== 0) throw new Error('Fixture database is not a fresh loopback instance.');
    await q.query('CREATE SCHEMA alegria_render_control');
    await q.query(`CREATE TABLE alegria_render_control.release (
      singleton boolean PRIMARY KEY CHECK (singleton), purpose text NOT NULL, source text NOT NULL, intent text NOT NULL,
      state text NOT NULL CHECK (state IN ('fresh','migrated','seed-complete')), marker text,
      CHECK ((state='seed-complete') = (marker IS NOT NULL)))`);
    await q.query(`INSERT INTO alegria_render_control.release VALUES (true,$1,$2,$3,'fresh',NULL)`, [RENDER_TEST_PURPOSE,source,intent]);
    const installed = await ds.runMigrations({transaction:'all'});
    if (installed.length !== sources.length || !installed.some(m => m.name === RenderMainAuthClosed1792100000000.name)) {
      throw new Error('Unexpected fixture migration manifest.');
    }
    await q.query("UPDATE alegria_render_control.release SET state='migrated' WHERE singleton AND state='fresh'");
    let seedMarker = '';
    // A wrong marker must not write. A successful seed is atomic, and a replay in
    // a subsequent transaction must not write. Both are exercised against PostgreSQL.
    const wrongAttempt = attempt === '999999' ? '999998' : '999999';
    await assertRefused(() => ds.transaction(t => seedRenderMainFixture(t.query.bind(t), source, `${run}.${wrongAttempt}`)), /unrelated/);
    seedMarker = await ds.transaction(t => seedRenderMainFixture(t.query.bind(t), source, intent));
    await assertRefused(() => ds.transaction(t => seedRenderMainFixture(t.query.bind(t), source, intent)), /already consumed/);
    console.log(seedMarker);
  } finally {
    if (!q.isReleased) {
      await q.query('SELECT pg_advisory_unlock(4766440)').catch(() => undefined);
      await q.release();
    }
    await ds.destroy();
  }
}
async function assertRefused(action: () => Promise<unknown>, reason: RegExp) {
  try { await action(); } catch (error) {
    if (error instanceof Error && reason.test(error.message)) return;
    throw error;
  }
  throw new Error('Fixture write should have been refused.');
}
prepare().catch(error => { console.error(error instanceof Error ? error.message : 'Fixture failed.'); process.exitCode = 1; });
