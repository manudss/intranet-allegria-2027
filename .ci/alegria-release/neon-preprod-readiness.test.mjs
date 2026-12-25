import {test} from 'node:test';
import assert from 'node:assert/strict';
import {verifyPreprod} from './neon-preprod-readiness.mjs';
const branch='br-preproduction-fictional';
const endpoint='ep-fictional';
const database='test_auth_preprod';
const project='fictional-project';
const env={NEON_API_KEY:'dummy-fixture-key',NEON_PROJECT_ID:project,PREPROD_NEON_BRANCH_ID:branch,PREPROD_NEON_ENDPOINT_ID:endpoint,
  PREPROD_NEON_DATABASE:database,PROD_NEON_BRANCH_ID:'br-production-fixture',NEON_PREVIEW_TEMPLATE_BRANCH_ID:'br-preview-fixture'};
const payloads=[{branch:{id:branch,project_id:project,name:'preproduction'}},
  {endpoints:[{id:endpoint,branch_id:branch,type:'read_write'}]}, {databases:[{name:database,branch_id:branch}]},
  {auth_provider:'better_auth',branch_id:branch,db_name:database,base_url:`https://${endpoint}.neonauth.c-2.eu-central-1.aws.neon.tech/${database}/auth`}];
const root=`https://console.neon.tech/api/v2/projects/${project}/branches/${branch}`;
function run(input=env, outputs=payloads, failed=-1, calls=[]) {
  return verifyPreprod(input,(url,opts)=>{
    const i=calls.length; calls.push(url);
    assert.equal(url,root+['','/endpoints','/databases','/auth'][i]);
    assert.equal(opts.method,'GET'); assert.equal(opts.redirect,'error'); assert.equal(opts.headers.Authorization,'Bearer dummy-fixture-key');
    return new Response(JSON.stringify(outputs[i]),{status:i===failed?404:200});
  });
}
function alter(i, x){return payloads.map((p,idx)=>idx===i?{...p,...x}:p);}
test('read-only API binds Better Auth to the same preprod branch, compute, and DB',async()=>{
  const calls=[]; assert.match(await run(env,payloads,-1,calls),/verified/); assert.equal(calls.length,4);
});
test('never call Neon with a prod branch, preview branch, default DB or incomplete key',async()=>{
  for (const replace of [{PREPROD_NEON_BRANCH_ID:env.PROD_NEON_BRANCH_ID},{PREPROD_NEON_BRANCH_ID:env.NEON_PREVIEW_TEMPLATE_BRANCH_ID},
    {PREPROD_NEON_DATABASE:'neondb'},{NEON_API_KEY:''}]) {
    const calls=[]; await assert.rejects(run({...env,...replace},payloads,-1,calls),/invalid protected target/); assert.deepEqual(calls,[]);
  }
});
test('reject wrong project/role, default issuer, fake Neon host, unrelated or absent integration',async()=>{
  await assert.rejects(run(env,alter(0,{branch:{...payloads[0].branch,project_id:'unrelated'}})),/branch identity/);
  await assert.rejects(run(env,alter(1,{endpoints:[{id:endpoint,branch_id:branch,type:'read_only'}]})),/compute identity/);
  await assert.rejects(run(env,alter(3,{db_name:'neondb'})),/unexpected Auth integration/);
  await assert.rejects(run(env,alter(3,{branch_id:env.PROD_NEON_BRANCH_ID})),/unexpected Auth integration/);
  await assert.rejects(run(env,alter(3,{base_url:payloads[3].base_url.replace('.neon.tech','.neon.tech.example.test')})),/issuer mismatches/);
  await assert.rejects(run(env,alter(3,{base_url:payloads[3].base_url.replace(database,'neondb')})),/issuer mismatches/);
  await assert.rejects(run(env,payloads,3),/not active.readable/);
});

test('a plan can prove key/read scope with Auth off; authorization errors still stop it',async()=>{
  const paths=[];
  const provider=(status)=>async(url,opts)=>{
    assert.equal(opts.method,'GET'); paths.push(url);
    const i=['','/endpoints','/databases','/roles','/auth'].indexOf(url.slice(root.length));
    const bodies=[...payloads.slice(0,3),{roles:[{branch_id:branch,name:'fixture_owner'}]},{}];
    return new Response(JSON.stringify(bodies[i]),{status:i===4?status:200});
  };
  assert.match(await verifyPreprod(env,provider(404),{planOnly:true}),/key verified.*Auth returned 404.*No writes/);
  assert.equal(paths.length,5);
  assert.equal(paths[3],root+'/roles');
  await assert.rejects(verifyPreprod(env,provider(403),{planOnly:true}),/Auth is not active.readable/);
});
