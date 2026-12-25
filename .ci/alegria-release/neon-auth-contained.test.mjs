import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runContained } from './neon-auth-contained.mjs';
const now=Date.parse('2026-12-25T15:00:00Z');
const sha='a'.repeat(40), branch='br-fixture-test', endpoint='ep-fixture-test', project='fixture-project', db='allegria_auth_preprod';
const pre=`/projects/${project}/branches/${branch}`;
const auth=pre+'/auth';
const env={GITHUB_REPOSITORY:'manudss/intranet-allegria-2027',GITHUB_REF:'refs/heads/main',GITHUB_SHA:sha,GITHUB_WORKFLOW_SHA:sha,
  GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_RUN_ATTEMPT:'1',NEON_API_KEY:'not-a-key',NEON_PROJECT_ID:project,
  PREPROD_NEON_BRANCH_ID:branch,PREPROD_NEON_ENDPOINT_ID:endpoint,PREPROD_NEON_DATABASE:db,PROD_NEON_BRANCH_ID:'br-fixture-prod',
  NEON_PREVIEW_TEMPLATE_BRANCH_ID:'br-fixture-template',APPROVED_PLAN_RUN_ID:'12345',PLAN_RUN_ID:'12345',CONSOLE_PROOF_UTC:'2026-12-25T14:59:30Z',
  ARM_ACTION:'dedicated-preprod-auth-v1',CLAIMED_ATTEMPT:'yes'};
const instance={auth_provider:'better_auth',auth_provider_project_id:'integration-fixture-uuid',branch_id:branch,db_name:db,
  created_at:'2026-12-25T15:00:00Z',base_url:`https://${endpoint}.neonauth.c-2.eu-central-1.aws.neon.tech/${db}/auth`};
const success={ '/allow_localhost':{allow_localhost:false},'/email_and_password':{enabled:false,disable_sign_up:true,
    send_verification_email_on_sign_up:false,send_verification_email_on_sign_in:false},
  '/plugins':{magic_link:{enabled:false,disable_sign_up:true}},'/domains':{domains:[]},'/webhooks':{enabled:false}};
function fixture({active=false,wrongDb=false,lostPost=false,failPatch=false,replace=false,unexpectedOAuth=false,badReadback=false,refuseDelete=false}={}){
  let provider={...instance};let oauth=[{id:'google',type:'shared'}];let writes=[];
  const transport=async(method,url,body,statuses)=>{
    assert.ok(url===pre || url.startsWith(pre+'/'));
    if (method!=='GET') writes.push([method,url,body]);
    if (url===pre) return {status:200,data:{branch:{id:branch,project_id:project,name:'preproduction',default:false}}};
    if (url===pre+'/endpoints') return {status:200,data:{endpoints:[{id:endpoint,branch_id:branch,type:'read_write'}]}};
    if (url===pre+'/databases') return {status:200,data:{databases:['neondb',wrongDb?'wrong':db].map(name=>({name,branch_id:branch}))}};
    if (url===auth && method==='GET') {assert.ok(statuses.includes(active?200:404));return {status:active?200:404,data:active?provider:{}};}
    if (url===auth && method==='POST') {active=true;if(lostPost)throw Error('Timeout');return {status:201,data:provider};}
    if (url===auth && method==='DELETE') {if(refuseDelete)throw Error('Timeout');active=false;return {status:200,data:{}};}
    if (url===auth+'/oauth_providers/google' && method==='DELETE'){oauth=[];return {status:200,data:{}};}
    if (method==='PATCH'){
      if (replace) {provider={...provider,auth_provider_project_id:'other-integration-fixture'};throw Error('Changed');}
      if (failPatch) throw Error('Patch failed'); return {status:200,data:{}};
    }
    const suffix=url.slice(auth.length);
    if(suffix==='/oauth_providers')return {status:200,data:{providers:unexpectedOAuth?[{id:'google',type:'standard'}]:oauth}};
    if(badReadback&&suffix==='/webhooks')return {status:200,data:{enabled:true}};
    assert.ok(success[suffix]); return {status:200,data:success[suffix]};
  };
  return {transport,writes,active:()=>active};
}
const withFixture=(f,e=env)=>runContained(e,f.transport,()=>now);

