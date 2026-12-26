// Destructive only within the explicitly named localhost disposable fixture database.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { isIPv4 } from 'node:net';
import { DataSource, type QueryRunner } from 'typeorm';
import dataSource from '../../apps/api/src/database/typeorm.config';
import { applyOvhDurableSql } from '../../apps/api/src/database/apply-ovh-durable-sql';
import { applyOvhAdditiveMigrations, describeManagedAdditiveMigrations, verifyManagedMigrationSources } from '../../apps/api/src/database/apply-ovh-additive-migrations';
import { ledgerDigest, readMigrationLedger } from '../../apps/api/src/database/seeds/ovh-initial-test-contents';
import { ovhDurableTarget } from '../../apps/api/src/database/seeds/ovh-auth-durable-target';
import { AuthService, signupRestricted } from '../../apps/api/src/app/core/auth/auth.service';

const portText=process.env.OVH_VOLUNTEER_FIXTURE_PORT??'';
assert(/^[1-9][0-9]{3,4}$/.test(portText) && Number(portText)>1024 && Number(portText)<65536);
const opts = {type:'postgres' as const,host:'127.0.0.1',port:Number(portText),database:'volunteer_fixture',ssl:false,installExtensions:false};
// CI's Docker port is published only on loopback, while PostgreSQL sees its exact bridge IP.
const serverIp=process.env.OVH_VOLUNTEER_FIXTURE_SERVER_IP??opts.host;
assert(isIPv4(serverIp) && (serverIp===opts.host || /^(10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.)/.test(serverIp)));
const runtime = 'fixture_runtime';
const broker = 'alegria_auth_preprod_volunteer';
const source = 'a'.repeat(40);
const newMigration = {name:'OvhManagedVolunteerAccounts1792130000000',timestamp:'1792130000000'};
const actor = 'admin@test.alegria2027.fr';
const actorSubject = 'fixture-act-20261226';
const email = 'volunteer+test.26@test.alegria2027.fr';
const subject = 'fixture-new-20261226';

