'use strict';
// Intended to be mounted read-only into the exact reviewed migration image at
// /app/check-database-readonly.cjs so its pinned pg dependency is used.
const { createHash } = require('node:crypto');
const markerName = 'ovh_neon_auth_durable_target';
const markerPurpose = 'fictional-ovh-auth-durable-preprod';
const identifier = /^[a-z][a-z0-9_]{0,62}$/;
const dns = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const requireFact = (fact) => { if (!fact) throw new Error('preproduction readback refused'); };

function inputs(env, mode) {
  requireFact(['runtime', 'before-migration', 'after-migration'].includes(mode));
  const keys = ['BRANCH','ENDPOINT','DATABASE','ORIGIN','RUNTIME_ROLE','MIGRATION_ROLE','CAPTURE_DOMAIN'];
  const [branch,endpoint,database,origin,runtimeRole,migrationRole,captureDomain] = keys.map((key) => env[`OVH_AUTH_TARGET_${key}`]);
  requireFact(/^br-[a-z0-9-]+$/.test(branch) && /^ep-[a-z0-9-]+$/.test(endpoint));
  requireFact([database,runtimeRole,migrationRole].every((v) => typeof v === 'string' && identifier.test(v)));
  requireFact(!['neondb','postgres','template0','template1'].includes(database) && runtimeRole !== migrationRole);
  requireFact(![runtimeRole,migrationRole].some((r) => ['postgres','neondb_owner'].includes(r) || /^(neon_|pg_)/.test(r)));
  requireFact(typeof captureDomain === 'string' && dns.test(captureDomain));
  const app = new URL(origin);
  const issuer = new URL(env.NEON_AUTH_BASE_URL);
  const prefix = `${endpoint}.neonauth`;
  const suffix = issuer.hostname.startsWith(prefix) ? issuer.hostname.slice(prefix.length) : '';
  requireFact(app.origin === origin && app.protocol === 'https:' && !app.port && dns.test(app.hostname));
  requireFact(env.NEON_AUTH_APP_ORIGIN === origin && /^(?:\.c-[0-9]+)?\.[a-z0-9-]+\.[a-z0-9-]+\.neon\.tech$/.test(suffix));
  requireFact(issuer.protocol === 'https:' && !issuer.port && !issuer.username && !issuer.password && !issuer.search && !issuer.hash &&
    [`/${database}/auth`,`/${database}/auth/`].includes(issuer.pathname));
  requireFact(env.ALEGRIA_PREPROD_STRICT_DB === 'true' && env.NEON_AUTH_DURABLE_CANARY === 'true');
  const forbidden = ['NEON_DATABASE_URL','PREVIEW_DEPLOYMENT','NEON_AUTH_EMAIL_LINKS_MODE','NEON_AUTH_SERVICE_EMAIL','NEON_AUTH_SERVICE_PASSWORD',
    'NEON_AUTH_OVH_TEST_SIGNUP','NEON_AUTH_OVH_TEST_SIGNUP_EXPIRES_AT'];
  requireFact(forbidden.every((k)=>env[k]===undefined));
  const runtime = mode === 'runtime';
  if (runtime) requireFact(env.DATABASE_URL_DIRECT===undefined && env.NEON_AUTH_SEED_TARGET===undefined);
  else requireFact(env.NEON_AUTH_SEED_TARGET === 'durable-ovh-preprod');
  const role = runtime ? runtimeRole : migrationRole;
  const host = `${endpoint}${runtime?'-pooler':''}${suffix}`;
  const uri = new URL(runtime ? env.DATABASE_URL : env.DATABASE_URL_DIRECT);
  requireFact(uri.protocol==='postgresql:' && uri.hostname===host && uri.username===role && !!uri.password &&
    (!uri.port || uri.port==='5432') && uri.pathname===`/${database}` && uri.search==='?sslmode=verify-full' && !uri.hash);
  return {branch,endpoint,database,origin,runtimeRole,migrationRole,captureDomain,issuer:issuer.href.replace(/\/$/,''),role,uri:uri.href};
}

function verifySession(actual, tls, t) {
  requireFact(tls?.encrypted===true && tls?.authorized===true && actual?.db===t.database &&
    actual?.login_role===t.role && actual?.active_role===t.role && actual?.branch===t.branch && actual?.endpoint===t.endpoint);
}

function verifyMarker(rows,t) {
  const [r]=rows;
  requireFact(rows.length===1 && r.purpose===markerPurpose && r.issuer===t.issuer && r.origin===t.origin &&
    r.capture_domain===t.captureDomain && r.runtime_role===t.runtimeRole);
}

async function inspect(client,t,mode,expectedSha) {
  // Read-only transaction retains a stable backend for pooled connections. There is
  // no CREATE, seed, user mutation, advisory lock or COMMIT in this probe.
  await client.connect();
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY');
  try {
    const { rows:[actual] }=await client.query(`SELECT current_database() AS db, session_user AS login_role,
      current_user AS active_role, current_setting('neon.branch_id',true) AS branch,
      current_setting('neon.endpoint_id',true) AS endpoint`);
    verifySession(actual,client.connection.stream,t);
    if (mode==='runtime') return {result:'runtime-db-identity-verified'};
    const marker=await client.query('SELECT purpose,issuer,origin,capture_domain,runtime_role FROM public.ovh_neon_auth_durable_target WHERE singleton');
    verifyMarker(marker.rows,t);
    if (mode==='before-migration') {
      const other=await client.query(`SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f','S') AND c.relname<>$1 LIMIT 1`,[markerName]);
      requireFact(other.rows.length===0);
      return {result:'dedicated-empty-db-identity-verified'};
    }
    requireFact(/^[a-f0-9]{64}$/.test(expectedSha));
    const ledger=await client.query('SELECT name,"timestamp"::text AS timestamp FROM public.migrations ORDER BY id');
    const hash=createHash('sha256').update(JSON.stringify(ledger.rows)).digest('hex');
    requireFact(ledger.rows.length>0 && hash===expectedSha);
    return {result:'independent-ledger-verified',count:ledger.rows.length,ledgerSha256:hash};
  } finally { await client.query('ROLLBACK'); }
}

async function main() {
  const [mode,expectedSha,extra]=process.argv.slice(2);
  requireFact(!extra && ((mode==='after-migration' && /^[a-f0-9]{64}$/.test(expectedSha)) ||
    (mode!=='after-migration' && expectedSha===undefined)));
  const target=inputs(process.env,mode);
  const { Client }=require('pg');
  const client=new Client({connectionString:target.uri,connectionTimeoutMillis:10000,statement_timeout:10000,query_timeout:15000});
  let result;
  try { result=await inspect(client,target,mode,expectedSha); } finally { await client.end(); }
  console.log(JSON.stringify(result));
}

module.exports={inputs,inspect,verifyMarker,verifySession};
if (require.main===module) main().catch(()=>{
  // Provider diagnostics can contain credentials; return no exception object.
  console.error('Preproduction database readback did not confirm the reviewed facts. Do not retry migration automatically.');
  process.exitCode=1;
});
