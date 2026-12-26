import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
require('reflect-metadata');
require('ts-node').register({ skipProject: true, transpileOnly: true, compilerOptions: {
  module: 'Node16', moduleResolution: 'Node16', target: 'ES2022', experimentalDecorators: true, emitDecoratorMetadata: true,
} });
require('./ovh-seed-ts-paths.cjs')();
const base = '../apps/api/src/database/';
const { applyOvhDurableSql } = require(base+'apply-ovh-durable-sql.ts');
const { activateOvhSeededTestSignup } = require(base+'activate-ovh-seeded-test-signup.ts');
const { applyInitialOvhTestContents, initialPlanDigest, ledgerDigest, readMigrationLedger } = require(base+'seeds/ovh-initial-test-contents.ts');
const { applyOvhAdditiveMigrations, validateAdditivePlan } = require(base+'apply-ovh-additive-migrations.ts');
const { ovhDurableTarget } = require(base+'seeds/ovh-auth-durable-target.ts');
const { DataSource } = require('typeorm');
const { Client } = require('pg');
const sha = 'a'.repeat(40);
const baseline = [{name:'NeonMagicMailAttempt1792120000000',timestamp:'1792120000000'}];
const added = {name:'AddFixtureNote1792200000000', timestamp:'1792200000000'};
const approved = { source:sha, ledgerBefore:ledgerDigest(baseline), ledgerAfter:ledgerDigest([...baseline,added]), migrations:[added] };

test('reviewed additive plan binds exact source, prior ledger, ordered migration names and final ledger',()=>{
  validateAdditivePlan(approved,sha,baseline,[added]);
  validateAdditivePlan({...approved,migrations:[],ledgerAfter:approved.ledgerBefore},sha,baseline,[]);
  for (const [plan,source,prior,pending] of [
    [{...approved,unknown:true},sha,baseline,[added]], [approved,'b'.repeat(40),baseline,[added]],
    [approved,sha,[],[added]], [{...approved,ledgerAfter:'b'.repeat(64)},sha,baseline,[added]],
    [approved,sha,baseline,[{name:'NotApproved1792210000000',timestamp:'1792210000000'}]],
    [approved,sha,baseline,[added,{name:'Extra1792210000000',timestamp:'1792210000000'}]],
  ]) assert.throws(()=>validateAdditivePlan(plan,source,prior,pending));
  const old={name:'NeonManagedIdentity1792100000000',timestamp:'1792100000000'};
  assert.throws(()=>validateAdditivePlan({...approved,migrations:[old],ledgerAfter:ledgerDigest([...baseline,old])},sha,baseline,[old]),/new reviewed/);
});

const dsn=process.env.OVH_TEST_LOCAL_POSTGRES;
const branch='br-fictional-ovh';
const endpoint='ep-fictional-ovh';
const database='alegria_auth_local_fixture';
const runtimeRole='fixture_runtime';
const migrationRole='fixture_migration';
const domain='mail.fixture.invalid';
const origin='https://ovh.fixture.invalid';
const issuer=`https://${endpoint}.neonauth.c-2.eu-central-1.aws.neon.tech/${database}/auth`;
const fictional={ ALEGRIA_PREPROD_STRICT_DB:'true',NEON_AUTH_DURABLE_CANARY:'true',NEON_AUTH_SEED_TARGET:'durable-ovh-preprod',
  OVH_AUTH_TARGET_BRANCH:branch, OVH_AUTH_TARGET_ENDPOINT:endpoint, OVH_AUTH_TARGET_DATABASE:database, OVH_AUTH_TARGET_ORIGIN:origin,
  OVH_AUTH_TARGET_CAPTURE_DOMAIN:domain, OVH_AUTH_TARGET_RUNTIME_ROLE:runtimeRole, OVH_AUTH_TARGET_MIGRATION_ROLE:migrationRole,
  NEON_AUTH_BASE_URL:issuer, NEON_AUTH_APP_ORIGIN:origin,
  DATABASE_URL:`postgresql://${runtimeRole}:fixture@${endpoint}-pooler.c-2.eu-central-1.aws.neon.tech/${database}?sslmode=verify-full`,
  DATABASE_URL_DIRECT:`postgresql://${migrationRole}:fixture@${endpoint}.c-2.eu-central-1.aws.neon.tech/${database}?sslmode=verify-full` };

