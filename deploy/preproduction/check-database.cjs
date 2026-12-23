
const neonHostname = /^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$/;
const pgIdentifier = /^[a-z_][a-z0-9_]{0,62}$/;

function verifiedConnection({ DATABASE_URL, DATABASE_URL_DIRECT, PREPROD_EXPECTED_HOST, PREPROD_EXPECTED_ROLE, PREPROD_EXPECTED_DB, PREPROD_FORBIDDEN_HOSTS }) {
  if (!DATABASE_URL || (DATABASE_URL_DIRECT && DATABASE_URL_DIRECT !== DATABASE_URL)) throw new Error('unexpected database config');
  const uri = new URL(DATABASE_URL);
  const forbidden = (PREPROD_FORBIDDEN_HOSTS ?? "").split(",").map((host) => host.trim());
  if (
    !neonHostname.test(PREPROD_EXPECTED_HOST) || /-pooler\./.test(PREPROD_EXPECTED_HOST) ||
    !forbidden.every((host) => neonHostname.test(host)) || forbidden.includes(uri.hostname) ||
    uri.protocol !== 'postgresql:' || uri.hostname !== PREPROD_EXPECTED_HOST ||
    (uri.port && uri.port !== '5432') || !uri.password || uri.hash ||
    !pgIdentifier.test(PREPROD_EXPECTED_ROLE ?? "") ||
    !pgIdentifier.test(PREPROD_EXPECTED_DB ?? "") ||
    decodeURIComponent(uri.username) !== PREPROD_EXPECTED_ROLE ||
    uri.pathname !== `/${PREPROD_EXPECTED_DB}` || uri.search !== '?sslmode=verify-full'
  ) throw new Error('database target is not the pinned preproduction endpoint');
  return uri.href;
}

function expectedRole(mode, { PREPROD_RUNTIME_ROLE, PREPROD_MIGRATION_ROLE }) {
  if (!pgIdentifier.test(PREPROD_RUNTIME_ROLE ?? '') || !pgIdentifier.test(PREPROD_MIGRATION_ROLE ?? '') ||
      PREPROD_RUNTIME_ROLE === PREPROD_MIGRATION_ROLE || !['runtime', 'migration'].includes(mode)) {
    throw new Error('distinct preproduction database roles are required');
  }
  return mode === 'runtime' ? PREPROD_RUNTIME_ROLE : PREPROD_MIGRATION_ROLE;
}

function verifySession({ actual, stream, host, branch, db, role }) {
  if (!/^br-[a-z0-9-]+$/.test(branch ?? '') ||
    stream?.encrypted !== true || stream?.authorized !== true ||
    actual?.db !== db || actual?.role !== role ||
    actual?.endpoint_id !== host.split('.')[0] || actual?.branch_id !== branch) {
    throw new Error('database identity or client TLS mismatch');
  }
}

async function check() {
  const role = expectedRole(process.argv[2], process.env);
  const { Client } = require("pg");
  const client = new Client({ connectionString: verifiedConnection({ ...process.env, PREPROD_EXPECTED_ROLE: role }), connectionTimeoutMillis: 10000 });
  try {
    await client.connect();
    const { rows: [actual] } = await client.query(`
      SELECT current_database() AS db, current_user AS role,
        current_setting('neon.endpoint_id', true) AS endpoint_id,
        current_setting('neon.branch_id', true) AS branch_id`);
    // Neon terminates client TLS at its proxy; pg_stat_ssl observes the separate
    // connection behind the proxy. Inspect the actual certificate-checked socket.
    verifySession({ actual, role, stream: client.connection.stream,
      host: process.env.PREPROD_EXPECTED_HOST, branch: process.env.PREPROD_EXPECTED_BRANCH_ID,
      db: process.env.PREPROD_EXPECTED_DB });
    console.log('Dedicated preproduction database verified over TLS.');
  } finally {
    await client.end();
  }
}

module.exports = { expectedRole, verifiedConnection, verifySession };
if (require.main === module) check().catch(() => {
  // Driver errors can include secrets. Do not print the URL or driver details in GitHub logs.
  console.error('Preproduction database verification failed; no migration performed.');
  process.exitCode = 1;
});
