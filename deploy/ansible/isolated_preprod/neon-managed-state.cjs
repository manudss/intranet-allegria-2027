'use strict';
// Root-mount beside the existing independent protected identity probe.
const {inputs,verifySession,verifyMarker}=require('./check-database-readonly.cjs');
const {createHash}=require('node:crypto');
const need=(ok)=>{ if(!ok)throw new Error('Managed preproduction state differs from pins.'); };
async function state(client,t,mode,source,ledger) {
  await client.connect();
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY');
  try {
    const {rows:[s]}=await client.query(`SELECT current_database() AS db, session_user AS login_role,
      current_user AS active_role,current_setting('neon.branch_id',true) AS branch,current_setting('neon.endpoint_id',true) AS endpoint`);
    verifySession(s,client.connection.stream,t);
    const marker=await client.query('SELECT purpose,issuer,origin,capture_domain,runtime_role FROM public.ovh_neon_auth_durable_target WHERE singleton');
    verifyMarker(marker.rows,t);
    const rows=(await client.query('SELECT name,"timestamp"::text AS timestamp FROM public.migrations ORDER BY id')).rows;
    need(rows.length===54&&createHash('sha256').update(JSON.stringify(rows)).digest('hex')===ledger);
    const {rows:[r]}=await client.query(`SELECT to_regclass('public.ovh_managed_demo_seed') IS NOT NULL AS managed,
      to_regclass('public.ovh_initial_test_contents') IS NOT NULL AS other,
      (SELECT count(*)::int FROM public.users) AS accounts,
      (SELECT count(*)::int FROM public.ovh_test_signup_bindings) AS signup,
      has_function_privilege($1,'public.ovh_create_test_signup(text,text)','EXECUTE') AS signupopen,
      has_table_privilege($1,'public.ovh_test_signup_bindings','SELECT') AS signupread`,[t.runtimeRole]);
    need(r.other===false&&r.signupopen===r.signupread);
    if(mode==='empty') {
      const {rows:[e]}=await client.query(`SELECT EXISTS (SELECT 1 FROM public.user_roles UNION ALL SELECT 1 FROM public.participants
        UNION ALL SELECT 1 FROM public.groups UNION ALL SELECT 1 FROM public.volunteers) AS populated`);
      need(r.managed===false&&r.accounts===0&&r.signup===0&&e.populated===false);
      return {result:'seed-absent-empty',ledger};
    }
    need(r.managed===true&&r.accounts===140&&r.signup===0&&r.signupopen===(mode==='activated'));
    const {rows:[c]}=await client.query(`SELECT EXISTS(SELECT 1 FROM public.ovh_managed_demo_seed WHERE singleton
      AND status='complete' AND source=$1 AND ledger_sha256=$2 AND issuer=$3 AND origin=$4 AND capture_domain=$5) AS marker,
      (SELECT count(*)::int FROM public.ovh_managed_demo_accounts b JOIN public.users u ON u.id=b.user_id AND u.email=b.email
        AND u.neon_auth_id=b.subject AND u."isActive" JOIN public.ovh_managed_demo_pending p ON p.email=b.email AND p.subject=b.subject) AS links,
      (SELECT count(*)::int FROM public.ovh_managed_demo_pending) AS pending,
      has_column_privilege($6,'public.users','passwordHash','SELECT') AS hashes,
      has_table_privilege($6,'public.user_roles','INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES') AS roleswrite,
      has_table_privilege($6,'public.ovh_test_signup_bindings','INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES') AS signupwrite`,
    [source,ledger,t.issuer,t.origin,t.captureDomain,t.runtimeRole]);
    need(c.marker===true&&c.links===140&&c.pending===140&&c.hashes===false&&c.roleswrite===false&&c.signupwrite===false);
    return {result:'verified-managed-seed',ledger,accounts:r.accounts,subjectLinks:c.links,rolelessSignupCount:r.signup,signupSqlOpen:r.signupopen};
  } finally { await client.query('ROLLBACK'); }
}
async function main() {
  const [mode,source,ledger,extra]=process.argv.slice(2);
  need(!extra&&['empty','complete','activated'].includes(mode)&&/^[a-f0-9]{40}$/.test(source)&&/^[a-f0-9]{64}$/.test(ledger));
  const {Client}=require('pg');
  const t=inputs(process.env,'after-migration');
  const c=new Client({connectionString:t.uri,connectionTimeoutMillis:10000,statement_timeout:10000,query_timeout:15000});
  let result;
  try { result=await state(c,t,mode,source,ledger); } finally { await c.end(); }
  console.log(JSON.stringify(result));
}
if(require.main===module)main().catch(()=>{console.error('Read-only managed preproduction attestation failed.');process.exitCode=1;});
module.exports={state};