test('real local PostgreSQL: migrations + one-time insert-only seed + additive release preserve edited data and no identities', {skip:!dsn}, async()=>{
  assert.match(dsn,/^postgresql:\/\/[a-z_][a-z0-9_]*@127\.0\.0\.1:[1-9][0-9]{3,4}\/postgres$/,'Only an isolated local PostgreSQL fixture is allowed.');
  // Require an explicit opt-in AND a live test-cluster marker; never change an arbitrary PG server.
  const previous=Object.fromEntries(Object.keys(fictional).map((key)=>[key,process.env[key]]));
  const owner=new Client({connectionString:dsn});
  await owner.connect();
  let initial;
  let next;
  try {
    const gate=await owner.query("SELECT current_setting('alegria.test_cluster', true) AS fixture");
    assert.equal(gate.rows[0]?.fixture,'isolated-persistent-release-v1');
    Object.assign(process.env,fictional);
    const target=ovhDurableTarget();
    const settings=new URL(dsn);
    await owner.query(`CREATE ROLE ${runtimeRole} LOGIN; CREATE ROLE ${migrationRole} LOGIN;`);
    await owner.query(`CREATE DATABASE ${database} OWNER ${migrationRole}`);
    const ownerDb=new Client({connectionString:dsn.replace(/\/postgres$/,'/'+database)});
    await ownerDb.connect();
    try {
      await ownerDb.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
      await ownerDb.query(`GRANT CREATE ON SCHEMA public TO ${migrationRole}`);
      await ownerDb.query(`CREATE TABLE public.ovh_neon_auth_durable_target (singleton boolean PRIMARY KEY CHECK(singleton),
        purpose text NOT NULL,issuer text NOT NULL,origin text NOT NULL,capture_domain text NOT NULL,runtime_role text NOT NULL);`);
      await ownerDb.query('INSERT INTO public.ovh_neon_auth_durable_target VALUES(true,$1,$2,$3,$4,$5)',
        ['fictional-ovh-auth-durable-preprod',issuer,origin,domain,runtimeRole]);
      await ownerDb.query(`GRANT SELECT ON public.ovh_neon_auth_durable_target TO ${migrationRole}`);
    } finally { await ownerDb.end(); }
    const opts={type:'postgres',host:'127.0.0.1',port:Number(settings.port),database,username:migrationRole,schema:'public',
      entities:['apps/api/src/**/*.entity.ts'],migrations:['apps/api/src/database/migrations/*.ts'],synchronize:false,
      extra:{options:`-c search_path=public -c neon.branch_id=${branch} -c neon.endpoint_id=${endpoint}`}};
    const tx=async(ds,work)=>{
      const q=ds.createQueryRunner(); await q.connect(); await q.startTransaction();
      try { const result=await work(q); await q.commitTransaction(); return result; }
      catch (e) { await q.rollbackTransaction(); throw e; } finally { await q.release(); }
    };
    initial=await new DataSource(opts).initialize();
    const first=await tx(initial,q=>applyOvhDurableSql(initial,q,target));
    assert.equal((await readMigrationLedger(initial)).length,54);
    const reviewed={source:sha,ledgerSha256:first.ledgerSha256,planDigest:initialPlanDigest()};
    await assert.rejects(tx(initial,q=>applyInitialOvhTestContents(q,{...target,branch:'not-the-fixture'},reviewed)),/independent target marker/);
    await assert.rejects(tx(initial,q=>applyInitialOvhTestContents(q,target,{...reviewed,ledgerSha256:'9'.repeat(64)})),/first-schema ledger/);
    await assert.rejects(tx(initial,async q=>{
      await q.query("INSERT INTO public.users (email, neon_auth_id, \"isActive\") VALUES ('existing@fixture.invalid','fixture-subject',true)");
      return await applyInitialOvhTestContents(q,target,reviewed);
    }),/empty catalogs and users/);
    await assert.rejects(tx(initial,async q=>{
      await applyInitialOvhTestContents(q,target,reviewed);
      throw new Error('deliberate roll back after inserts');
    }),/deliberate roll back/);
    assert.deepEqual(await initial.query("SELECT to_regclass('public.ovh_initial_test_contents') AS marker, (SELECT COUNT(*)::int FROM public.groups) AS groups"),[{marker:null,groups:0}]);
    await assert.rejects(tx(initial,q=>applyInitialOvhTestContents(q,target,{...reviewed,planDigest:'wrong'})),/not reviewed/);
    const seeded=await tx(initial,q=>applyInitialOvhTestContents(q,target,reviewed));
    assert.ok(seeded.counts.delegations>50 && seeded.counts.placesCreated>1 && seeded.counts.programSequences>10);
    assert.equal(seeded.usersCreated,0);
    assert.deepEqual(await initial.query('SELECT COUNT(*)::int AS n FROM public.users'),[{n:0}]);
    await assert.rejects(tx(initial,q=>applyInitialOvhTestContents(q,target,reviewed)),/already attempted/);
    const [[edited], affected]=await initial.query("UPDATE public.groups SET notes='edited during preprod test' WHERE id=(SELECT min(id) FROM public.groups) RETURNING id");
    assert.equal(affected,1);
    class AddFixtureNote1792200000000 {
      async up(q){await q.query('ALTER TABLE public.groups ADD COLUMN preprod_test_label text');}
      async down(){throw Error('No automatic downgrades in this test.');}
    }
    next=await new DataSource({...opts,migrations:[...opts.migrations,AddFixtureNote1792200000000]}).initialize();
    const before=await readMigrationLedger(next);
    const plan={source:sha,ledgerBefore:ledgerDigest(before),ledgerAfter:ledgerDigest([...before,added]),migrations:[added]};
    await assert.rejects(tx(next,q=>applyOvhAdditiveMigrations(next,q,target,sha,{...plan,ledgerAfter:'c'.repeat(64)})),/final ledger/);
    assert.deepEqual(await readMigrationLedger(next),before);
    assert.equal((await tx(next,q=>applyOvhAdditiveMigrations(next,q,target,sha,plan))).migrationsApplied,1);
    assert.deepEqual(await next.query('SELECT notes FROM public.groups WHERE id=$1',[edited.id]),[{notes:'edited during preprod test'}]);
    const noop={source:sha,ledgerBefore:plan.ledgerAfter,ledgerAfter:plan.ledgerAfter,migrations:[]};
    assert.equal((await tx(next,q=>applyOvhAdditiveMigrations(next,q,target,sha,noop))).migrationsApplied,0);
    assert.deepEqual(await next.query('SELECT COUNT(*)::int AS n FROM public.users'),[{n:0}]);
  } finally {
    if (next?.isInitialized) await next.destroy();
    if (initial?.isInitialized) await initial.destroy();
    for (const [key,value] of Object.entries(previous)) value===undefined?delete process.env[key]:(process.env[key]=value);
    await owner.end();
  }
});

