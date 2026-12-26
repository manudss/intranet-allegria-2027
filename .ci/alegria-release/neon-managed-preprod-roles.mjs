import assert from 'node:assert/strict';
import { createHash,createPublicKey,publicEncrypt,randomBytes,constants } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
const project='snowy-voice-57938263',branch='br-shy-tooth-bhi2mm60',endpoint='ep-falling-boat-bhax47ko';
const db='allegria_auth_preprod',owner=db+'_owner',migrate='alegria_auth_preprod_migrate',runtime='alegria_auth_preprod_api';
const suffix='.c-10.eu-central-1.aws.neon.tech';
const issuer=`https://${endpoint}.neonauth${suffix}/${db}/auth`,origin='https://test-intranet.alegria2027.fr',capture='test.alegria2027.fr';
const pubSha='2449488bb2b5e16d7b0b42f722f35060880cb8bf46f4c4c36eec2f8ff10f2639';
const key=process.env.NEON_MANAGED_PREPROD_API_KEY;
const root='https://console.neon.tech/api/v2/projects/'+project;
const get=async path=>{
  const r=await fetch(root+path,{redirect:'error',signal:AbortSignal.timeout(10000),headers:{authorization:`Bearer ${key}`}});
  assert(r.ok,'dedicated provider read failed'); return r.json();
};
function sql(host,user,password,command) {
  const x=spawnSync('psql',['-XAtq','-v','ON_ERROR_STOP=1'],{encoding:'utf8',input:command,timeout:23000,env:{PATH:process.env.PATH,
    HOME:process.env.HOME,PGHOST:host,PGPORT:'5432',PGUSER:user,PGDATABASE:db,PGPASSWORD:password,PGSSLMODE:'verify-full',
    PGSSLROOTCERT:'/etc/ssl/certs/ca-certificates.crt',PGCONNECT_TIMEOUT:'10'}});
  if(x.status!==0) {
    const categories=['permission denied','must have admin option','already exists','not empty','authentication failed','ECONNREFUSED'];
    throw new Error(categories.find(x0=>x.stderr?.includes(x0))??'protected SQL session failed');
  }
  return x.stdout.trim();
}
const marker='public.ovh_neon_auth_durable_target';
const ownerGate=`current_database()='${db}' AND current_user='${owner}' AND
  current_setting('neon.branch_id',true)='${branch}' AND current_setting('neon.endpoint_id',true)='${endpoint}'`;
