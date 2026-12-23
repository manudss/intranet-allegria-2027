import assert from 'node:assert/strict';
import test from 'node:test';
import { checkedTarget, checkSession } from '../deploy/production/check-database.cjs';

const PROD_NEON_HOST = 'ep-fictional.example.neon.tech';
const env = {
  PROD_NEON_HOST, PROD_NEON_BRANCH_ID: 'br-fictional', PROD_DATABASE: 'alegria',
  PROD_RUNTIME_ROLE: 'runtime_app', PROD_MIGRATION_ROLE: 'migration_app',
  PROD_BLOCKED_PREPROD_HOST: 'ep-other.example.neon.tech', PROD_BLOCKED_PREPROD_BRANCH: 'br-other',
  DATABASE_URL: `postgresql://runtime_app:fake@${PROD_NEON_HOST}/alegria?sslmode=verify-full`,
};

test('requires exact direct Neon roles, host, database and verified TLS configuration', () => {
  const expected = checkedTarget('runtime', env);
  assert.equal(expected.endpoint, 'ep-fictional');
  assert.equal(checkedTarget('migration', { ...env, DATABASE_URL: env.DATABASE_URL.replace('runtime_app', 'migration_app') }).role, 'migration_app');
  for (const patch of [
    { DATABASE_URL: '' }, { DATABASE_URL_DIRECT: '' }, { NEON_DATABASE_URL: env.DATABASE_URL },
    { DB_HOST: 'localhost' }, { PROD_MIGRATION_ROLE: 'runtime_app' },
    { PROD_NEON_BRANCH_ID: '' }, { PROD_NEON_HOST: 'ep-fictional-pooler.example.neon.tech' },
    ...['runtime_app', '/alegria', 'verify-full', 'ep-fictional', 'postgresql:', 'neon.tech'].map((target) => ({ DATABASE_URL: env.DATABASE_URL.replace(target, 'wrong') })),
    { DATABASE_URL: `${env.DATABASE_URL}&sslmode=disable` },
  ]) assert.throws(() => checkedTarget('runtime', { ...env, ...patch }));
  assert.throws(() => checkedTarget('migration', env));
});

test('fails closed if the independently pinned test branch or endpoint is missing or equals production', () => {
  for (const patch of [
    { PROD_BLOCKED_PREPROD_HOST: '' }, { PROD_BLOCKED_PREPROD_BRANCH: '' },
    { PROD_BLOCKED_PREPROD_HOST: PROD_NEON_HOST }, { PROD_BLOCKED_PREPROD_BRANCH: env.PROD_NEON_BRANCH_ID },
  ]) assert.throws(() => checkedTarget('runtime', { ...env, ...patch }));
});

test('checks the verified TLS socket and actual Neon branch and endpoint before writes', () => {
  const expected = checkedTarget('runtime', env);
  const actual = { db: expected.db, role: expected.role, endpoint: expected.endpoint, branch: expected.branch };
  const socket = { encrypted: true, authorized: true };
  checkSession(expected, actual, socket);
  for (const key of Object.keys(actual)) assert.throws(() => checkSession(expected, { ...actual, [key]: 'wrong' }, socket));
  for (const key of Object.keys(socket)) assert.throws(() => checkSession(expected, actual, { ...socket, [key]: false }));
});