async function run() {
  Object.assign(process.env, {NODE_ENV:'test',ALEGRIA_PREPROD_STRICT_DB:'true',NEON_AUTH_DURABLE_CANARY:'true',
    NEON_AUTH_SEED_TARGET:'durable-ovh-preprod',NEON_AUTH_APP_ORIGIN:'https://test-intranet.alegria2027.fr',
    NEON_AUTH_BASE_URL:'https://ep-volunteer-fixture.neonauth.eu-central-1.aws.neon.tech/volunteer_fixture/auth',
    OVH_AUTH_TARGET_BRANCH:'br-volunteer-fixture',OVH_AUTH_TARGET_ENDPOINT:'ep-volunteer-fixture',
    OVH_AUTH_TARGET_DATABASE:'volunteer_fixture',OVH_AUTH_TARGET_RUNTIME_ROLE:runtime,OVH_AUTH_TARGET_MIGRATION_ROLE:'fixture_migrator',
    OVH_AUTH_TARGET_ORIGIN:'https://test-intranet.alegria2027.fr',OVH_AUTH_TARGET_CAPTURE_DOMAIN:'test.alegria2027.fr',
    DATABASE_URL:'postgresql://fixture_runtime:dummy@ep-volunteer-fixture-pooler.eu-central-1.aws.neon.tech/volunteer_fixture?sslmode=verify-full',
    DATABASE_URL_DIRECT:'postgresql://fixture_migrator:dummy@ep-volunteer-fixture.eu-central-1.aws.neon.tech/volunteer_fixture?sslmode=verify-full'});
  const target=ovhDurableTarget();
  const shared={...opts,username:'fixture_migrator', schema:'public',logging:false as const};
  const single=(username:string)=>new DataSource({...opts,username});
  const migrate = await dataSource.setOptions(shared).initialize();
  const q = migrate.createQueryRunner();
  try {
    const [fixture] = await q.query(`SELECT current_database() db, session_user AS who, inet_server_addr()::text AS address, current_setting('alegria.test_cluster',true) AS scope`);
    assert.deepEqual(fixture,{db:opts.database,who:'fixture_migrator',address:serverIp+'/32',scope:'isolated-managed-volunteer-v1'});
    await q.query(`CREATE TABLE public.ovh_neon_auth_durable_target(singleton boolean NOT NULL,purpose text NOT NULL,
      issuer text NOT NULL,origin text NOT NULL,capture_domain text NOT NULL,runtime_role text NOT NULL)`);
    await q.query(`INSERT INTO public.ovh_neon_auth_durable_target VALUES(true,'fictional-ovh-auth-durable-preprod',$1,$2,$3,$4)`,
      [target.issuer,target.origin,target.captureDomain,runtime]);
    await q.startTransaction();
    const boot=await applyOvhDurableSql(migrate,q,target);
    await q.commitTransaction();
    assert.equal(boot.count,54);
    const ledger=await readMigrationLedger(q);
    const [admin]=await q.query(`INSERT INTO public.users(email,neon_auth_id,"isActive") VALUES($1,$2,true) RETURNING id`,[actor,actorSubject]);
    await q.query(`INSERT INTO public.roles(code,label) VALUES('ADMIN','Admin'),('ANIMATOR','Animateur') ON CONFLICT(code) DO NOTHING`);
    await q.query(`INSERT INTO public.user_roles(user_id,role_id) SELECT $1,id FROM public.roles WHERE code='ADMIN'`,[admin.id]);
    await q.query(`CREATE TABLE public.ovh_managed_demo_seed(singleton boolean PRIMARY KEY,status text NOT NULL,source text NOT NULL,
      plan text NOT NULL,ledger_sha256 text NOT NULL,issuer text NOT NULL,origin text NOT NULL,capture_domain text NOT NULL);
      CREATE TABLE public.ovh_managed_demo_accounts(user_id integer PRIMARY KEY REFERENCES public.users(id),email text UNIQUE NOT NULL,
      subject text UNIQUE NOT NULL,seed boolean NOT NULL DEFAULT true REFERENCES public.ovh_managed_demo_seed(singleton));
      GRANT USAGE ON SCHEMA public TO ${broker};
      GRANT SELECT ON public.ovh_managed_demo_seed,public.ovh_managed_demo_accounts,public.roles,public.user_roles,public.volunteers TO ${runtime};`);
    await q.query(`INSERT INTO public.ovh_managed_demo_seed VALUES(true,'complete',$1,$2,$3,$4,$5,$6)`,
      [source,'b'.repeat(64),ledgerDigest(ledger),target.issuer,target.origin,target.captureDomain]);
    await q.query(`INSERT INTO public.ovh_managed_demo_accounts(user_id,email,subject) VALUES($1,$2,$3)`,[admin.id,actor,actorSubject]);

    const additive = await new DataSource({...migrate.options,...shared,
      migrations:['apps/api/src/database/migrations/*.ts','apps/api/src/database/managed-migrations/*.ts']}).initialize();
    const aq=additive.createQueryRunner();
    const update={source,ledgerBefore:ledgerDigest(ledger),ledgerAfter:ledgerDigest([...ledger,newMigration]),migrations:[newMigration]};
    const add=async (p:typeof update, check:(r:Awaited<ReturnType<typeof applyOvhAdditiveMigrations>>)=>void) => {
      await aq.startTransaction();
      try { const result=await applyOvhAdditiveMigrations(additive,aq,target,source,p,true);check(result);await aq.commitTransaction(); }
      catch(err) { await aq.rollbackTransaction();throw err; }
    };
    try {
      await aq.startTransaction();
      assert.deepEqual(await describeManagedAdditiveMigrations(additive,aq,target,source),update);
      await aq.rollbackTransaction();
      assert.throws(()=>verifyManagedMigrationSources([newMigration],{}));
      assert.throws(()=>verifyManagedMigrationSources([newMigration],{[newMigration.name]:{file:`apps/api/src/database/managed-migrations/${newMigration.timestamp}-Changed.ts`,
        sha256:'0'.repeat(64)}},()=>Buffer.from('different contents')));
      await assert.rejects(add({...update,ledgerAfter:'0'.repeat(64)},()=>assert.fail()));
      assert.equal((await readMigrationLedger(q)).length,54);
      await add(update,(r)=>{assert.equal(r.migrationsApplied,1);assert.equal(r.seedRun,false);});
      await add({...update,ledgerBefore:update.ledgerAfter,migrations:[]},(r)=>assert.equal(r.migrationsApplied,0));
    } finally {await aq.release();await additive.destroy();}
    assert.equal((await readMigrationLedger(q)).length,55);

    const api=await single(runtime).initialize();
    const operator=await single(broker).initialize();
    const outside=await single('fixture_outsider').initialize();
    try {
      const write=(r:Pick<QueryRunner,'query'>,id:number,e:string|null,s:string|null) =>
        r.query('SELECT * FROM public.ovh_add_managed_volunteer($1,$2,$3,$4,$5,$6)',[id,'Fictif','Recette',e,null,s]);
      await assert.rejects(write(outside,admin.id,email,subject),{code:'42501'});
      await assert.rejects(api.query('INSERT INTO public.volunteers("firstName","lastName") VALUES ($1,$2)',['No','Bypass']),{code:'42501'});
      await assert.rejects(operator.query('SELECT email FROM public.users'),{code:'42501'});
      assert.deepEqual(await write(api,admin.id,email,subject),[]);
      assert.deepEqual(await write(operator,admin.id,null,null),[]);
      assert.deepEqual(await write(operator,99999,email,subject),[]);
      assert.deepEqual(await write(operator,admin.id,'fake@example.invalid',subject),[]);
      assert.deepEqual(await write(operator,admin.id,actor,subject),[]);
      const [profile] = await write(api,admin.id,null,null);
      assert(profile.volunteer_id>0);assert.equal(profile.user_id,null);
      const [newAccount] = await write(operator,admin.id,email,subject);
      assert(newAccount.user_id>0);
      assert.deepEqual(await write(operator,admin.id,email,'duplicate-20261226'),[]);
      const [business] = await q.query(`SELECT array_agg(r.code ORDER BY r.code) roles FROM public.user_roles ur
        JOIN public.roles r ON ur.role_id=r.id WHERE ur.user_id=$1`,[newAccount.user_id]);
      assert.deepEqual(business.roles,['ANIMATOR']);
      const [roleless]=await api.query(`SELECT public.ovh_create_test_signup($1,$2) AS id`,
        ['recette-roleless@test.alegria2027.fr','test-roleless-20261226']);
      assert(roleless.id>0);

      delete process.env.NEON_AUTH_SEED_TARGET;
      delete process.env.DATABASE_URL_DIRECT;
      process.env.NEON_AUTH_OVH_DEMO_SIGN_IN='seeded-preprod-v1';
      process.env.NEON_AUTH_OVH_TEST_SIGNUP='capture-domain-with-seed-v1';
      process.env.OVH_MANAGED_VOLUNTEER_PROVISION='v1';
      let identity={id:subject,email,emailVerified:true};
      const cookies=['synthetic-session-cookie'];
      const provider={signIn:async()=>({cookie:'test-session',cookies,user:identity}),getSession:async()=>identity,signOut:async()=>undefined};
      const service=new AuthService({query:api.query.bind(api)} as never,{} as never,provider as never,{} as never);
      assert.deepEqual(await service.login(email,'test-password-from-drawer'),{cookies,user:{id:newAccount.user_id,email,roles:['ANIMATOR']}});
      identity={...identity,id:'different-provider-id-20261226'};
      await assert.rejects(service.login(email,'test-password-from-drawer'),{status:401});
      identity={id:subject,email,emailVerified:false};
      await assert.rejects(service.login(email,'test-password-from-drawer'),{status:401});
      identity={id:'test-roleless-20261226',email:'recette-roleless@test.alegria2027.fr',emailVerified:true};
      const restricted=await service.login(identity.email,'test-password-from-drawer');
      assert.deepEqual(restricted.user.roles,[]);assert.equal(restricted.user[signupRestricted],true);
    } finally {for(const ds of [api,operator,outside])await ds.destroy();}
  } finally {if(q.isTransactionActive)await q.rollbackTransaction();await q.release();await migrate.destroy();}
  process.stdout.write('Local real PostgreSQL: bootstrap 54, additive 1 then 0, two profile paths, scoped provider binding, first login Animateur through real app AuthService with mocked Better Auth, and roleless signup preserved.\n');
}
run().catch((error)=>{console.error(error);process.exitCode=1;});
