import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { planFirstAdmin } from './plan-neon-first-admin.mjs';
import { linkFirstAdmin } from './link-neon-first-admin.mjs';

const branch = 'br-fresh-fixture';
const issuer = 'https://ep-fixture.neonauth.c-7.eu-central-1.aws.neon.tech/allegria_auth_preview/auth';
const origin = 'https://al-na-2500001-api.onrender.com';
const approvedMailbox = 'admin-clean@test.alegria2027.fr';
const subject = 'new-fixture-admin';
function setup() {
  return { run: '2500001', origin, approvedMailbox, now: 1000000000000, approval: 'fictional-clean-admin-only',
    target: { id: branch, project_id: 'noisy-wind-48690750', parent_id: 'br-winter-river-b2h8ysln', name: 'preview/neon-admin-bootstrap-2500001',
      endpoint: 'ep-fixture', default: false, protected: false, expires_at: new Date(1000000000000 + 3600000).toISOString() },
    provider: { base_url: issuer, branch_id: branch, auth_provider: 'better_auth', db_name: 'allegria_auth_preview',
      origins: [origin], allowLocalhost: false, magicLink: { enabled: true, disable_sign_up: true, expires_in: 5 }, passwordSignUpDisabled: true, captureSink: 'private-mailpit', webhooksDisabled: true, users: [] } };
}
function withReceipt(opts) {
  opts.receipt = { plan: 'first-admin-created', branch, issuer, id: subject };
  opts.provider.users = [{ id: subject, email: approvedMailbox, role: 'user' }];
  return opts;
}

test('plan asks for an explicit passwordless creation only on the exact empty fixture provider', () => {
  const plan = planFirstAdmin(setup());
  assert.equal(plan.operation, 'create-provider-user-once');
  assert.deepEqual(plan.userPayload, { email: approvedMailbox });
  for (const mutate of [x => { x.target.default = true; }, x => { x.target.name = 'production'; }, x => { x.target.endpoint = 'ep-other'; },
    x => { x.origin = 'https://alegria.dss.name'; }, x => { x.approvedMailbox = 'actual-user@example.test'; },
    x => { x.provider.magicLink.disable_sign_up = false; }, x => { x.provider.users = [{ id: subject, email: approvedMailbox }]; },
    x => { x.target.expires_at = new Date(0).toISOString(); }, x => { x.provider.captureSink = 'live-smtp'; }]) {
    const opts = setup(); mutate(opts); assert.throws(() => planFirstAdmin(opts));
  }
});

test('link plan accepts the post-create immutable subject only, without provider admin', () => {
  assert.equal(planFirstAdmin(withReceipt(setup())).subject, subject);
  for (const mutate of [x => { x.provider.users[0].id = 'other'; }, x => { x.provider.users[0].role = 'admin'; },
    x => { x.receipt.issuer = x.receipt.issuer.replace('fixture', 'old'); }, x => { x.provider.users[0].email = 'different@test.alegria2027.fr'; }]) {
    const opts = withReceipt(setup()); mutate(opts); assert.throws(() => planFirstAdmin(opts));
  }
});

async function database(t) {
  const dir = await mkdtemp('/tmp/neon-first-admin-fixture-');
  const init = new PGlite(dir);
  try { await init.exec('CREATE DATABASE allegria_auth_preview'); } finally { await init.close(); }
  const pg = new PGlite(dir, { database: 'allegria_auth_preview' });
  t.after(async () => { await pg.close(); await rm(dir, { recursive: true, force: true }); });
  const q = (sql, parameters) => pg.query(sql, parameters);
  await pg.exec(`CREATE TABLE public.users (id serial PRIMARY KEY,email varchar(255) UNIQUE,neon_auth_id varchar(128) UNIQUE,"isActive" boolean NOT NULL);
    CREATE TABLE public.roles (id serial PRIMARY KEY,code varchar(80) UNIQUE,label varchar(120));
    CREATE TABLE public.user_roles (user_id integer REFERENCES public.users(id), role_id integer REFERENCES public.roles(id), PRIMARY KEY(user_id,role_id));
    CREATE TABLE public.neon_first_admin_target (singleton boolean PRIMARY KEY CHECK (singleton),purpose text NOT NULL,issuer text NOT NULL,branch text NOT NULL);`);
  await q('INSERT INTO public.neon_first_admin_target VALUES (true,$1,$2,$3)', ['fictional-clean-neon-admin', issuer, branch]);
  const db = { transaction: (fn) => pg.transaction(tx => fn({ query: async (sql, args) => (await tx.query(sql, args)).rows })) };
  return { pg, q, db };
}
const verifiedConnection = { attestConnection: async input => input.issuer === issuer && input.branch === branch };

test('clean database links one local ADMIN by subject and safe rerun changes nothing', async t => {
  const { q, db } = await database(t);
  const plan = planFirstAdmin(withReceipt(setup()));
  assert.deepEqual(await linkFirstAdmin(db, plan, verifiedConnection), { action: 'linked' });
  assert.deepEqual(await linkFirstAdmin(db, plan, verifiedConnection), { action: 'already-linked' });
  assert.deepEqual((await q(`SELECT u.email,u.neon_auth_id,r.code FROM public.users u JOIN public.user_roles ur ON ur.user_id=u.id
    JOIN public.roles r ON r.id=ur.role_id`)).rows, [{ email: approvedMailbox, neon_auth_id: subject, code: 'ADMIN' }]);
});

test('existing account and legacy-password schema are refused without adding roles or changing identities', async t => {
  const { q, db } = await database(t);
  const plan = planFirstAdmin(withReceipt(setup()));
  await q(`INSERT INTO public.users(email,neon_auth_id,"isActive") VALUES ($1,$2,true)`, [approvedMailbox, 'old-subject']);
  await assert.rejects(linkFirstAdmin(db, plan, verifiedConnection), /existing account/);
  assert.deepEqual((await q('SELECT neon_auth_id FROM public.users')).rows, [{ neon_auth_id: 'old-subject' }]);
  assert.deepEqual((await q('SELECT * FROM public.user_roles')).rows, []);
  await q('ALTER TABLE public.users ADD COLUMN "passwordHash" text');
  await assert.rejects(linkFirstAdmin(db, plan, verifiedConnection), /not the exact clean/);
  await assert.rejects(linkFirstAdmin(db, plan, { attestConnection: async () => false }), /independently checked/);
});
