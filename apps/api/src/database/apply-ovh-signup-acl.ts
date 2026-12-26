import { durableDomainLocalPattern } from '../app/core/auth/ovh-durable-auth';
import type { QueryRunner } from 'typeorm';
import { assertOvhDurableMarker, DURABLE_MARKER_SQL, ovhDurableTarget } from './seeds/ovh-auth-durable-target';

export async function applyOvhSignupAcl(q: QueryRunner, target: ReturnType<typeof ovhDurableTarget>) {
  if (!q.isTransactionActive) throw new Error('Dedicated candidate transaction required.');
  assertOvhDurableMarker(await q.query(DURABLE_MARKER_SQL), target);
  const [scope] = await q.query(`SELECT rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls OR NOT rolcanlogin
      OR pg_has_role($1, session_user, 'MEMBER') OR has_schema_privilege($1,'public','CREATE')
      OR has_table_privilege($1,'public.users','INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
      OR has_any_column_privilege($1,'public.users','INSERT,UPDATE,REFERENCES')
      OR has_column_privilege($1,'public.users','passwordHash','SELECT')
      OR has_table_privilege($1,'public.ovh_neon_auth_durable_target','INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER')
      OR has_any_column_privilege($1,'public.ovh_neon_auth_durable_target','INSERT,UPDATE')
      AS unsafe FROM pg_catalog.pg_roles WHERE rolname=$1`, [target.runtimeRole]);
  if (scope?.unsafe !== false) throw new Error('Unsafe signup runtime role.');
  // Role is validated in durableEndpointPair. Check again before using it as an identifier.
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(target.runtimeRole)) throw new Error('Invalid signup runtime role.');
  const role = `"${target.runtimeRole}"`;
  await q.query(`CREATE TABLE public.ovh_test_signup_bindings (
    user_id integer PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
    email varchar(255) UNIQUE NOT NULL, subject varchar(128) UNIQUE NOT NULL
  );
  REVOKE ALL ON public.ovh_test_signup_bindings FROM PUBLIC;
  GRANT USAGE ON SCHEMA public TO ${role};
  GRANT SELECT (id,email,neon_auth_id,"isActive") ON public.users TO ${role};
  GRANT SELECT ON public.ovh_test_signup_bindings TO ${role};
  ${signupFunction(false)};
  REVOKE ALL ON FUNCTION public.ovh_create_test_signup(text,text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.ovh_create_test_signup(text,text) TO ${role};`);
}

// The broad domain policy is installed only as a separate post-seed operation.
// Both versions protect existing users and only insert a roleless exact binding.
export function signupFunction(wholeDomain: boolean): string {
  const wrongAddress = wholeDomain
    ? `length(p_email)-length(replace(p_email,'@',''))<>1 OR length(split_part(p_email,'@',1))>64
       OR split_part(p_email,'@',1) !~ $addr$${durableDomainLocalPattern}$addr$`
    : `p_email !~ '^recette-[a-z0-9-]{1,42}@[a-z0-9.-]+$'`;
  return `CREATE ${wholeDomain ? 'OR REPLACE ' : ''}FUNCTION public.ovh_create_test_signup(p_email text, p_subject text) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $signup$
  DECLARE v_id integer; expected_domain text;
  BEGIN
    ${wholeDomain ? `IF NOT EXISTS (SELECT 1 FROM public.ovh_managed_demo_seed WHERE singleton AND status='complete') THEN RETURN NULL; END IF;` : ''}
    SELECT capture_domain INTO STRICT expected_domain FROM public.ovh_neon_auth_durable_target
      WHERE singleton AND purpose='fictional-ovh-auth-durable-preprod';
    IF p_email IS NULL OR length(p_email) > 254 OR ${wrongAddress}
       OR split_part(p_email, '@', 2) IS DISTINCT FROM expected_domain
       OR p_subject IS NULL OR length(p_subject) NOT BETWEEN 1 AND 128 THEN RETURN NULL; END IF;
    SELECT b.user_id INTO v_id FROM public.ovh_test_signup_bindings b
      JOIN public.users u ON u.id=b.user_id WHERE b.email=p_email AND b.subject=p_subject
        AND u.email=p_email AND u.neon_auth_id=p_subject AND u."isActive";
    IF FOUND THEN RETURN v_id; END IF;
    -- Never adopt, update or attach a role/profile to a preexisting account.
    INSERT INTO public.users (email, neon_auth_id, "isActive") VALUES (p_email, p_subject, true)
      ON CONFLICT DO NOTHING RETURNING id INTO v_id;
    IF v_id IS NULL THEN RETURN NULL; END IF;
    INSERT INTO public.ovh_test_signup_bindings (user_id,email,subject) VALUES (v_id,p_email,p_subject);
    RETURN v_id;
  END
  $signup$`;
}
