const { Client } = require('pg');

const hostname = /^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$/;
const identifier = /^[a-z_][a-z0-9_]{0,62}$/;

function checkedTarget(mode, env) {
  const { DATABASE_URL, PROD_NEON_HOST: host, PROD_NEON_BRANCH_ID: branch,
    PROD_DATABASE: db, PROD_RUNTIME_ROLE: runtime, PROD_MIGRATION_ROLE: migration,
    PROD_BLOCKED_PREPROD_HOST: previewHost, PROD_BLOCKED_PREPROD_BRANCH: previewBranch } = env;
  if (!['runtime', 'migration'].includes(mode) || !DATABASE_URL ||
      ['DATABASE_URL_DIRECT', 'NEON_DATABASE_URL', 'DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASSWORD', 'DB_PORT']
        .some((key) => Object.hasOwn(env, key)) ||
      ![host, previewHost].every((value) => hostname.test(value ?? '') && !/-pooler\./.test(value)) ||
      ![branch, previewBranch].every((value) => /^br-[a-z0-9-]+$/.test(value ?? '')) ||
      host === previewHost || branch === previewBranch ||
      ![db, runtime, migration].every((s) => identifier.test(s ?? '')) || runtime === migration) {
    throw new Error('Production identity is missing or ambiguous');
  }
  const role = mode === 'runtime' ? runtime : migration;
  const uri = new URL(DATABASE_URL);
  if (uri.protocol !== 'postgresql:' || uri.hostname !== host || (uri.port && uri.port !== '5432') ||
      decodeURIComponent(uri.username) !== role || !uri.password || uri.hash ||
      uri.pathname !== `/${db}` || uri.search !== '?sslmode=verify-full') {
    throw new Error('Unexpected production database connection');
  }
  return { url: uri.href, endpoint: host.split('.')[0], branch, db, role };
}

function checkSession(expected, actual, socket) {
  if (socket?.encrypted !== true || socket?.authorized !== true || actual?.db !== expected.db ||
      actual?.role !== expected.role || actual?.endpoint !== expected.endpoint || actual?.branch !== expected.branch) {
    throw new Error('Unexpected Neon identity or TLS');
  }
}

async function main() {
  const target = checkedTarget(process.argv[2], process.env);
  const client = new Client({ connectionString: target.url, connectionTimeoutMillis: 10_000, query_timeout: 10_000 });
  try {
    await client.connect();
    const { rows: [actual] } = await client.query(`SELECT current_database() AS db, current_user AS role,
      current_setting('neon.endpoint_id', true) AS endpoint, current_setting('neon.branch_id', true) AS branch`);
    checkSession(target, actual, client.connection.stream);
    console.log('Pinned production database and TLS verified.');
  } finally {
    await client.end();
  }
}

module.exports = { checkedTarget, checkSession };
if (require.main === module) main().catch(() => {
  console.error('Neon production identity check failed; migration was not started.');
  process.exitCode = 1;
});