test('publishing the workflow does not arm it; only manual guarded invocation uses the existing key',()=>{
  const workflow=readFileSync(new URL('../../.github/workflows/neon-auth-contained.yml',import.meta.url),'utf8');
  assert.match(workflow,/on:\n  workflow_dispatch:/);
  assert.doesNotMatch(workflow,/^  (push|workflow_run|pull_request):/m);
  assert.match(workflow,/environment: preproduction/);
  assert.match(workflow,/\.workflow_id==465832883 and \.run_attempt==1/);
  assert.match(workflow,/now-proof<=300/);
  assert.match(workflow,/OVH_PREPROD_AUTH_MANUAL_ARM/);
  assert.match(workflow,/\.total_count==0/);
  assert.match(workflow,/name: alegria-neon-auth-intent-/);
  assert.match(workflow,/steps\.claim\.outputs\.artifact-id/);
  assert.match(workflow,/\.workflow_run\.head_sha==\$sha/);
  assert.equal(workflow.match(/secrets\.NEON_API_KEY/g)?.length,1);
  assert.doesNotMatch(workflow,/smtp_password|PREPROD_SSH|packages: write|signup|email_provider\/test/i);
});
test('one allowlisted POST, immediate lockdown, remove only default shared Google, no customer identity or email API',async()=>{
  const f=fixture();assert.match(await withFixture(f),/^Auth contained/);
  assert.equal(f.active(),true);
  assert.deepEqual(f.writes,[['POST',auth,{auth_provider:'better_auth',database_name:db}],['PATCH',auth+'/allow_localhost',{allow_localhost:false}],
    ['PATCH',auth+'/email_and_password',{enabled:false,disable_sign_up:true,send_verification_email_on_sign_up:false,send_verification_email_on_sign_in:false}],
    ['PATCH',auth+'/plugins/magic-link',{enabled:false,disable_sign_up:true,expires_in:5}],['DELETE',auth+'/oauth_providers/google',undefined]]);
});
test('unarmed, stale, alternate source, repeated, inactive gate, excluded branch or wrong database refuse all writes',async()=>{
  for(const overrides of [{ARM_ACTION:''},{CONSOLE_PROOF_UTC:'2026-12-25T14:45:00Z'},{GITHUB_SHA:'b'.repeat(40)},{GITHUB_RUN_ATTEMPT:'2'},
    {CLAIMED_ATTEMPT:''},{PLAN_RUN_ID:'12346'},{PREPROD_NEON_BRANCH_ID:env.PROD_NEON_BRANCH_ID},{PREPROD_NEON_DATABASE:'neondb'}]){
    const f=fixture(); await assert.rejects(withFixture(f,{...env,...overrides}));assert.equal(f.writes.length,0);
  }
  for(const f of [fixture({wrongDb:true}),fixture({active:true})]){await assert.rejects(withFixture(f));assert.equal(f.writes.length,0);}
});
test('ambiguous POST and replaced auth refuse repeat or branch DELETE',async()=>{
  const f=fixture({lostPost:true});await assert.rejects(withFixture(f),/ambiguous/);assert.deepEqual(f.writes.map(x=>x[0]),['POST']);
  const g=fixture({replace:true});await assert.rejects(withFixture(g),/uncertain/);assert.deepEqual(g.writes.map(x=>x[0]),['POST','PATCH']);
});
test('failed lockdown of known integration stops non-destructively and never adopts a custom OAuth registration',async()=>{
  for(const mode of [{failPatch:true},{unexpectedOAuth:true},{badReadback:true}]){
    const f=fixture(mode);await assert.rejects(withFixture(f),/without data deletion/);
    assert.deepEqual(f.writes.at(-1),['DELETE',auth,{delete_data:false}]);
    if(mode.unexpectedOAuth)assert.equal(f.writes.some((x)=>x[1].endsWith('oauth_providers/google')),false);
    assert.equal(f.active(),false);
  }
  const f=fixture({failPatch:true,refuseDelete:true});await assert.rejects(withFixture(f),/uncertain/);
  assert.equal(f.writes.filter(x=>x[0]==='DELETE').length,1);assert.equal(f.active(),true);
});

test('deadline triggers only the acknowledged-instance stop and does not proceed with late further changes',async()=>{
  let time=now;
  const f=fixture();
  const slow=async(...args)=>{const p=await f.transport(...args);if(args[0]==='PATCH')time=now+80_000;return p;};
  await assert.rejects(runContained(env,slow,()=>time),/without data deletion/);
  assert.deepEqual(f.writes.map(([method,path])=>[method,path]),[['POST',auth],['PATCH',auth+'/allow_localhost'],['DELETE',auth]]);
});
