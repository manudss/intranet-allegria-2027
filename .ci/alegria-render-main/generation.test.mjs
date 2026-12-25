import test from 'node:test';
import assert from 'node:assert/strict';
import { cutoverGate, databaseGate } from './generation.mjs';
const sha = x => x.repeat(40);
const digest = x => `sha256:${x.repeat(64)}`;
const target = { project:'test-grove-a12bcd', branch:'br-fresh-a12bcd', endpoint:'ep-fresh-a12bcd', baseline:'br-empty-a12bcd', baselineEndpoint:'ep-empty-a12bcd',
  database:'allegria_render_test', source:sha('b'), lease:22, intent:104, purpose:'alegria-render-test-main/v1',
  migrationRole:'alrt_migrate_001',runtimeRole:'alrt_runtime_001',protectedProjects:['noisy-wind-48690750'],
  retainedBranches:['br-retained-1234'],retainedEndpoints:['ep-retained-1234'] };
const before = { phase:'before-migration',target, observed:{...target, endpointBranch:target.branch,readWrite:true,dedicatedProject:true,
  freshGeneration:true,auth:'off',mailRoute:'none',attachedServices:0},
  direct:{ database:target.database, branch:target.branch, endpoint:target.endpoint, login:target.migrationRole, effectiveRole:target.migrationRole,
    tlsVerified:true,pooled:false,readWrite:true,runtimeCanMigrate:false,runtimeCanChangeMarker:false,superuser:false,
    canCreateDatabase:false,canCreateRole:false }, marker:{...target,count:1,writableByApp:false,ownerIndependent:true},
  inventory:{unexpectedSchemas:[],unexpectedDataRelations:[],authSchemas:[],seedMarker:null,aclChecked:true,inventoryComplete:true,userRelations:[],migrationIds:[],referenceRowsFingerprint:null},
  proof:{lockHeld:true,lease:target.lease,intent:target.intent,currentMain:target.source,seedNeverStarted:true,migrationNeverStarted:true,
    seedProfile:'medium-fictional-no-auth',externalMail:false,legacyPreviewMode:false,fixtureIssuer:false,truncate:false,liveOrRetainedBranch:false} };
const after = { ...before,phase:'before-seed',
  inventory:{...before.inventory,userRelations:['public.users','public.health_follow_groups'],migrationIds:['AppMigration'],migrationManifest:digest('a'),schemaFingerprint:digest('b'),referenceRowsFingerprint:digest('f')},
  proof:{...before.proof,migrationNeverStarted:false,expectedMigrationManifest:digest('a'),expectedSchemaFingerprint:digest('b'),expectedReferenceRowsFingerprint:digest('f')} };
const change = (input,part,extra) => ({...input,[part]:{...input[part],...extra}});

test('plan schema then one offline seed only, on the exact unused generation',()=>{
  assert.equal(databaseGate(before),'plan-migrate-fresh-database');
  assert.equal(databaseGate(after),'plan-seed-empty-schema');
  assert.equal(databaseGate({...before,phase:'before-seed'}),'deny-migration-receipt');
  assert.equal(databaseGate({...after,phase:'before-migration'}),'deny-not-empty');
  assert.equal(databaseGate({...before,marker:null}),'deny-missing-evidence');
});

test('refuse protected, baseline, retained, existing Auth, attached service, pooled, untrusted TLS and privileged roles',()=>{
  for(const [part,extra,expected] of [
    ['target',{project:'noisy-wind-48690750'},'deny-target'], ['target',{protectedProjects:[]},'deny-target'],
    ['target',{branch:target.baseline},'deny-target'], ['target',{endpoint:target.baselineEndpoint},'deny-target'], ['target',{retainedBranches:[target.branch]},'deny-target'],
    ['target',{retainedEndpoints:[target.endpoint]},'deny-target'], ['target',{runtimeRole:target.migrationRole},'deny-target'],
    ['observed',{endpointBranch:target.baseline},'deny-control-plane'], ['observed',{dedicatedProject:false},'deny-control-plane'],
    ['observed',{auth:'enabled'},'deny-control-plane'], ['observed',{attachedServices:1},'deny-control-plane'],
    ['observed',{mailRoute:'shared'},'deny-control-plane'], ['direct',{pooled:true},'deny-database-binding'],
    ['direct',{tlsVerified:false},'deny-database-binding'], ['direct',{branch:target.baseline},'deny-database-binding'], ['direct',{login:target.runtimeRole},'deny-database-binding'],
    ['direct',{runtimeCanChangeMarker:true},'deny-database-binding'], ['direct',{superuser:true},'deny-database-binding'],
    ['marker',{ownerIndependent:false},'deny-marker'], ['marker',{source:sha('a')},'deny-marker'],
  ]) assert.equal(databaseGate(change(before,part,extra)),expected);
});

