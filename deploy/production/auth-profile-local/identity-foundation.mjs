// Local qualification only. This module has no entrypoint, env reader, network
// client, or production runner. Never derive an approval from the observed target.
export function assertTarget(expected, observed) {
  const keys = ['branch', 'endpoint', 'database', 'migrationRole', 'runtimeRole', 'issuer', 'origin'];
  const present = (a, k) => typeof a?.[k] === 'string' && a[k].length > 0;
  if (!keys.every(k => present(expected, k) && present(observed, k) && expected[k] === observed[k]) ||
      !/^br-[a-z0-9-]+$/.test(expected.branch) || !/^ep-[a-z0-9-]+$/.test(expected.endpoint) ||
      ![expected.database, expected.migrationRole, expected.runtimeRole].every(v => /^[a-z][a-z0-9_]{0,62}$/.test(v)) ||
      expected.migrationRole === expected.runtimeRole || observed.activeRole !== expected.migrationRole ||
      observed.loginRole !== expected.migrationRole || observed.tlsVerified !== true)
    throw new Error('Production identity target mismatch');
  const issuer = new URL(expected.issuer);
  const origin = new URL(expected.origin);
  const prefix = `${expected.endpoint}.neonauth`;
  const suffix = issuer.hostname.startsWith(prefix) ? issuer.hostname.slice(prefix.length) : '';
  if (issuer.protocol !== 'https:' || !/^(?:\.c-[0-9]+)?\.[a-z0-9-]+\.[a-z0-9-]+\.neon\.tech$/.test(suffix) ||
      issuer.username || issuer.password || issuer.port || issuer.search || issuer.hash ||
      issuer.href !== expected.issuer || issuer.pathname !== `/${expected.database}/auth` ||
      origin.protocol !== 'https:' || origin.port || origin.origin !== expected.origin)
    throw new Error('Production identity issuer or origin mismatch');
}

// Candidate SQL is deliberately not registered in TypeORM. Keep historical
// passwords, account IDs and links unchanged. Existing accounts remain unbound;
// this neither enables fallback auth nor defines how to attach a real identity.
const ADDITIVE_SCHEMA = `
  ALTER TABLE public.users ADD COLUMN neon_auth_id varchar(128), ADD COLUMN neon_auth_issuer text;
  ALTER TABLE public.users ADD CONSTRAINT users_managed_identity_pair CHECK (
    (neon_auth_id IS NULL AND neon_auth_issuer IS NULL) OR
    (neon_auth_id IS NOT NULL AND neon_auth_issuer IS NOT NULL AND
      length(btrim(neon_auth_id)) > 0 AND length(btrim(neon_auth_issuer)) > 0)
  );
  ALTER TABLE public.users ADD CONSTRAINT users_managed_identity_unique UNIQUE (neon_auth_issuer, neon_auth_id);
`;

// For fixtures only. An owning production integration must supply an independent
// reader bound to the same transaction; there is no implementation for live use.
export async function applyIdentityFoundation(transaction, expected, attest) {
  return transaction(async tx => {
    assertTarget(expected, await attest(tx));
    await tx.exec(ADDITIVE_SCHEMA);
  });
}
