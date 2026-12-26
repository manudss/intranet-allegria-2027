import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
const key=process.env.NEON_MANAGED_PREPROD_API_KEY;
const root='https://console.neon.tech/api/v2/projects/snowy-voice-57938263';
const branch='br-shy-tooth-bhi2mm60',endpoint='ep-falling-boat-bhax47ko',db='allegria_auth_preprod',owner=db+'_owner';
const host=endpoint+'.c-10.eu-central-1.aws.neon.tech';
const exactIssuer=`https://${endpoint}.neonauth.c-10.eu-central-1.aws.neon.tech/${db}/auth`;
const exactEmail='recette-op-2612-x71q@test.alegria2027.fr';
const path='/branches/'+branch+'/auth';
const marker=JSON.parse(readFileSync(new URL('./managed-operator-receipt.json',import.meta.url),'utf8'));
async function api(method,p,body) {
  const r=await fetch(root+p,{method,redirect:'error',signal:AbortSignal.timeout(10000),headers:{authorization:`Bearer ${key}`,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  assert(r.ok,`${method} operator API returned HTTP ${r.status}`);
  const text=await r.text();return text?JSON.parse(text):{};
}
async function run(){
  assert(key&&marker.fictional_email===exactEmail&&marker.issuer===exactIssuer&&/^[a-f0-9]{64}$/.test(marker.verified_subject_sha256));
  const [project,auth]=await Promise.all([api('GET',''),api('GET',path)]);
  assert(project.project.name==='alegria-ovh-preproduction-auth'&&auth.base_url===exactIssuer&&auth.branch_id===branch&&auth.auth_provider==='better_auth');
  const q=new URLSearchParams({branch_id:branch,endpoint_id:endpoint,database_name:db,role_name:owner,pooled:'false'});
  const url=new URL((await api('GET','/connection_uri?'+q)).uri);
  assert(url.protocol==='postgresql:'&&url.hostname===host&&url.pathname==='/'+db&&url.username===owner&&url.password);
  const read=()=>{
    const input=`BEGIN READ ONLY; SELECT id, email, "emailVerified", role FROM neon_auth."user" WHERE email='${exactEmail}' AND
      current_database()='${db}' AND current_setting('neon.branch_id',true)='${branch}' AND current_setting('neon.endpoint_id',true)='${endpoint}'; ROLLBACK;`;
    const r=spawnSync('psql',['-XAtq','-v','ON_ERROR_STOP=1'],{encoding:'utf8',input,timeout:18000,env:{PATH:process.env.PATH,HOME:process.env.HOME,
      PGHOST:host,PGUSER:owner,PGDATABASE:db,PGPASSWORD:decodeURIComponent(url.password),PGSSLMODE:'verify-full',PGSSLROOTCERT:'/etc/ssl/certs/ca-certificates.crt',PGCONNECT_TIMEOUT:'8'}});
    assert(r.status===0,'restricted catalog read unavailable');
    const rows=r.stdout.trim().split('\n');assert(rows.length===1,'wrong operator count');
    const [id,email,verified,role]=rows[0].split('|');
    assert(/^[A-Za-z0-9_-]{10,128}$/.test(id)&&email===exactEmail&&verified==='t'&&createHash('sha256').update(id).digest('hex')===marker.verified_subject_sha256,'operator subject mismatch');
    return {id,role};
  };
  const checked=read();assert(checked.role==='admin'||checked.role==='user','prior provider privilege is not expected');
  if(checked.role==='admin') await api('PUT',path+'/users/'+encodeURIComponent(checked.id)+'/role',{roles:['user']});
  assert(read().role==='user','provider role readback unmatched');
  console.log('Exact throwaway operator is user, with no temporary provider admin privilege. No application or fixture roles changed.');
}
run().catch(e=>{console.error('Operator demotion stopped. Read back state before retry. '+(/^[A-Za-z0-9 ;]+$/.test(e.message)?e.message:''));process.exitCode=1;});