async function provision() {
  assert(key&&process.env.RUNNER_TEMP,'protected runner absent');
  const bytes=readFileSync(new URL('./managed-neon-host-public.der',import.meta.url));
  assert(createHash('sha256').update(bytes).digest('hex')===pubSha,'wrong VPS transport public key');
  const pub=createPublicKey({key:bytes,format:'der',type:'spki'});
  assert(pub.asymmetricKeyType==='rsa'&&pub.asymmetricKeyDetails.modulusLength===3072,'wrong VPS transport key type');
  const target='/branches/'+branch;
  const [meta,b,d,a,e]=await Promise.all(['',target,target+'/databases',target+'/auth',target+'/endpoints'].map(get));
  assert(meta.project.name==='alegria-ovh-preproduction-auth' && b.branch.project_id===project && b.branch.id===branch && b.branch.parent_id==null &&
    d.databases.length===1 && d.databases[0].name===db && d.databases[0].owner_name===owner &&
    a.base_url===issuer && a.auth_provider==='better_auth' && e.endpoints.length===1 && e.endpoints[0].id===endpoint && e.endpoints[0].host===endpoint+suffix);
  const q=new URLSearchParams({branch_id:branch,endpoint_id:endpoint,database_name:db,role_name:owner,pooled:'false'});
  const url=new URL((await get('/connection_uri?'+q)).uri);
  assert(url.protocol==='postgresql:'&&url.hostname===endpoint+suffix&&url.pathname==='/'+db&&url.username===owner&&url.password);
  const ownerPassword=decodeURIComponent(url.password);
  const passM=randomBytes(24).toString('hex'),passR=randomBytes(24).toString('hex');
  const stamp=Math.floor(Date.now()/1000);
  const data=Buffer.from(`v1\t${project}\t${branch}\t${endpoint}\t${db}\t${stamp}\t${passM}\t${passR}`);
  const envelope=publicEncrypt({key:pub,padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256',oaepLabel:Buffer.from('alegria-managed-preprod-roles-v1')},data);
  const output=join(process.env.RUNNER_TEMP,'alegria-managed-role-envelope.b64');
  // Ciphertext only. If commit completion is uncertain, recover against existing roles instead of issuing new credentials.
  writeFileSync(output,envelope.toString('base64')+'\n',{mode:0o600,flag:'wx'});
  const shape=`SELECT (${ownerGate})::int, (SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'),
      (SELECT count(*) FROM pg_catalog.pg_roles WHERE rolname IN ('${migrate}','${runtime}'));`;
  assert(sql(url.hostname,owner,ownerPassword,`BEGIN READ ONLY;${shape}ROLLBACK;`)==='1|0|0','target roles or public schema are not empty; reconcile');
  console.log('Ciphertext prepared for the attested host only; applying dedicated transaction.');
  sql(url.hostname,owner,ownerPassword,`BEGIN;
    SELECT pg_advisory_xact_lock(17821,32);
    DO $check$ BEGIN IF (${ownerGate}) IS DISTINCT FROM TRUE OR EXISTS(
      SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public')
      OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname IN ('${migrate}','${runtime}')) THEN
      RAISE EXCEPTION 'not empty or pinned identity mismatch'; END IF; END $check$;
    CREATE ROLE ${migrate} LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${passM}';
    CREATE ROLE ${runtime} LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${passR}';
    GRANT CONNECT ON DATABASE ${db} TO ${migrate},${runtime};
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    GRANT USAGE,CREATE ON SCHEMA public TO ${migrate};
    GRANT USAGE ON SCHEMA public TO ${runtime};
    CREATE TABLE ${marker}(singleton boolean PRIMARY KEY CHECK(singleton),purpose text NOT NULL,issuer text NOT NULL,
      origin text NOT NULL,capture_domain text NOT NULL,runtime_role text NOT NULL);
    REVOKE ALL ON ${marker} FROM PUBLIC;
    INSERT INTO ${marker} VALUES(TRUE,'fictional-ovh-auth-durable-preprod','${issuer}','${origin}','${capture}','${runtime}');
    GRANT SELECT ON ${marker} TO ${migrate},${runtime};
    COMMIT;`);
  const check=(role,canDdl)=>`BEGIN READ ONLY;
    SELECT ((current_database()='${db}' AND current_user='${role}' AND session_user='${role}' AND
      current_setting('neon.branch_id',true)='${branch}' AND current_setting('neon.endpoint_id',true)='${endpoint}')::int),
      has_schema_privilege(current_user,'public','CREATE')=${canDdl},
      has_table_privilege(current_user,'${marker}','SELECT'), NOT has_table_privilege(current_user,'${marker}','INSERT,UPDATE,DELETE,TRUNCATE'),
      NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)),
      NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname<>current_user AND pg_has_role(current_user,oid,'MEMBER')),
      (SELECT count(*) FROM ${marker} WHERE singleton AND issuer='${issuer}' AND runtime_role='${runtime}');
    ROLLBACK;`;
  assert(sql(endpoint+suffix,migrate,passM,check(migrate,'TRUE'))==='1|t|t|t|t|t|1','migration scope not independently verified');
  assert(sql(endpoint+'-pooler'+suffix,runtime,passR,check(runtime,'FALSE'))==='1|t|t|t|t|t|1','runtime scope not independently verified');
  const receipt={environment:'managed-preprod',database:db,branch,endpoint,transportSha256:pubSha,ciphertextSha256:createHash('sha256').update(envelope).digest('hex'),
    source:process.env.GITHUB_SHA,run:process.env.GITHUB_RUN_ID,catalog:'marker-only',roles:'distinct-no-membership-no-elevated-attributes'};
  writeFileSync(join(process.env.RUNNER_TEMP,'alegria-managed-role-receipt.json'),JSON.stringify(receipt)+'\n',{mode:0o600,flag:'wx'});
  console.log('Two exact narrow roles and owner-protected marker committed and read back. No migrations, no seed, no VPS start.');
}
provision().catch(e=>{console.error('Dedicated role provision stopped. Reconcile and never re-run automatically. '+(/^[A-Za-z ;]+$/.test(e.message)?e.message:''));process.exitCode=1;});
