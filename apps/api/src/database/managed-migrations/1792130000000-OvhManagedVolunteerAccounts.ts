import type { MigrationInterface, QueryRunner } from 'typeorm';
import { durableDomainLocalPattern } from '../../app/core/auth/ovh-durable-auth';
import { assertOvhDurableMarker, DURABLE_MARKER_SQL, ovhDurableTarget } from '../seeds/ovh-auth-durable-target';

export class OvhManagedVolunteerAccounts1792130000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    const [mode] = await q.query(`SELECT to_regclass('public.ovh_managed_demo_seed') IS NOT NULL AS managed`);
    if (mode?.managed !== true) throw new Error('Managed demo must be seeded before installing this feature.');
    if (!q.isTransactionActive) throw new Error('A transaction is required for this dedicated migration.');
    const target = ovhDurableTarget();
    assertOvhDurableMarker(await q.query(DURABLE_MARKER_SQL), target);
    const role = target.runtimeRole;
    const broker = 'alegria_auth_preprod_volunteer';
    if (!/^[a-z][a-z0-9_]{0,62}$/.test(role)) throw new Error('Invalid target role.');
    const [facts] = await q.query(`SELECT
      EXISTS(SELECT 1 FROM public.ovh_managed_demo_seed WHERE singleton AND status='complete' AND issuer=$1 AND origin=$2 AND capture_domain=$3) AS seeded,
      has_table_privilege($4,'public.user_roles','INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES') AS broad_roles,
      has_table_privilege($4,'public.users','INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES') AS broad_users,
      (SELECT NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls OR NOT rolcanlogin)
         AND NOT pg_has_role($5, session_user, 'MEMBER') AND NOT pg_has_role($4, $5, 'MEMBER')
         AND NOT has_schema_privilege($5,'public','CREATE') AND NOT has_any_column_privilege($5,'public.users','SELECT,INSERT,UPDATE,REFERENCES')
         AND NOT has_table_privilege($5,'public.user_roles','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
         FROM pg_catalog.pg_roles WHERE rolname=$5) AS broker_scoped`,
      [target.issuer,target.origin,target.captureDomain,role,broker]);
    if (facts?.seeded !== true || facts.broad_roles !== false || facts.broad_users !== false || facts.broker_scoped !== true) throw new Error('Unexpected managed volunteer policy.');
    await q.query(volunteerAccountSql(role, broker, target.branch, target.endpoint, target.database));
  }

  async down(): Promise<void> {
    throw new Error('Refusing to remove managed volunteer bindings; roll back the application image, not the migration.');
  }
}

