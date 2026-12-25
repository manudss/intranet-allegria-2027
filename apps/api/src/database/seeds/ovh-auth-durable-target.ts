import {
  DURABLE_MODE, durableEndpointPair,
} from '../../app/core/auth/ovh-durable-auth';

export function ovhDurableTarget(env: NodeJS.ProcessEnv = process.env) {
  const pair = durableEndpointPair(env, true);
  if (!pair || env.NEON_AUTH_DURABLE_CANARY !== 'true' || env.NEON_AUTH_SEED_TARGET !== DURABLE_MODE) {
    throw new Error('OVH durable Auth: migration target refused.');
  }
  return pair;
}

type Target = ReturnType<typeof ovhDurableTarget>;
type Row = Partial<Record<'db' | 'login_role' | 'active_role' | 'branch' | 'endpoint' | 'purpose' | 'issuer' | 'origin' | 'capture_domain' | 'runtime_role', string>>;
export const DURABLE_MARKER_TABLE = 'ovh_neon_auth_durable_target';
export const DURABLE_MARKER_SQL = `SELECT current_database() AS db, session_user AS login_role,
  current_user AS active_role, current_setting('neon.branch_id', true) AS branch,
  current_setting('neon.endpoint_id', true) AS endpoint, purpose, issuer, origin, capture_domain, runtime_role
  FROM public.ovh_neon_auth_durable_target WHERE singleton`;

export function assertOvhDurableMarker(rows: Row[], target: Target): void {
  const m = rows[0];
  if (rows.length !== 1 || !m || m.db !== target.database || m.login_role !== target.migrationRole ||
      m.active_role !== target.migrationRole || m.branch !== target.branch || m.endpoint !== target.endpoint ||
      m.purpose !== 'fictional-ovh-auth-durable-preprod' || m.issuer !== target.issuer || m.origin !== target.origin ||
      m.capture_domain !== target.captureDomain || m.runtime_role !== target.runtimeRole) {
    throw new Error('OVH durable Auth: independent target marker did not match.');
  }
}
