import { Client } from 'pg';
import { readFileSync, openSync, writeFileSync, closeSync, fsyncSync, renameSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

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
const project='late-water-58881299';
const org='org-misty-term-51967988';
const master='https://console.neon.tech/api/v2';
const roles=[runtime,migrator];
let stage='recovery_credentials_loaded';
const checkpoint=(next)=>{stage=next; progress(next);};
const ownClient=(ownerPass)=>new Client({connectionString:dsn(bootstrap,ownerPass),connectionTimeoutMillis:10000,statement_timeout:12000});
const wait=(ms)=>new Promise((resolve)=>setTimeout(resolve,ms));
async function request(token,path,method='GET') {
  exact(path.startsWith(`/projects/${project}`) && !path.includes('..') && !path.includes('?'));
  const response=await fetch(master+path,{method,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000),headers:{authorization:`Bearer ${token}`,accept:'application/json'}});
  exact(response.ok);
  return response.json();
}
async function state(client,canLogin) {
  const {rows:[s]}=await client.query(`SELECT
    (SELECT count(*)::int FROM pg_tables WHERE schemaname='public') AS tables,
    (SELECT count(*)::int FROM neon_auth."user") AS users,
    (SELECT rolcreaterole FROM pg_roles WHERE rolname=current_user) AS owner_create,
    to_regclass('public.migrations') IS NULL AS no_migrations`);
  exact(s?.tables===0 && s?.users===0 && s?.owner_create===true && s?.no_migrations===true);
  const {rows}=await client.query(`SELECT r.rolname AS name,r.rolcanlogin AS login,r.rolinherit AS inherit,
    r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls AS elevated,
    EXISTS(SELECT FROM pg_auth_members m WHERE m.roleid=r.oid AND m.member=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND m.admin_option) AS owner_admin,
    NOT EXISTS(SELECT FROM pg_auth_members m WHERE m.member=r.oid) AS no_membership,
    has_database_privilege(r.oid,current_database(),'CONNECT') AS connect,
    has_database_privilege(r.oid,current_database(),'CREATE') AS db_create,
    has_schema_privilege(r.oid,'public','USAGE') AS schema_usage,
    has_schema_privilege(r.oid,'public','CREATE') AS schema_create
    FROM pg_roles r WHERE r.rolname=ANY($1) ORDER BY r.rolname`,[roles]);
  exact(rows.length===2 && rows.every((r,i)=>r.name===roles[i] && r.login===canLogin && !r.inherit && !r.elevated &&
    r.owner_admin && r.no_membership && r.connect && !r.db_create && r.schema_usage && r.schema_create===(r.name===migrator)));
}
async function sqlPhase(ownerPass,work) {
  const c=ownClient(ownerPass);
  let begun=false;
  try {
    await c.connect(); await verify(c,bootstrap);
    await c.query('BEGIN'); begun=true;
    await c.query('SELECT pg_advisory_xact_lock(72790426)');
    await work(c);
    exact((await c.query('COMMIT')).command==='COMMIT'); begun=false;
  } finally {
    if(begun) await c.query('ROLLBACK').catch(()=>undefined);
    await c.end().catch(()=>undefined);
  }
}
async function rotate(token,role) {
  const result=await request(token,`/projects/${project}/branches/${branch}/roles/${role}/reset_password`,'POST');
  exact(result?.role?.name===role && /^[\x21-\x7e]{12,128}$/.test(result.role.password) && !/[\r\n]/.test(result.role.password) && Array.isArray(result.operations) && result.operations.length>=1 && result.operations.length<=12);
  exact(result.operations.some((op)=>op.action==='apply_config'));
  for(const op of result.operations) {
    exact(/^[a-z0-9-]{3,150}$/i.test(op?.id ?? '') && (!op.project_id || op.project_id===project) && (!op.branch_id || op.branch_id===branch));
    let done=false;
    for(let i=0;i<18;i++) {
      const data=await request(token,`/projects/${project}/operations/${op.id}`);
      const row=data?.operation;
      exact(row?.id===op.id && (!row.project_id || row.project_id===project) && (!row.branch_id || row.branch_id===branch));
      if(row.status==='finished' || (row.status==='skipped' && row.action!=='apply_config')) {done=true;break;}
      exact(['running','scheduled','scheduling','queued'].includes(row.status));
      await wait(5000);
    }
    exact(done);
  }
  return result.role.password;
}
async function main() {
  const [ownerPass,token,extra]=readFileSync(0,'utf8').trim().split('\n');
  exact(/^[A-Za-z0-9_-]{8,128}$/.test(ownerPass) && /^napi_[A-Za-z0-9_-]{64}$/.test(token) && extra===undefined);
  checkpoint('recovery_credentials_loaded');
  const projectResult=await request(token,`/projects/${project}`);
  exact(projectResult?.project?.id===project && projectResult.project.org_id===org);
  const branchResult=await request(token,`/projects/${project}/branches/${branch}`);
  exact(branchResult?.branch?.id===branch && (!branchResult.branch.project_id || branchResult.branch.project_id===project));
  checkpoint('recovery_api_project_attested');
  await sqlPhase(ownerPass,async(c)=>{
    await state(c,false);
    for(const role of roles) {
      const value=randomBytes(36).toString('base64url');
      // Neon requires a disposable plaintext starter protected by TLS while NOLOGIN.
      await c.query(`ALTER ROLE ${ident(role)} PASSWORD ${literal(value)}`);
    }
    await state(c,false);
  });
  checkpoint('recovery_disposable_nologin_committed');
  const appPass=await rotate(token,runtime);
  checkpoint('recovery_runtime_native_reset_finished');
  const migratePass=await rotate(token,migrator);
  checkpoint('recovery_neo_native_resets_finished');
  await sqlPhase(ownerPass,async(c)=>{
    await state(c,false);
    // Preserve all historic files, never use old/generated placeholders for a login.
    // The Bash caller has attested and held the exclusive slot lock and metadata.
    renameSync(`${root}/identity.env`,`${root}/.prelogin-attempt-52018384129/identity.env`);
    renameSync(`${root}/migration.env`,`${root}/.prelogin-attempt-52018384129/migration.env`);
    renameSync(`${root}/runtime.env`,`${root}/.prelogin-attempt-52018384129/runtime.env`);
    envFile('identity.env',{PROD_NEON_HOST:host,PROD_NEON_BRANCH_ID:branch,PROD_DATABASE:db,PROD_RUNTIME_ROLE:runtime,PROD_MIGRATION_ROLE:migrator,
      PROD_BLOCKED_PREPROD_HOST:'ep-sparkling-water-b2lp27ov.c-6.eu-central-1.aws.neon.tech',PROD_BLOCKED_PREPROD_BRANCH:'br-twilight-frog-b2skyqwr'});
    envFile('migration.env',{DATABASE_URL:dsn(migrator,migratePass)});
    envFile('runtime.env',{DATABASE_URL:dsn(runtime,appPass),CORS_ORIGIN:[intranet,site,mobile].join(','),FAMILY_MAIL_PROVIDER:'disabled',FAMILY_HEALTH_ENCRYPTION_KEY:'',FAMILY_HEALTH_APPROVAL_REFERENCE:'',FAMILY_HEALTH_DEMO_OPEN:'',FAMILY_PREVIEW_MAIL_ENABLED:'',FAMILY_PREVIEW_HEALTH_ENABLED:'',ALEGRIA_PROD_AUTH_BRANCH:branch,ALEGRIA_PROD_AUTH_ENDPOINT:endpoint,ALEGRIA_PROD_AUTH_DATABASE:db,ALEGRIA_PROD_AUTH_RUNTIME_ROLE:runtime,ALEGRIA_PROD_AUTH_MIGRATION_ROLE:migrator,ALEGRIA_PROD_AUTH_ORIGIN:intranet,ALEGRIA_PROD_AUTH_CLIENT_ORIGINS:mobile,ALEGRIA_PROD_AUTH_ISSUER:issuer});
    checkpoint('recovery_rotated_files_staged');
    for (const role of roles) await c.query(`ALTER ROLE ${ident(role)} LOGIN`);
    await state(c,true);
  });
  checkpoint('recovery_login_only_committed');
  for(const [role,password] of [[runtime,appPass],[migrator,migratePass]]) {
    const client=new Client({connectionString:dsn(role,password),connectionTimeoutMillis:10000,statement_timeout:12000});
    try {
      await client.connect(); await verify(client,role);
      if(role===migrator) {
        await client.query('BEGIN');
        await client.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${ident(runtime)}`);
        await client.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${ident(runtime)}`);
        exact((await client.query('COMMIT')).command==='COMMIT');
      }
    } finally {await client.end().catch(()=>undefined);}
  }
  checkpoint('recovery_default_privileges_committed');
  envFile('.roles-committed',{result:'alegria-newprod-roles-v1'});
  console.log('Scoped production database roles authenticated with provider-rotated credentials. Managed Auth schema unchanged.');
}
main().catch((error)=>{
  const code=/^[A-Z0-9]{5}$/.test(error?.code ?? '') ? error.code : 'unavailable';
  if (code!=='unavailable') { try { envFile('.recovery-sqlstate',{sqlstate:code}); } catch {} }
  console.error(`Scoped production role recovery stopped at ${stage}, SQLSTATE ${code}. Reconcile read-only before retry.`);
  process.exitCode=1;
});
