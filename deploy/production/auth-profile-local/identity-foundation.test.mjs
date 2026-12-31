import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyIdentityFoundation, assertTarget } from './identity-foundation.mjs';

const expected = Object.freeze({
  branch: 'br-fiction', endpoint: 'ep-fiction', database: 'fiction_db',
  migrationRole: 'fiction_migrator', runtimeRole: 'fiction_runtime',
  issuer: 'https://ep-fiction.neonauth.eu-west-1.aws.neon.tech/fiction_db/auth', origin: 'https://fixture.example.invalid',
});
const observed = Object.freeze({ ...expected, activeRole: expected.migrationRole, loginRole: expected.migrationRole, tlsVerified: true });
const snapshot = 'SELECT u.id, u.email, u."passwordHash", ur.role_id, v.id AS volunteer_id, v.org_id, o.label FROM users u JOIN user_roles ur ON u.id=ur.user_id JOIN volunteers v ON u.id=v.user_id JOIN org o ON o.id=v.org_id ORDER BY u.id';

async function withFixture(callback) {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE users(id int PRIMARY KEY, email text UNIQUE, "passwordHash" text NOT NULL);
      CREATE TABLE roles(id int PRIMARY KEY);
      CREATE TABLE user_roles(user_id int REFERENCES users, role_id int REFERENCES roles);
      CREATE TABLE org(id int PRIMARY KEY, label text);
      CREATE TABLE volunteers(id int PRIMARY KEY, user_id int REFERENCES users, org_id int REFERENCES org);
      INSERT INTO users VALUES (42, 'existing@example.invalid', 'fixture-only'), (43,'second@example.invalid','fixture-only');
      INSERT INTO roles VALUES (2), (8);
      INSERT INTO user_roles VALUES (42,2),(43,8);
      INSERT INTO org VALUES (7,'Fiction');
      INSERT INTO volunteers VALUES (25,42,7),(26,43,7);
    `);
    await callback(db);
  } finally { await db.close(); }
}

const apply = (db, actual = observed) => applyIdentityFoundation(db.transaction.bind(db), expected, async () => actual);

test('additive schema preserves account IDs, legacy credential fields, roles, volunteer IDs and organization', () => withFixture(async db => {
  const before = (await db.query(snapshot)).rows;
  await apply(db);
  assert.deepEqual((await db.query(snapshot)).rows, before);
  assert.deepEqual((await db.query('SELECT neon_auth_id, neon_auth_issuer FROM users ORDER BY id')).rows, [
    { neon_auth_id: null, neon_auth_issuer: null }, { neon_auth_id: null, neon_auth_issuer: null },
  ]);
  // Direct fixture SQL to verify schema constraints, not a binding mechanism.
  await assert.rejects(db.query('UPDATE users SET neon_auth_id=$1 WHERE id=42', ['fixture-subject']), { code: '23514' });
  await db.query('UPDATE users SET neon_auth_id=$1, neon_auth_issuer=$2 WHERE id=42', ['fixture-subject', expected.issuer]);
  await assert.rejects(db.query('UPDATE users SET neon_auth_id=$1, neon_auth_issuer=$2 WHERE id=43', ['fixture-subject', expected.issuer]), { code: '23505' });
  assert.deepEqual((await db.query(snapshot)).rows, before);
}));

test('wrong branch, database, issuer, role or insecure transport aborts before DDL', () => withFixture(async db => {
  const before = (await db.query(snapshot)).rows;
  for (const change of [{ branch: 'br-other' }, { database: 'another_db' }, { issuer: expected.issuer + '/other' },
    { endpoint: 'ep-wrong' }, { activeRole: expected.runtimeRole }, { loginRole: expected.runtimeRole }, { tlsVerified: false }]) {
    await assert.rejects(apply(db, { ...observed, ...change }), /target mismatch/);
  }
  assert.throws(() => assertTarget({ ...expected, issuer: 'https://wrong.example.invalid/auth' }, { ...observed, issuer: 'https://wrong.example.invalid/auth' }), /issuer or origin mismatch/);
  assert.deepEqual((await db.query(snapshot)).rows, before);
  assert.equal((await db.query("SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name LIKE 'neon_auth_%'")).rows.length, 0);
}));
