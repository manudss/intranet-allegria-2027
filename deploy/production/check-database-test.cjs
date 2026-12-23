const assert = require('node:assert/strict');
const { checkedTarget, checkSession } = require('./check-database.cjs');

const env = {
  PROD_NEON_HOST: 'ep-production.eu-central-1.aws.neon.tech',
  PROD_NEON_BRANCH_ID: 'br-production',
  PROD_DATABASE: 'neondb',
  PROD_RUNTIME_ROLE: 'alegria_prod_app',
  PROD_MIGRATION_ROLE: 'alegria_prod_migrate',
  PROD_BLOCKED_PREPROD_HOST: 'ep-preview.eu-central-1.aws.neon.tech',
  PROD_BLOCKED_PREPROD_BRANCH: 'br-preview',
  ...process.env,
};
const make = (role, host = env.PROD_NEON_HOST, db = env.PROD_DATABASE, options = '?sslmode=verify-full') =>
  `postgresql://${role}:fixture-only@${host}/${db}${options}`;
const app = env.PROD_RUNTIME_ROLE;
const migration = env.PROD_MIGRATION_ROLE;
const runtimeIdentity = checkedTarget('runtime', { ...env, DATABASE_URL: make(app) });
const migrationIdentity = checkedTarget('migration', { ...env, DATABASE_URL: make(migration) });
assert.notEqual(runtimeIdentity.role, migrationIdentity.role);
const reject = (url, patch = {}) => assert.throws(() => checkedTarget('runtime', { ...env, ...patch, DATABASE_URL: url }));
reject(make(app, env.PROD_BLOCKED_PREPROD_HOST));
reject(make(app, env.PROD_NEON_HOST.replace('.', '-pooler.')));
reject(make(migration));
reject(make(app, env.PROD_NEON_HOST, 'incorrect_db'));
reject(make(app, env.PROD_NEON_HOST, env.PROD_DATABASE, '?sslmode=require'));
reject(make(app), { PROD_NEON_BRANCH_ID: env.PROD_BLOCKED_PREPROD_BRANCH });
reject(make(app), { DATABASE_URL_DIRECT: make(app) });
const { url, ...identity } = runtimeIdentity;
const verifiedTls = { encrypted: true, authorized: true };
assert.doesNotThrow(() => checkSession(runtimeIdentity, identity, verifiedTls));
assert.throws(() => checkSession(runtimeIdentity, { ...identity, branch: env.PROD_BLOCKED_PREPROD_BRANCH }, verifiedTls));
assert.throws(() => checkSession(runtimeIdentity, { ...identity, endpoint: env.PROD_BLOCKED_PREPROD_HOST.split('.')[0] }, verifiedTls));
assert.throws(() => checkSession(runtimeIdentity, { ...identity, role: migration }, verifiedTls));
assert.throws(() => checkSession(runtimeIdentity, identity, { encrypted: true, authorized: false }));
console.log('Two intended identity shapes accepted; eleven wrong target, role, configuration or TLS cases fail closed.');