function volunteerAccountSql(runtimeRole: string, brokerRole: string, branch: string, endpoint: string, database: string): string {
  if (![runtimeRole,brokerRole,database].every((v) => /^[a-z][a-z0-9_]{0,62}$/.test(v)) ||
      !/^br-[a-z0-9-]{1,60}$/.test(branch) || !/^ep-[a-z0-9-]{1,60}$/.test(endpoint)) throw new Error('Invalid volunteer target.');
  if (runtimeRole === brokerRole) throw new Error('The broker role must not be the API role.');
  const role = `"${runtimeRole}"`;
  const broker = `"${brokerRole}"`;
  return `CREATE TABLE public.ovh_managed_volunteer_accounts (
  user_id integer PRIMARY KEY REFERENCES public.users(id),
  volunteer_id integer UNIQUE NOT NULL REFERENCES public.volunteers(id),
  email text UNIQUE NOT NULL,
  subject varchar(128) UNIQUE NOT NULL,
  created_by integer NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON public.ovh_managed_volunteer_accounts FROM PUBLIC;
GRANT SELECT ON public.ovh_managed_volunteer_accounts TO ${role};
CREATE FUNCTION public.ovh_can_add_managed_volunteer(p_actor integer,p_email text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $volunteer$
DECLARE v_domain text;
BEGIN
  SELECT t.capture_domain INTO v_domain FROM public.ovh_neon_auth_durable_target t
    JOIN public.ovh_managed_demo_seed s ON s.singleton AND s.status='complete' AND s.issuer=t.issuer AND s.origin=t.origin
       AND s.capture_domain=t.capture_domain
    WHERE t.singleton AND t.purpose='fictional-ovh-auth-durable-preprod' AND t.runtime_role='${runtimeRole}' AND session_user IN ('${runtimeRole}','${brokerRole}')
      AND current_database()='${database}' AND current_setting('neon.branch_id',true)='${branch}'
      AND current_setting('neon.endpoint_id',true)='${endpoint}';
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.users a JOIN public.ovh_managed_demo_accounts b ON b.user_id=a.id
      JOIN public.user_roles ur ON ur.user_id=a.id JOIN public.roles r ON r.id=ur.role_id
      WHERE a.id=p_actor AND a."isActive" AND a.email=b.email AND a.neon_auth_id=b.subject AND r.code='ADMIN')
    THEN RETURN false; END IF;
  IF p_email IS NULL THEN RETURN true; END IF;
  RETURN length(p_email)<=254 AND p_email=lower(p_email)
    AND length(p_email)-length(replace(p_email,'@',''))=1
    AND length(split_part(p_email,'@',1))<=64 AND split_part(p_email,'@',1) ~ $addr$${durableDomainLocalPattern}$addr$
    AND split_part(p_email,'@',2)=v_domain
    AND NOT EXISTS(SELECT 1 FROM public.users WHERE lower(email)=p_email)
    AND NOT EXISTS(SELECT 1 FROM public.volunteers WHERE lower(email)=p_email);
END
$volunteer$;
CREATE FUNCTION public.ovh_add_managed_volunteer(p_actor integer,p_first text,p_last text,p_email text,p_phone text,p_subject text)
RETURNS TABLE(volunteer_id integer,user_id integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $volunteer$
DECLARE v_id integer; u_id integer; v_role integer;
BEGIN
  IF (p_subject IS NULL AND session_user <> '${runtimeRole}') OR (p_subject IS NOT NULL AND session_user <> '${brokerRole}')
    OR NOT public.ovh_can_add_managed_volunteer(p_actor,CASE WHEN p_subject IS NOT NULL THEN p_email ELSE NULL END)
    OR p_first IS NULL OR char_length(btrim(p_first)) NOT BETWEEN 1 AND 120
    OR p_last IS NULL OR char_length(btrim(p_last)) NOT BETWEEN 1 AND 120
    OR char_length(p_email)>254 OR char_length(p_phone)>40
    OR (p_subject IS NOT NULL AND (p_email IS NULL OR p_subject !~ '^[a-zA-Z0-9_-]{10,128}$'))
    THEN RETURN; END IF;
  IF p_subject IS NOT NULL THEN
    -- The browser and the provider cannot select a business role. This route inserts new bindings only.
    PERFORM pg_advisory_xact_lock(17821,34);
    IF NOT public.ovh_can_add_managed_volunteer(p_actor,p_email) THEN RETURN; END IF;
    SELECT id INTO STRICT v_role FROM public.roles WHERE code='ANIMATOR';
    INSERT INTO public.users(email,neon_auth_id,"isActive") VALUES(p_email,p_subject,true) RETURNING id INTO u_id;
  END IF;
  INSERT INTO public.volunteers("firstName","lastName",email,phone) VALUES(btrim(p_first),btrim(p_last),p_email,p_phone) RETURNING id INTO v_id;
  IF u_id IS NOT NULL THEN
    UPDATE public.volunteers v SET user_id=u_id WHERE v.id=v_id;
    INSERT INTO public.user_roles(user_id,role_id) VALUES(u_id,v_role);
    INSERT INTO public.ovh_managed_volunteer_accounts(user_id,volunteer_id,email,subject,created_by) VALUES(u_id,v_id,p_email,p_subject,p_actor);
  END IF;
  RETURN QUERY SELECT v_id,u_id;
END
$volunteer$;
REVOKE ALL ON FUNCTION public.ovh_can_add_managed_volunteer(integer,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ovh_add_managed_volunteer(integer,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ovh_can_add_managed_volunteer(integer,text) TO ${role}, ${broker};
GRANT EXECUTE ON FUNCTION public.ovh_add_managed_volunteer(integer,text,text,text,text,text) TO ${role}, ${broker};`;
}
