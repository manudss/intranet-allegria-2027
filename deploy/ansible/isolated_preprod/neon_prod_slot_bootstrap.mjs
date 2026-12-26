import { Client } from 'pg';
import { readFileSync, openSync, writeFileSync, closeSync, fsyncSync, renameSync } from 'node:fs';
import { randomBytes, pbkdf2Sync, createHmac, createHash } from 'node:crypto';

const host = 'ep-gentle-dawn-bhqub7pb.c-10.eu-central-1.aws.neon.tech';
const endpoint = 'ep-gentle-dawn-bhqub7pb';
const branch = 'br-quiet-bird-bh6oi4qg';
const db = 'neondb';
const runtime = 'alegria_newprod_app';
const migrator = 'alegria_newprod_migrate';
const bootstrap = 'neondb_owner';
const issuer = 'https://ep-gentle-dawn-bhqub7pb.neonauth.c-10.eu-central-1.aws.neon.tech/neondb/auth';
const intranet = 'https://intranet.alegria2027.fr';
const mobile = 'https://m.alegria2027.fr';
const site = 'https://site.alegria2027.fr';
const root = '/stage';
const exact = (v) => { if (!v) throw new Error('Production credential bootstrap refused'); };
const dsn = (role, pass) => `postgresql://${role}:${encodeURIComponent(pass)}@${host}/${db}?sslmode=verify-full`;
const literal = (str) => "'" + str.replaceAll("'", "''") + "'";
const ident = (str) => '"' + str.replaceAll('"', '""') + '"';
const repr = (value) => Buffer.from(value).toString('base64');
// Send a standard SCRAM verifier, never the plaintext service password, in role DDL.
function verifier(password) {
  const salt = randomBytes(16);
  const iterations = 4096;
  const salted = pbkdf2Sync(password, salt, iterations, 32, 'sha256');
  const key = (purpose) => createHmac('sha256', salted).update(purpose).digest();
  const stored = createHash('sha256').update(key('Client Key')).digest();
  return `SCRAM-SHA-256$${iterations}:${repr(salt)}$${repr(stored)}:${repr(key('Server Key'))}`;
}
function envFile(name, values) {
  const fd = openSync(`${root}/${name}`, 'wx', 0o600);
  try {
    writeFileSync(fd, Object.entries(values).map(([key,value]) => `${key}=${value}\n`).join(''));
    fsyncSync(fd);
  } finally { closeSync(fd); }
}
function progress(stage) {
  const temp=`${root}/.stage-node-${process.pid}`;
  const fd=openSync(temp,'wx',0o600);
  try { writeFileSync(fd,`${stage}\n`); fsyncSync(fd); } finally {closeSync(fd);}
  renameSync(temp,`${root}/.bootstrap-stage`);
}
async function verify(client, role) {
  const { rows: [row] } = await client.query(`SELECT current_database() AS db,current_user AS role,
    current_setting('neon.branch_id',true) AS branch,current_setting('neon.endpoint_id',true) AS endpoint`);
  const socket = client.connection.stream;
  exact(row?.db === db && row?.role === role && row?.endpoint === endpoint && row?.branch === branch &&
    socket?.authorized === true && socket?.encrypted === true);
}
async function main() {
  const verifyOnly = process.argv[2] === '--verify-clean';
  exact((process.argv.length===2) || (process.argv.length===3 && verifyOnly));
  const ownerPass = readFileSync(0, 'utf8').trim();
  exact(/^[\x21-\x7e]{8,128}$/.test(ownerPass));
  if (!verifyOnly) progress('owner_credential_loaded');
  const client = new Client({ connectionString: dsn(bootstrap, ownerPass), connectionTimeoutMillis: 10000, statement_timeout: 15000 });
  let begun = false;
  let migrationPass;
  try {
    await client.connect();
    await verify(client, bootstrap);
    if (!verifyOnly) progress('owner_session_attested');
    await client.query(verifyOnly ? 'BEGIN READ ONLY' : 'BEGIN');
    begun = true;
    if (!verifyOnly) await client.query('SELECT pg_advisory_xact_lock(72790426)');
    const { rows: [state] } = await client.query(`SELECT
      (SELECT count(*)::int FROM pg_catalog.pg_tables WHERE schemaname='public') AS count,
      EXISTS(SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname='neon_auth') AS auth,
      EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname IN ($1,$2)) AS collision,
      EXISTS(SELECT 1 FROM pg_catalog.pg_namespace n, aclexplode(n.nspacl) a
        WHERE n.nspname='public' AND a.grantee=0 AND a.privilege_type='CREATE') AS public_create`, [runtime,migrator]);
    exact(state?.count === 0 && state.auth && !state.collision && !state.public_create);
    if (verifyOnly) {
      console.log('Verified clean candidate before isolating uncommitted host files.');
      return;
    }
    progress('bootstrap_schema_guard_passed');
    const appPass=randomBytes(32).toString('base64url');
    migrationPass=randomBytes(32).toString('base64url');
    for (const role of [runtime,migrator]) {
      await client.query(`CREATE ROLE ${ident(role)} NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`);
      await client.query(`GRANT CONNECT ON DATABASE ${ident(db)} TO ${ident(role)}`);
    }
    await client.query(`GRANT USAGE ON SCHEMA public TO ${ident(runtime)}`);
    await client.query(`GRANT USAGE, CREATE ON SCHEMA public TO ${ident(migrator)}`);
    envFile('identity.env',{PROD_NEON_HOST:host,PROD_NEON_BRANCH_ID:branch,PROD_DATABASE:db,PROD_RUNTIME_ROLE:runtime,PROD_MIGRATION_ROLE:migrator,
      PROD_BLOCKED_PREPROD_HOST:'ep-sparkling-water-b2lp27ov.c-6.eu-central-1.aws.neon.tech',PROD_BLOCKED_PREPROD_BRANCH:'br-twilight-frog-b2skyqwr'});
    envFile('migration.env',{DATABASE_URL:dsn(migrator,migrationPass)});
    envFile('runtime.env',{DATABASE_URL:dsn(runtime,appPass), CORS_ORIGIN:[intranet,site,mobile].join(','), FAMILY_MAIL_PROVIDER:'disabled', FAMILY_HEALTH_ENCRYPTION_KEY:'', FAMILY_HEALTH_APPROVAL_REFERENCE:'', FAMILY_HEALTH_DEMO_OPEN:'', FAMILY_PREVIEW_MAIL_ENABLED:'', FAMILY_PREVIEW_HEALTH_ENABLED:'', ALEGRIA_PROD_AUTH_BRANCH:branch, ALEGRIA_PROD_AUTH_ENDPOINT:endpoint, ALEGRIA_PROD_AUTH_DATABASE:db, ALEGRIA_PROD_AUTH_RUNTIME_ROLE:runtime, ALEGRIA_PROD_AUTH_MIGRATION_ROLE:migrator, ALEGRIA_PROD_AUTH_ORIGIN:intranet, ALEGRIA_PROD_AUTH_CLIENT_ORIGINS:mobile, ALEGRIA_PROD_AUTH_ISSUER:issuer});
    exact((await client.query('COMMIT')).command === 'COMMIT');
    begun=false;
    progress('nologin_roles_committed');
    await client.query('BEGIN');
    begun=true;
    for (const [role, pass] of [[runtime,appPass],[migrator,migrationPass]]) {
      await client.query(`ALTER ROLE ${ident(role)} LOGIN PASSWORD ${literal(verifier(pass))}`);
    }
    exact((await client.query('COMMIT')).command === 'COMMIT');
    begun=false;
    progress('role_transaction_committed');
    const migrationClient = new Client({ connectionString: dsn(migrator,migrationPass), connectionTimeoutMillis: 10000, statement_timeout: 15000 });
    try {
      await migrationClient.connect();
      await verify(migrationClient,migrator);
      await migrationClient.query('BEGIN');
      await migrationClient.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${ident(runtime)}`);
      await migrationClient.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${ident(runtime)}`);
      await migrationClient.query('COMMIT');
      progress('default_privileges_committed');
    } finally { await migrationClient.end().catch(()=>undefined); }
    envFile('.roles-committed',{result:'alegria-newprod-roles-v1'});
    console.log('Scoped production database roles created. Managed Auth schema not changed.');
  } finally {
    if (begun) await client.query('ROLLBACK').catch(()=>undefined);
    await client.end().catch(()=>undefined);
  }
}
main().catch(() => { console.error('Scoped production role bootstrap stopped. Reconcile read-only before retry.');process.exitCode=1; });