const { demoDataDb, initializeManagedDemo, manageSeedProvider } = require(base+'seeds/ovh-managed-demo-seed.ts');

test('provider seed accepts only a verified user receipt from the pinned issuer', async()=>{
  const requests=[];
  const fixtureTarget=ovhDurableTarget(fictional);
  let verified=false;
  const email=`demo@${domain}`;
  const provider=manageSeedProvider(fixtureTarget, `operator@${domain}`, 'fixture-operator', 'fixture-demo', async (url, req)=>{
    requests.push({url, req});
    if (url.endsWith('/sign-in/email')) return new Response('{}',{headers:{'Set-Cookie':'__Secure-neon-auth.session_token=fake; Path=/; Secure; HttpOnly'}});
    if (url.endsWith('/admin/create-user')) return Response.json({user:{id:'fixture-subject',email,emailVerified:verified,role:'user'}});
    if (url.endsWith('/sign-out')) return Response.json({success:true});
    throw Error('Unplanned fixture path');
  });
  await assert.rejects(provider.create(email), /vérifié/);
  await provider.close();
  verified=true;
  assert.equal(await provider.create(email), 'fixture-subject');
  await provider.close();
  for (const {url,req} of requests) {
    assert.ok(url.startsWith(`${issuer}/`));
    assert.equal(req.redirect,'error');
    assert.equal(req.headers.origin,origin);
    if (url.endsWith('/admin/create-user')) assert.equal(JSON.parse(req.body).role,'user');
  }
});

