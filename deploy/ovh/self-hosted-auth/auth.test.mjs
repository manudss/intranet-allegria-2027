import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import pg from 'pg';
import { appOrigin, basePath, cookieName, createAuth, requestHandler } from './auth.mjs';

const hex = (bytes) => randomBytes(bytes).toString('hex');
const fixtureDatabase = process.env.OVH_SELF_HOSTED_AUTH_FIXTURE_DATABASE_URL;

async function prove(database, count) {
  const auth = createAuth(database, hex(48));
  const runtime = requestHandler(auth);
  const provisioning = requestHandler(auth, {seed: true});
  const request = (method, path, body, cookie, origin = appOrigin) => new Request(`${appOrigin}${basePath}/${path}`, {
    method, headers: { origin, ...(cookie ? {cookie} : {}), ...(body ? {'content-type': 'application/json'} : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const sessionRequest = cookie => request('GET', 'get-session?disableCookieCache=true', undefined, cookie);
  const createUserRequest = (data, cookie) => request('POST', 'admin/create-user', data, cookie);
  const lookup = async cookie => {
    const res = await runtime(sessionRequest(cookie));
    assert.equal(res.status, 200);
    return res.json();
  };
  const password = hex(24), operatorPassword = hex(24);
  const email = 'pilot@example.test', operatorEmail = 'fixture-operator@example.test';
  const data = { email, name: 'Fictional pilot', password, role: 'user', data: {emailVerified: true} };
  const getCookie = (res) => {
    assert.equal(res.status, 200);
    const raw = res.headers.getSetCookie().find(s => s.startsWith(`${cookieName}=`));
    assert.ok(raw);
    assert.match(raw, /;\s*Secure(?:;|$)/i);
    assert.match(raw, /;\s*HttpOnly(?:;|$)/i);
    assert.doesNotMatch(raw, /;\s*Domain=/i);
    return raw.split(';')[0];
  };
  const signIn = (who, pass, origin) => runtime(request('POST', 'sign-in/email', {email: who, password: pass}, undefined, origin));
  const c = await auth.$context;
  await c.runMigrations();
  await c.runMigrations();
  assert.equal((await runtime(request('POST', 'sign-up/email', data))).status, 404);
  assert.equal((await runtime(request('POST', 'request-password-reset', {email, redirectTo: appOrigin}))).status, 404);
  assert.equal((await runtime(createUserRequest(data))).status, 404);
  assert.equal((await provisioning(createUserRequest(data))).status, 401);
  assert.equal(await count(), 0);
  const {user: operator} = await auth.api.createUser({body: {email: operatorEmail, name: 'Fixture operator', password: operatorPassword, role: 'admin', data: {emailVerified: true}}});
  assert.equal(operator.role, 'admin');
  const operatorCookie = getCookie(await signIn(operatorEmail, operatorPassword));
  const freshOperator = await lookup(operatorCookie);
  assert.equal(freshOperator.user.id, operator.id);
  assert.equal(freshOperator.user.emailVerified, true);
  assert.equal((await runtime(createUserRequest(data, operatorCookie))).status, 404);
  const created = await provisioning(createUserRequest(data, operatorCookie));
  assert.equal(created.status, 200);
  const {user: pilot} = await created.json();
  assert.equal(pilot.role, 'user');
  assert.equal(pilot.emailVerified, true);
  assert.notEqual(pilot.id, operator.id);
  assert.equal(await count(), 2);
  const ordinary = getCookie(await signIn(email, password));
  const fresh = await lookup(ordinary);
  assert.equal(fresh.session.userId, pilot.id);
  assert.equal(fresh.user.id, pilot.id);
  assert.equal(fresh.user.emailVerified, true);
  assert.equal((await signIn(email, password, 'https://different.example.test')).status, 403);
  assert.equal((await runtime(request('POST', 'sign-out', {}, ordinary))).status, 200);
  assert.equal(await lookup(ordinary), null);
  assert.equal((await runtime(request('POST', 'sign-out', {}, operatorCookie))).status, 200);
  assert.equal(await lookup(operatorCookie), null);
}

test('closed from first request, verified pilot, private seed admin, fresh session and revoke', async () => {
  const db = new DatabaseSync(':memory:');
  try { await prove(db, async () => db.prepare('SELECT count(*) AS n FROM user').get().n); }
  finally { db.close(); }
});

test('identical provider contract and idempotent schema with real PostgreSQL', {skip: !fixtureDatabase}, async () => {
  const url = new URL(fixtureDatabase);
  assert.equal(url.protocol, 'postgresql:');
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/alegria_private_auth_fixture');
  assert.equal(url.username, 'fixture_admin');
  assert.ok(url.port && !url.password && !url.search && !url.hash);
  const pool = new pg.Pool({connectionString: url.href});
  try {
    const {rows: [proof]} = await pool.query(`SELECT current_database() AS db,
      current_setting('alegria.test_cluster', true) AS purpose,
      to_regclass('public."user"') IS NULL AS empty`);
    assert.deepEqual(proof, {db: 'alegria_private_auth_fixture', purpose: 'private-auth-fixture', empty: true});
    await prove(pool, async () => Number((await pool.query('SELECT count(*) AS n FROM public."user"')).rows[0].n));
  } finally { await pool.end(); }
});
