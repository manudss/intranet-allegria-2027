// Offline SQL contract test. The guarded TypeORM transaction is checked separately.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const require = createRequire(import.meta.url);
require('reflect-metadata');
require('ts-node').register({ skipProject: true, transpileOnly: true, compilerOptions: {
  module: 'Node16', moduleResolution: 'Node16', target: 'ES2022', experimentalDecorators: true, emitDecoratorMetadata: true,
} });
const source = '../apps/api/src';
const { ovhDurableTarget } = require(`${source}/database/seeds/ovh-auth-durable-target.ts`);
const { applyOvhSignupAcl } = require(`${source}/database/apply-ovh-signup-acl.ts`);
const database = 'fixture_auth', migrationRole = 'fixture_migration', runtimeRole = 'fixture_runtime';
const branch = 'br-fixture-isolated', endpoint = 'ep-fictional-fixture', captureDomain = 'capture.example.invalid';
const origin = 'https://app.example.invalid', suffix = '.fictional.aws.neon.tech';
const issuer = `https://${endpoint}.neonauth${suffix}/${database}/auth`;
Object.assign(process.env, {
  OVH_AUTH_TARGET_BRANCH: branch, OVH_AUTH_TARGET_ENDPOINT: endpoint, OVH_AUTH_TARGET_DATABASE: database,
  OVH_AUTH_TARGET_ORIGIN: origin, OVH_AUTH_TARGET_MIGRATION_ROLE: migrationRole, OVH_AUTH_TARGET_RUNTIME_ROLE: runtimeRole,
  OVH_AUTH_TARGET_CAPTURE_DOMAIN: captureDomain, NEON_AUTH_APP_ORIGIN: origin, NEON_AUTH_BASE_URL: issuer,
  NEON_AUTH_DURABLE_CANARY: 'true', NEON_AUTH_SEED_TARGET: 'durable-ovh-preprod', ALEGRIA_PREPROD_STRICT_DB: 'true',
  DATABASE_URL: `postgresql://${runtimeRole}:fake@${endpoint}-pooler${suffix}/${database}?sslmode=verify-full`,
  DATABASE_URL_DIRECT: `postgresql://${migrationRole}:fake@${endpoint}${suffix}/${database}?sslmode=verify-full`,
});
const target = ovhDurableTarget();
const dir = await mkdtemp('/tmp/ovh-signup-fixture-');
let pg;
try {
  const bootstrap = await PGlite.create(dir);
  try {
    await bootstrap.exec(`CREATE ROLE ${migrationRole} LOGIN; CREATE ROLE ${runtimeRole} LOGIN;`);
    await bootstrap.exec(`CREATE DATABASE ${database} OWNER ${migrationRole};`);
  } finally { await bootstrap.close(); }
  pg = await PGlite.create(dir, { database });
  await pg.exec(`CREATE TABLE public.ovh_neon_auth_durable_target (
    singleton boolean PRIMARY KEY CHECK(singleton), purpose text NOT NULL, issuer text NOT NULL,
    origin text NOT NULL, capture_domain text NOT NULL, runtime_role text NOT NULL);
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    GRANT USAGE, CREATE ON SCHEMA public TO ${migrationRole};
    GRANT SELECT ON public.ovh_neon_auth_durable_target TO ${migrationRole};`);
  await pg.query('INSERT INTO public.ovh_neon_auth_durable_target VALUES (true,$1,$2,$3,$4,$5)',
    ['fictional-ovh-auth-durable-preprod', issuer, origin, captureDomain, runtimeRole]);
  await pg.exec(`SET SESSION AUTHORIZATION ${migrationRole}; SET neon.branch_id='br-incorrect-fixture'; SET neon.endpoint_id='${endpoint}';`);
  const q = tx => ({ isTransactionActive: true, query: async (sql, args) => (args?.length || !sql.trim().replace(/;\s*$/, '').includes(';'))
    ? (await tx.query(sql, args)).rows : tx.exec(sql) });
  const migrationFiles = (await readdir(new URL(`${source}/database/migrations/`, import.meta.url)))
    .filter(file => /^\d{13}-.*\.ts$/.test(file)).sort();
  assert.equal(migrationFiles.length, 54);
  const install = tx => (async () => {
    for (const file of migrationFiles) {
      const Migration = Object.values(require(`${source}/database/migrations/${file}`))[0];
      await new Migration().up(q(tx));
    }
    await applyOvhSignupAcl(q(tx), target);
  })();
  await assert.rejects(pg.transaction(install), /independent target marker did not match/);
  assert.deepEqual((await pg.query("SELECT to_regclass('public.users') AS users")).rows, [{ users: null }]);
  await pg.exec(`SET neon.branch_id='${branch}';`);
  await pg.transaction(install);
  await pg.exec(`GRANT UPDATE ON public.users TO ${runtimeRole};`);
  await assert.rejects(pg.transaction(tx => applyOvhSignupAcl(q(tx), target)), /Unsafe signup runtime role/);
  await pg.exec(`REVOKE UPDATE ON public.users FROM ${runtimeRole}; RESET SESSION AUTHORIZATION; SET SESSION AUTHORIZATION ${runtimeRole};`);
  await assert.rejects(pg.query('SELECT "passwordHash" FROM public.users'), /permission denied/);
  await assert.rejects(pg.query('SELECT 1 FROM public.user_roles'), /permission denied/);
  await assert.rejects(pg.query('UPDATE public.users SET email=email'), /permission denied/);
  const bind = async (address, id) => (await pg.query('SELECT public.ovh_create_test_signup($1,$2) AS id', [address, id])).rows[0].id;
  const mail = `recette-fixture@${captureDomain}`;
  assert.equal(await bind('recette-fixture@other.example.invalid', 'fake'), null);
  const user = await bind(mail, 'fixture-subject');
  assert.ok(Number.isSafeInteger(user) && user > 0);
  assert.equal(await bind(mail, 'fixture-subject'), user);
  assert.equal(await bind(mail, 'different-subject'), null);
  assert.equal(await bind(`recette-other@${captureDomain}`, 'fixture-subject'), null);
  await pg.exec(`RESET SESSION AUTHORIZATION; SET SESSION AUTHORIZATION ${migrationRole};`);
  assert.deepEqual((await pg.query('SELECT (SELECT count(*)::int FROM user_roles) AS roles, (SELECT count(*)::int FROM volunteers) AS profiles')).rows,
    [{ roles: 0, profiles: 0 }]);
  console.log('54 migrations, rollback on wrong target, roleless idempotent signup, least-privilege ACL');
} finally {
  await pg?.close();
  await rm(dir, { recursive: true, force: true });
}
