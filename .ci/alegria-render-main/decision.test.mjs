import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { decide } from './decision.mjs';
const a='a'.repeat(40),b='b'.repeat(40),d='sha256:'+'d'.repeat(64);
const input={
  run:{event:'push',ref:'refs/heads/main',repository:'manudss/intranet-allegria-2027',source:b,runtimeDigest:d,conclusion:'success'},
  live:{main:b,renderRevision:a,branch:'br-test-live',hasFreeBudget:true,lockHeld:true,serviceBoundToDedicatedTest:true},
  desired:{renderWorkspace:'test-workspace',renderService:'srv-test-generation',renderOrigin:'https://test-generation.onrender.com',neonProject:'test-neon-project',neonBaseline:'br-empty-baseline'},
  journal:{lastServed:a,unresolved:false},history:{from:a,to:b,descends:true},candidate:null,
};
input.observed={...input.desired,customDomains:0,free:true,imageBacked:true,autodeploy:false,scopedTestOnly:true,protectedProjectIds:['production','preproduction','shared-preview']};
const candidate={source:b,digest:d,project:input.desired.neonProject,branch:'br-new-generation',seedMarker:b,rolesDistinct:true,fictionalOnly:true,neonAuthPublication:'off'};
const change=(part,extra)=>({...input,[part]:{...input[part],...extra}});
test('no cloud workflow trigger, credentials or publication; every main push has an independent build',()=>{
  const yaml=readFileSync(new URL('../../.github/workflows/alegria-render-main-checks.yml',import.meta.url),'utf8');
  assert.match(yaml,/push:\n    branches: \[main\]/); assert.match(yaml,/pull_request:/);
  const smoke=readFileSync(new URL('./check-render-image.sh',import.meta.url),'utf8');
  assert.doesNotMatch(smoke,/docker exec -i "\$app"/);
  assert.match(smoke,/--memory 512m/);
  assert.match(smoke,/OOMKilled/);
  const app=smoke.split('app=$(docker run -d')[1].split('# Render health checks')[0];
  assert.match(app,/DATABASE_URL=postgresql:\/\/fixture_user:disposable_fixture@127\.0\.0\.1:5432\/neondb/);
  assert.match(app,/DB_SSL=false/);
  assert.doesNotMatch(app,/fixture_env|NEON_AUTH_|NODE_ENV=test/);
  assert.doesNotMatch(yaml,/workflow_dispatch|workflow_run|pull_request_target|secrets\.|packages: write|docker push|environment:|NEON_API_KEY|RENDER_API_KEY|fetch\(/);
});
test('exact source and target, only describes plans',()=>{
  assert.equal(decide(input),'plan-fresh-generation');
  assert.equal(decide({...input,candidate}),'plan-pinned-cutover-only');
  assert.equal(decide(change('run',{event:'pull_request'})),'reject-source');
  assert.equal(decide(change('run',{conclusion:'failure'})),'no-deploy-failed-ci');
  assert.equal(decide(change('live',{hasFreeBudget:false})),'no-free-capacity');
});
test('refuse legacy IDs, domain, paid plan, active auto deploy and matched but protected Neon project',()=>{
  for(const x of [{renderService:'srv-old-canonical'},{renderOrigin:'https://canonical.example'},{free:false},{autodeploy:true},{customDomains:1},{protectedProjectIds:[input.desired.neonProject]}]){
    assert.equal(decide(change('observed',x)),'reject-target');
  }
});
test('old or divergent cannot be served after a newer generation, including an abnormal head rollback',()=>{
  assert.equal(decide(change('live',{main:a})),'superseded');
  const older={...input,run:{...input.run,source:a},live:{...input.live,main:a,renderRevision:b},journal:{lastServed:b,unresolved:false},history:{from:b,to:a,descends:false}};
  assert.equal(decide(older),'reject-older-or-divergent');
  assert.equal(decide(change('history',{from:'e'.repeat(40)})),'reject-older-or-divergent');
});
test('unknown provider response or concurrent writer disallows even an intention',()=>{
  assert.equal(decide(change('journal',{unresolved:true})),'freeze-and-reconcile');
  assert.equal(decide(change('live',{lockHeld:false})),'freeze-and-reconcile');
  assert.equal(decide(change('live',{renderRevision:'e'.repeat(40)})),'freeze-and-reconcile');
});
test('candidate must be a new isolated seed, matching source and closed Auth',()=>{
  for(const x of [{source:a},{digest:'latest'},{branch:input.live.branch},{branch:input.desired.neonBaseline},{seedMarker:a},{neonAuthPublication:'enabled'},{rolesDistinct:false},{fictionalOnly:false}]){
    assert.equal(decide({...input,candidate:{...candidate,...x}}),'refuse-candidate');
  }
});
