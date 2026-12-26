import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const key=process.env.NEON_MANAGED_PREPROD_API_KEY;
const endpoint='ep-falling-boat-bhax47ko', db='allegria_auth_preprod', owner=db+'_owner', branch='br-shy-tooth-bhi2mm60';
const host=endpoint+'.c-10.eu-central-1.aws.neon.tech';
const issuer=`https://${endpoint}.neonauth.c-10.eu-central-1.aws.neon.tech/${db}/auth`;
const apiRoot='https://console.neon.tech/api/v2/projects/snowy-voice-57938263';
const authPath='/branches/'+branch+'/auth';
const digest=s=>createHash('sha256').update(s).digest('hex');
const pinned=JSON.parse(readFileSync(new URL('./managed-retire-fixtures.json',import.meta.url),'utf8'));
const expected=['controle.mailpit.2612-n47t@test.alegria2027.fr','pilot-seed-2612-m84r@test.alegria2027.fr','recette-op-2612-x71q@test.alegria2027.fr'];

async function api(method,path,body) {
  const r=await fetch(apiRoot+path,{method,redirect:'error',signal:AbortSignal.timeout(12000),headers:{authorization:`Bearer ${key}`,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  assert(r.ok,`${method} returned HTTP ${r.status}`);
  const data=await r.text();return data?JSON.parse(data):{};
}
async function run() {
  assert(key&&Object.keys(pinned.exactTemporary).sort().join()===expected.join());
  const p=await api('GET','');const a=await api('GET',authPath);
  assert(p.project.id==='snowy-voice-57938263'&&p.project.name==='alegria-ovh-preproduction-auth'&&a.base_url===issuer&&a.branch_id===branch&&a.auth_provider==='better_auth');
  const args=new URLSearchParams({branch_id:branch,endpoint_id:endpoint,database_name:db,role_name:owner,pooled:'false'});
  const dsn=new URL((await api('GET','/connection_uri?'+args)).uri);
  assert(dsn.protocol==='postgresql:'&&dsn.hostname===host&&dsn.pathname==='/'+db&&dsn.username===owner&&dsn.password);
  function read(sql) {
    const input=`BEGIN READ ONLY; ${sql}; ROLLBACK;`;
    const r=spawnSync('psql',['-XAtq','-v','ON_ERROR_STOP=1'],{input,encoding:'utf8',timeout:18000,env:{PATH:process.env.PATH,HOME:process.env.HOME,
      PGHOST:host,PGUSER:owner,PGDATABASE:db,PGPASSWORD:decodeURIComponent(dsn.password),PGSSLMODE:'verify-full',PGSSLROOTCERT:'/etc/ssl/certs/ca-certificates.crt',PGCONNECT_TIMEOUT:'8'}});
    assert(r.status===0,'isolated read unavailable');return JSON.parse(r.stdout.trim());
  }
  function checkSeed() {
    const r=read(`SELECT json_build_object('db',current_database(),'branch',current_setting('neon.branch_id',true),
      'endpoint',current_setting('neon.endpoint_id',true),'count',count(*),'pairs',string_agg(n.email || E'\\t' || n.id || E'\\n','' ORDER BY n.email COLLATE "C"))
      FROM public.ovh_managed_demo_accounts d JOIN neon_auth."user" n ON n.id=d.subject AND n.email=d.email
      JOIN public.users u ON u.id=d.user_id AND u.neon_auth_id=d.subject AND u.email=d.email
      WHERE n."emailVerified" IS TRUE AND n.role='user'`);
    assert(r.db===db&&r.branch===branch&&r.endpoint===endpoint&&r.count===140&&digest(r.pairs)===pinned.seedPairsSha256,'exact fictional seed changed');
  }
  function lookup(email) {
    assert(expected.includes(email));
    const r=read(`SELECT coalesce(json_agg(q),'[]'::json) FROM (
      SELECT n.id,n.role,n."emailVerified" AS verified,
        EXISTS(SELECT 1 FROM public.users u WHERE u.email=n.email OR u.neon_auth_id=n.id) AS bound,
        EXISTS(SELECT 1 FROM public.ovh_test_signup_bindings b WHERE b.email=n.email) AS signup
        FROM neon_auth."user" n WHERE n.email='${email}' AND current_database()='${db}' AND
        current_setting('neon.branch_id',true)='${branch}' AND current_setting('neon.endpoint_id',true)='${endpoint}'
    ) q`);
    assert(r.length<=1,'non-unique temporary user');if(!r.length)return null;
    const n=r[0];assert(/^[A-Za-z0-9_-]{10,128}$/.test(n.id)&&n.verified===true&&n.bound===false&&n.signup===false&&
      digest(n.id)===pinned.exactTemporary[email].subject_sha256,'temporary subject identity or scope changed');return n;
  }
  checkSeed();
  for(const email of expected) { const n=lookup(email); if(n)assert(n.role===pinned.exactTemporary[email].role,'temporary subject role changed'); }
  for(const email of [...expected].reverse()) {
    const n=lookup(email);
    if(!n) continue;
    assert(n.role===pinned.exactTemporary[email].role,'temporary subject was replaced');
    const path=authPath+'/users/'+encodeURIComponent(n.id);
    await api('DELETE',path);
    assert(lookup(email)===null,'temporary user still found after deletion');
    console.log('One expressly pinned, unbound throwaway provider user removed and absence verified.');
  }
  checkSeed();
  console.log(JSON.stringify({exactTemporaryProviderUsersAbsent:3,exactManagedFixturesPreserved:140,applicationRowsChanged:false}));
}
run().catch(e=>{ const safe=new Set(['exact fictional seed changed','isolated read unavailable','non-unique temporary user','temporary subject identity or scope changed','temporary subject role changed','temporary subject was replaced','temporary user still found after deletion']); console.error('Temporary auth cleanup stopped; reconcile before retry. '+(safe.has(e.message)||/^(GET|DELETE) returned HTTP \d{3}$/.test(e.message)?e.message:''));process.exitCode=1;});
