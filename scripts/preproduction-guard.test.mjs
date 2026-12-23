import assert from 'node:assert/strict';
import test from 'node:test';
import guard from '../deploy/preproduction/check-database.cjs';

const target = {
  PREPROD_EXPECTED_HOST: 'ep-test.eu-central-1.aws.neon.tech',
  PREPROD_EXPECTED_ROLE: 'alegria_preproduction',
  PREPROD_EXPECTED_DB: 'alegria_preproduction',
  PREPROD_FORBIDDEN_HOSTS: 'ep-prod.eu-central-1.aws.neon.tech',
};
const valid = 'postgresql://alegria_preproduction:fake@ep-test.eu-central-1.aws.neon.tech/alegria_preproduction?sslmode=verify-full';

test('accepts only the pinned direct TLS endpoint, role and database', () => {
  assert.equal(guard.verifiedConnection({ ...target, DATABASE_URL: valid }), valid);
  for (const value of [
    undefined,
    valid.replace('ep-test', 'ep-prod'),
    valid.replace('ep-test', 'ep-test-pooler'),
    valid.replace(':fake', ''),
    valid.replace('@', '%40'),
    valid.replace('/alegria_preproduction?', '/production?'),
    valid.replace('://alegria_preproduction:', '://production:'),
    valid.replace('verify-full', 'require'),
    valid + '&host=elsewhere',
    valid + '#fragment',
  ]) assert.throws(() => guard.verifiedConnection({ ...target, DATABASE_URL: value }));
});

test('does not fall back to local, shared or direct override connections', () => {
  assert.throws(() => guard.verifiedConnection({ ...target, DATABASE_URL: valid, DATABASE_URL_DIRECT: 'postgresql://localhost' }));
  assert.throws(() => guard.verifiedConnection({ ...target, DATABASE_URL: valid, PREPROD_EXPECTED_DB: 'neondb' }));
  assert.throws(() => guard.verifiedConnection({ ...target, DATABASE_URL: valid, PREPROD_EXPECTED_HOST: undefined }));
  assert.throws(() => guard.verifiedConnection({ ...target, DATABASE_URL: valid, PREPROD_FORBIDDEN_HOSTS: '' }));
  assert.throws(() => guard.verifiedConnection({ ...target, DATABASE_URL: valid, PREPROD_FORBIDDEN_HOSTS: target.PREPROD_EXPECTED_HOST }));
});


test('requires distinct pinned application and migration roles', () => {
  const roles = { PREPROD_RUNTIME_ROLE: 'alegria_app', PREPROD_MIGRATION_ROLE: 'alegria_migrate' };
  assert.equal(guard.expectedRole('runtime', roles), 'alegria_app');
  assert.equal(guard.expectedRole('migration', roles), 'alegria_migrate');
  assert.throws(() => guard.expectedRole('runtime', { ...roles, PREPROD_RUNTIME_ROLE: roles.PREPROD_MIGRATION_ROLE }));
  assert.throws(() => guard.expectedRole('migration', { ...roles, PREPROD_MIGRATION_ROLE: undefined }));
  assert.throws(() => guard.expectedRole('other', roles));
});


test('checks certificate-verified client TLS and both Neon IDs, not proxy backend TLS', () => {
  const config = {
    actual: { db: 'neondb', role: 'alegria_app', endpoint_id: 'ep-test', branch_id: 'br-expected', backend_tls: false },
    stream: { encrypted: true, authorized: true }, host: 'ep-test.c-6.eu-central-1.aws.neon.tech',
    branch: 'br-expected', db: 'neondb', role: 'alegria_app',
  };
  assert.doesNotThrow(() => guard.verifySession(config));
  for (const difference of [
    { actual: { ...config.actual, endpoint_id: 'ep-production' } },
    { actual: { ...config.actual, branch_id: 'br-production' } },
    { actual: { ...config.actual, db: 'otherdb' } },
    { actual: { ...config.actual, role: 'other_role' } },
    { branch: undefined }, { stream: undefined },
    { stream: { encrypted: true, authorized: false } },
    { stream: { encrypted: false, authorized: true } },
  ]) assert.throws(() => guard.verifySession({ ...config, ...difference }));
});
