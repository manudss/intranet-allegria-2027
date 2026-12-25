'use strict';
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {test}=require('node:test');
const {inputs,inspect}=require('./check-database-readonly.cjs');
const base={OVH_AUTH_TARGET_BRANCH:'br-sample',OVH_AUTH_TARGET_ENDPOINT:'ep-sample',OVH_AUTH_TARGET_DATABASE:'sample_db',
  OVH_AUTH_TARGET_ORIGIN:'https://sample.invalid',OVH_AUTH_TARGET_RUNTIME_ROLE:'example_runner',OVH_AUTH_TARGET_MIGRATION_ROLE:'example_migration',
  OVH_AUTH_TARGET_CAPTURE_DOMAIN:'mail.invalid',NEON_AUTH_APP_ORIGIN:'https://sample.invalid',NEON_AUTH_BASE_URL:'https://ep-sample.neonauth.zone.region.neon.tech/sample_db/auth',
  ALEGRIA_PREPROD_STRICT_DB:'true',NEON_AUTH_DURABLE_CANARY:'true',DATABASE_URL:'postgresql://example_runner:fictional@ep-sample-pooler.zone.region.neon.tech/sample_db?sslmode=verify-full'};
const migration={...base,NEON_AUTH_SEED_TARGET:'durable-ovh-preprod',DATABASE_URL_DIRECT:'postgresql://example_migration:fictional@ep-sample.zone.region.neon.tech/sample_db?sslmode=verify-full'};
const ledger=[{name:'First',timestamp:'1'},{name:'Last',timestamp:'2'}];
const expected=createHash('sha256').update(JSON.stringify(ledger)).digest('hex');
function fixture(t, problem) {
  return {events:[],connection:{stream:{encrypted:true,authorized:problem!=='tls'}},async connect(){this.events.push('connected');},async query(sql){
    this.events.push(sql);
    if (sql.startsWith('BEGIN') || sql==='ROLLBACK') return {};
    if (sql.includes('current_database()')) return {rows:[{db:t.database,login_role:t.role,active_role:t.role,branch:problem==='branch'?'br-other':t.branch,endpoint:t.endpoint}]};
    if (sql.includes('FROM public.ovh_neon_auth_durable_target')) return {rows:[{purpose:'fictional-ovh-auth-durable-preprod',issuer:t.issuer,origin:t.origin,capture_domain:t.captureDomain,
      runtime_role:problem==='marker'?'wrong_role':t.runtimeRole}]};
    if (sql.includes('FROM pg_catalog')) return {rows:problem==='nonempty'?[1]:[]};
    if (sql.includes('FROM public.migrations')) return {rows:problem==='wrongledger'?[]:ledger};
    throw Error('unexpected query');
  }};
}
test('runtime never receives the direct or open signup environment, and expects full TLS',()=>{
  assert.equal(inputs(base,'runtime').role,'example_runner');
  assert.throws(()=>inputs(migration,'runtime'));
  assert.throws(()=>inputs({...base,NEON_AUTH_OVH_TEST_SIGNUP:'capture-only'},'runtime'));
  assert.throws(()=>inputs({...base,DATABASE_URL:base.DATABASE_URL.replace('verify-full','require')},'runtime'));
  assert.throws(()=>inputs({...migration,DATABASE_URL_DIRECT:base.DATABASE_URL},'before-migration'));
});
test('pre- and post-migration checks execute exclusively on read-only transaction and require exact ledger',async()=>{
  for (const mode of ['runtime','before-migration','after-migration']) {
    const t=inputs(mode==='runtime'?base:migration,mode), f=fixture(t);
    const out=await inspect(f,t,mode,expected);
    assert.equal(f.events[1],'BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY'); assert.equal(f.events.at(-1),'ROLLBACK');
    if (mode==='after-migration') assert.equal(out.ledgerSha256,expected);
  }
  const t=inputs(migration,'before-migration');
  for (const problem of ['branch','tls','marker','nonempty','wrongledger']) {
    const f=fixture(t,problem);
    await assert.rejects(inspect(f,t,problem==='wrongledger'?'after-migration':'before-migration',expected));
    assert.equal(f.events.at(-1),'ROLLBACK');
  }
});
