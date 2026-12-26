import { signupFunction } from './apply-ovh-signup-acl';
import { createHash } from 'node:crypto';
import type { QueryRunner } from 'typeorm';
import { assertOvhDurableMarker, DURABLE_MARKER_SQL, ovhDurableTarget } from './seeds/ovh-auth-durable-target';

// The caller supplies pins from the authenticated host and provider readback.
// This is deliberately separate from seed, startup, and additive migrations.
export async function activateOvhSeededTestSignup(q: QueryRunner, target: ReturnType<typeof ovhDurableTarget>,
  pins: { source: string; ledger: string; providerProof: string; seedSource?: string; wholeDomain?: boolean }) {
  const seedSource = pins.seedSource ?? pins.source;
  if (!q.isTransactionActive || ![pins.source,seedSource].every(x=>/^[a-f0-9]{40}$/.test(x)) ||
      ![pins.ledger,pins.providerProof].every(x=>/^[a-f0-9]{64}$/.test(x)) ||
      !/^[a-z][a-z0-9_]{0,62}$/.test(target.runtimeRole)) throw new Error('Invalid isolated test signup agreement.');
  assertOvhDurableMarker(await q.query(DURABLE_MARKER_SQL), target);
  const [lock] = await q.query('SELECT pg_try_advisory_xact_lock(17821,32) AS locked');
  if (lock?.locked!==true) throw new Error('Other preproduction maintenance in progress.');
  const ledger = await q.query('SELECT name,"timestamp"::text AS timestamp FROM public.migrations ORDER BY id');
  if (ledger.length!==54 || ledger.at(-1)?.name!=='NeonMagicMailAttempt1792120000000' ||
      createHash('sha256').update(JSON.stringify(ledger)).digest('hex')!==pins.ledger) throw new Error('Unexpected seed ledger.');
  const [state] = await q.query(`SELECT EXISTS(SELECT 1 FROM public.ovh_managed_demo_seed WHERE singleton AND status='complete'
    AND source=$1 AND ledger_sha256=$2 AND issuer=$3 AND origin=$4 AND capture_domain=$5) AS seeded,
    (SELECT count(*)::int FROM public.ovh_managed_demo_accounts b JOIN public.users u ON u.id=b.user_id AND u.email=b.email
      AND u.neon_auth_id=b.subject AND u."isActive") AS matches,
    (SELECT count(*)::int FROM public.users) AS roster,
    EXISTS(SELECT 1 FROM public.ovh_test_signup_bindings) AS signup`,
  [seedSource,pins.ledger,target.issuer,target.origin,target.captureDomain]);
  if (state?.seeded!==true || state.matches!==140 || state.roster!==140 || state.signup!==false) throw new Error('Seed-only roster not attested.');
  const [permissions] = await q.query(`SELECT rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls OR NOT rolcanlogin
    OR pg_has_role($1,session_user,'MEMBER') OR has_schema_privilege($1,'public','CREATE')
    OR has_table_privilege($1,'public.users','INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
    OR has_any_column_privilege($1,'public.users','INSERT,UPDATE,REFERENCES')
    OR has_column_privilege($1,'public.users','passwordHash','SELECT')
    OR has_table_privilege($1,'public.user_roles','INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
    OR has_any_column_privilege($1,'public.user_roles','INSERT,UPDATE,REFERENCES')
    OR has_table_privilege($1,'public.ovh_test_signup_bindings','INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
    OR has_any_column_privilege($1,'public.ovh_test_signup_bindings','INSERT,UPDATE,REFERENCES') AS unsafe,
    has_function_privilege($1,'public.ovh_create_test_signup(text,text)','EXECUTE') AS open
    FROM pg_catalog.pg_roles WHERE rolname=$1`,[target.runtimeRole]);
  if (permissions?.unsafe!==false || permissions.open!==false) throw new Error('Signup role is unsafe or already enabled. Reconcile.');
  if (pins.wholeDomain) await q.query(`${signupFunction(true)};
    REVOKE ALL ON FUNCTION public.ovh_create_test_signup(text,text) FROM PUBLIC;`);
  await q.query(`GRANT SELECT ON public.ovh_test_signup_bindings TO "${target.runtimeRole}";
    GRANT EXECUTE ON FUNCTION public.ovh_create_test_signup(text,text) TO "${target.runtimeRole}";`);
  const [grants] = await q.query(`SELECT has_table_privilege($1,'public.ovh_test_signup_bindings','SELECT') AS lookup,
    has_function_privilege($1,'public.ovh_create_test_signup(text,text)','EXECUTE') AS create`,[target.runtimeRole]);
  if (grants?.lookup!==true || grants.create!==true) throw new Error('Exact signup grants not read back.');
  return { source:pins.source, providerProof:pins.providerProof, ledger:pins.ledger, roster:140, ...(pins.wholeDomain ? { signupPolicy: 'capture-domain', seedSource } : {}) };
}