test('a stale source, inventory mismatch, partial seed or any outbound identity mode stops',()=>{
  for(const [part,extra,expected] of [
    ['proof',{currentMain:sha('c')},'deny-intent'], ['proof',{lease:10},'deny-intent'],
    ['proof',{seedNeverStarted:false},'deny-intent'], ['proof',{externalMail:true},'deny-intent'],
    ['proof',{legacyPreviewMode:true},'deny-intent'], ['proof',{fixtureIssuer:true},'deny-intent'], ['proof',{truncate:true},'deny-intent'],
    ['inventory',{unexpectedDataRelations:['users']},'deny-existing-data'], ['inventory',{seedMarker:digest('e')},'deny-existing-data'],
    ['inventory',{authSchemas:['neon_auth']},'deny-existing-data'], ['inventory',{inventoryComplete:false},'deny-existing-data'],
    ['inventory',{migrationManifest:digest('e')},'deny-migration-receipt'], ['inventory',{schemaFingerprint:digest('e')},'deny-migration-receipt'],
    ['inventory',{referenceRowsFingerprint:digest('a')},'deny-migration-receipt'], ['inventory',{referenceRowsFingerprint:null},'deny-migration-receipt']
  ]) assert.equal(databaseGate(change(after,part,extra)),expected);
});
const candidate = {...target,service:'srv-test-123456',origin:'https://alrt-test.onrender.com',marker:digest('c'),
  image:`ghcr.io/manudss/intranet-allegria-2027-render-main-test@${digest('a')}`};
const active = {...candidate, source:sha('a'),branch:'br-active-1234',endpoint:'ep-active-1234',lease:21,intent:103,marker:digest('d')};
const isolate = {exclusiveWriter:true,autoDeploy:false,configurationRolloutDrainsOldPair:true,preTrafficHealthBindsMarker:true,
  fixedTestTarget:true, project:candidate.project, service:candidate.service, origin:candidate.origin};
const reserve = {phase:'reserve',candidate,isolation:isolate,
  journal:{version:11,active,pending:null},live:{main:candidate.source,observedJournalVersion:11,lease:candidate.lease,lockHeld:true,
    candidateDescendsFromActive:true,operation:'none',service:candidate.service,origin:candidate.origin,serving:active},
  readback:{...candidate,seedCompleted:true,auth:'off'} };
const dispatch = {...reserve,phase:'dispatch',journal:{...reserve.journal,version:12,pending:{...candidate,state:'reserved'}},
  live:{...reserve.live,observedJournalVersion:12,writeNeverAttempted:true}};
const observe = {...reserve,phase:'observe',journal:{...reserve.journal,version:13,pending:{...candidate,state:'dispatched',operation:'deploy-abc123'}},
  live:{...reserve.live,observedJournalVersion:13,operation:'deploy-abc123',serving:candidate},
  readback:{...reserve.readback,operation:'deploy-abc123',result:'success',health:'ready',retainedPrevious:true}};

test('durable intent before one write, exact operation and exact active pair before recording',()=>{
  assert.equal(cutoverGate(reserve),'plan-cas-intent-before-provider-write');
  assert.equal(cutoverGate(dispatch),'plan-cas-dispatch-started-before-one-cutover');
  assert.equal(cutoverGate(observe),'plan-cas-record-live-retain-previous');
  assert.equal(cutoverGate(change(observe,'readback',{result:'pending'})),'wait-read-only');
  assert.equal(cutoverGate(change(observe,'live',{main:sha('c')})),'plan-cas-record-live-retain-previous');
  assert.equal(cutoverGate({...reserve,journal:{...reserve.journal,active:null},live:{...reserve.live,serving:null}}),'plan-cas-intent-before-provider-write');
});

test('never dispatch superseded or unfenced work; no switch on tag, mutable configuration, or divergent history',()=>{
  assert.equal(cutoverGate(change(reserve,'live',{main:sha('c')})),'superseded');
  assert.equal(cutoverGate(change(dispatch,'live',{main:sha('c')})),'plan-cas-abandon-unattempted-intent');
  for(const [part,extra,expected] of [
    ['live',{lockHeld:false},'freeze-no-fencing'], ['live',{observedJournalVersion:10},'freeze-no-fencing'],
    ['isolation',{configurationRolloutDrainsOldPair:false},'freeze-no-fencing'],
    ['isolation',{preTrafficHealthBindsMarker:false},'freeze-no-fencing'], ['isolation',{autoDeploy:true},'freeze-no-fencing'],
    ['isolation',{service:'srv-other-1234'},'freeze-no-fencing'],
    ['live',{candidateDescendsFromActive:false},'freeze-unsafe-replacement'],
    ['live',{serving:{...active,marker:candidate.marker}},'freeze-provider-drift'],
    ['candidate',{image:'ghcr.io/manudss/intranet-allegria-2027-render-main-test:latest'},'freeze-invalid-release'],
    ['candidate',{endpoint:active.endpoint},'freeze-unsafe-replacement'],
    ['journal',{pending:{...candidate,state:'reserved'}},'freeze-provider-drift'],
    ['readback',{seedCompleted:false},'freeze-no-candidate-proof'],
  ]) assert.equal(cutoverGate(change(reserve,part,extra)),expected);
});

test('unknown dispatch or post-health mismatch freezes without replay or automatic rollback',()=>{
  assert.equal(cutoverGate(change(dispatch,'journal',{pending:{...candidate,state:'dispatch-started'}})),'freeze-no-replay');
  assert.equal(cutoverGate(change(dispatch,'live',{writeNeverAttempted:false})),'freeze-no-replay');
  assert.equal(cutoverGate(change(observe,'readback',{operation:'deploy-other'})),'freeze-no-replay');
  assert.equal(cutoverGate(change(observe,'readback',{marker:active.marker})),'freeze-no-replay');
  assert.equal(cutoverGate(change(observe,'readback',{health:'wrong-db'})),'freeze-health-or-provider-mismatch');
  assert.equal(cutoverGate(change(observe,'readback',{result:'failed'})),'freeze-health-or-provider-mismatch');
  assert.equal(cutoverGate(change(observe,'readback',{retainedPrevious:false})),'freeze-health-or-provider-mismatch');
});