test('real local PostgreSQL: 140 existing fixture shapes with verified subjects; ambiguity fails closed', {skip:!dsn}, async()=>{
  assert.match(dsn,/^postgresql:\/\/[a-z_][a-z0-9_]*@127\.0\.0\.1:[1-9][0-9]{3,4}\/postgres$/);
  const fixtureDb='managed_demo_test';
  const fixtureIssuer=issuer.replace(`/${database}/`,`/${fixtureDb}/`);
  const fixtureOrigin='https://test-intranet.alegria2027.fr';
  const scoped={...fictional, OVH_AUTH_TARGET_DATABASE:fixtureDb, NEON_AUTH_BASE_URL:fixtureIssuer,
    OVH_AUTH_TARGET_ORIGIN:fixtureOrigin, NEON_AUTH_APP_ORIGIN:fixtureOrigin,
    DATABASE_URL:fictional.DATABASE_URL.replace(`/${database}?`,`/${fixtureDb}?`),
    DATABASE_URL_DIRECT:fictional.DATABASE_URL_DIRECT.replace(`/${database}?`,`/${fixtureDb}?`),
    OVH_AUTH_MANAGED_DEMO_SEED:'seeded-preprod-v1'};
  const target=ovhDurableTarget(scoped);
  const previous=Object.fromEntries(Object.keys(scoped).map(key=>[key,process.env[key]]));
  const owner=new Client({connectionString:dsn});
  let ds;
  await owner.connect();
  try {
    assert.equal((await owner.query("SELECT current_setting('alegria.test_cluster', true) AS fixture")).rows[0].fixture,'isolated-persistent-release-v1');
    await owner.query(`CREATE DATABASE ${fixtureDb} OWNER ${migrationRole}`);
    const ownerDb=new Client({connectionString:dsn.replace(/\/postgres$/,'/'+fixtureDb)});
    await ownerDb.connect();
    try {
      await ownerDb.query(`REVOKE CREATE ON SCHEMA public FROM PUBLIC; GRANT CREATE ON SCHEMA public TO ${migrationRole};
        CREATE TABLE public.ovh_neon_auth_durable_target (singleton boolean PRIMARY KEY CHECK(singleton),
        purpose text NOT NULL,issuer text NOT NULL,origin text NOT NULL,capture_domain text NOT NULL,runtime_role text NOT NULL);
        GRANT SELECT ON public.ovh_neon_auth_durable_target TO ${migrationRole};`);
      await ownerDb.query('INSERT INTO public.ovh_neon_auth_durable_target VALUES(true,$1,$2,$3,$4,$5)',
        ['fictional-ovh-auth-durable-preprod',fixtureIssuer,fixtureOrigin,domain,runtimeRole]);
    } finally { await ownerDb.end(); }
    ds=await new DataSource({type:'postgres',host:'127.0.0.1',port:Number(new URL(dsn).port),database:fixtureDb,username:migrationRole,schema:'public',
      entities:['apps/api/src/**/*.entity.ts'],migrations:['apps/api/src/database/migrations/*.ts'],synchronize:false,
      extra:{options:`-c search_path=public -c neon.branch_id=${branch} -c neon.endpoint_id=${endpoint}`}}).initialize();
    const q=ds.createQueryRunner(); await q.connect(); await q.startTransaction();
    try {
      Object.assign(process.env,scoped);
      const first=await applyOvhDurableSql(ds,q,target);
      await q.commitTransaction();
      const { managedDemoEmails, populateDemoData } = require(base+'seeds/seed.ts');
      const emails=managedDemoEmails();
      assert.equal(emails.length,140);
      assert.equal(new Set(emails).size,140);
      assert.ok(emails.every(email=>email.endsWith('@'+domain)));
      const pins={source:sha,ledger:first.ledgerSha256,secretVersion:'fixture-key-2026'};
      const seen=[];
      const provider={create:async email=>{seen.push(email); return `fixture-${seen.length}`;},close:async()=>{}};
      const populate=identity=>populateDemoData(demoDataDb(q.manager),'small',identity);
      const run=(p=provider,fill=populate)=>initializeManagedDemo(q,target,emails,pins,p,fill);
      await assert.rejects(initializeManagedDemo(q,target,emails,{...pins,ledger:'a'.repeat(64)},provider,populate), /registre/i);
      await assert.rejects(initializeManagedDemo(q,{...target, branch:'br-wrong-fixture'},emails,pins,provider,populate), /target marker/);
      assert.deepEqual(seen,[]);
      await assert.rejects(run(provider, async()=>{ throw Error('transaction fixture ended'); }), /transaction fixture ended/);
      assert.equal(seen.length,140);
      assert.deepEqual(await q.query(`SELECT (SELECT count(*)::int FROM users) AS n, status FROM ovh_managed_demo_seed`), [{n:0,status:'pending'}]);
      // Simulate unresolved intent and verify the operation never adopts or resends it.
      const uncertainEmail=[...emails].sort()[0];
      await q.query('UPDATE ovh_managed_demo_pending SET subject=NULL WHERE email=$1',[uncertainEmail]);
      await assert.rejects(run(), /sans reçu/);
      assert.equal(seen.length,140);
      await q.query('UPDATE ovh_managed_demo_pending SET subject=$2 WHERE email=$1',[uncertainEmail,'fixture-1']);
      assert.equal(await run(), 'completed');
      assert.equal(await run(), 'already-complete');
      assert.equal(seen.length,140);
      await q.startTransaction();
      const additive = { source: sha, ledgerBefore: pins.ledger, ledgerAfter: pins.ledger, migrations: [] };
      assert.equal((await applyOvhAdditiveMigrations(ds,q,target,sha,additive)).seedRun,false);
      await q.commitTransaction();
      const runtime = new Client({host:'127.0.0.1',port:Number(new URL(dsn).port),database:fixtureDb,user:runtimeRole});
      await runtime.connect();
      try {
        assert.ok((await runtime.query('SELECT count(*)::int AS n FROM program_sequences')).rows[0].n > 10);
        await runtime.query('SELECT sequences FROM program_public_exports LIMIT 1');
        await runtime.query('SELECT id, email, \"createdAt\", \"updatedAt\" FROM users LIMIT 1');
        await assert.rejects(runtime.query('SELECT \"passwordHash\" FROM users'), /permission denied/);
        await assert.rejects(runtime.query('UPDATE program_sequences SET title=title'), /permission denied/);
      } finally { await runtime.end(); }
      assert.deepEqual(await q.query(`SELECT count(*)::int AS n FROM users WHERE "passwordHash" IS NOT NULL OR neon_auth_id IS NULL`),[{n:0}]);
      assert.deepEqual(await q.query(`SELECT count(*)::int AS n FROM users u JOIN user_roles ur ON u.id=ur.user_id
        JOIN roles r ON r.id=ur.role_id WHERE u.email=$1 AND r.code='ADMIN'`,[`admin@${domain}`]),[{n:1}]);
      assert.deepEqual(await q.query(`SELECT has_table_privilege($1,'ovh_managed_demo_pending','SELECT') AS journal,
        has_table_privilege($1,'ovh_managed_demo_accounts','UPDATE') AS bind,
        has_function_privilege($1,'ovh_create_test_signup(text,text)','EXECUTE') AS signup`,[runtimeRole]),
        [{journal:false,bind:false,signup:false}]);
      const activation={source:'c'.repeat(40),seedSource:sha,wholeDomain:true,ledger:pins.ledger,providerProof:'b'.repeat(64)};
      await q.startTransaction();
      await assert.rejects(activateOvhSeededTestSignup(q,target,{...activation,providerProof:''}), /Invalid/);
      await assert.rejects(activateOvhSeededTestSignup(q,{...target,branch:'br-wrong-fixture'},activation), /marker/);
      await assert.rejects(activateOvhSeededTestSignup(q,target,{...activation,ledger:'c'.repeat(64)}), /ledger/);
      assert.equal((await activateOvhSeededTestSignup(q,target,activation)).roster,140);
      await q.commitTransaction();
      const separateRuntime = new Client({host:'127.0.0.1',port:Number(new URL(dsn).port),database:fixtureDb,user:runtimeRole});
      await separateRuntime.connect();
      try {
        const mail=`nouveau.test+jour-j@${domain}`;
        const ask=async (e,sub) => (await separateRuntime.query('SELECT public.ovh_create_test_signup($1,$2) AS id',[e,sub])).rows[0].id;
        assert.equal(await ask(`admin@${domain}`,'unbound-new-subject'),null);
        assert.equal(await ask('recette-real@example.net','unbound-new-subject'),null);
        for (const bad of [`x@${domain}@`,`x..y@${domain}`,`x\r\ny@${domain}`,`x@${domain}.invalid`])
          assert.equal(await ask(bad,'unbound-new-subject'),null);
        const id=await ask(mail,'fixture-new-subject');
        assert.ok(Number.isInteger(id));
        assert.equal(await ask(mail,'fixture-new-subject'),id);
        assert.equal(await ask(mail,'unbound-new-subject'),null);
        assert.equal((await separateRuntime.query('SELECT count(*)::int AS n FROM user_roles WHERE user_id=$1',[id])).rows[0].n,0);
        await assert.rejects(separateRuntime.query('UPDATE users SET email=email'), /permission denied/);
        await assert.rejects(separateRuntime.query('DELETE FROM ovh_test_signup_bindings'), /permission denied/);
      } finally { await separateRuntime.end(); }
      await q.startTransaction();
      await assert.rejects(activateOvhSeededTestSignup(q,target,activation), /seed-only roster/i);
      await q.rollbackTransaction();
    } finally { if(q.isTransactionActive) await q.rollbackTransaction(); await q.release(); }
  } finally {
    if(ds?.isInitialized) await ds.destroy();
    for (const [key,value] of Object.entries(previous)) value===undefined?delete process.env[key]:(process.env[key]=value);
    await owner.end();
  }
});
