import { MigrationInterface, QueryRunner } from 'typeorm';

export class TeamToolAccess1792210000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    const runtimeRole = process.env.PROD_RUNTIME_ROLE;
    const strict = process.env.ALEGRIA_PRODUCTION_STRICT_DB === 'true';
    if ((strict && !runtimeRole) || (runtimeRole && (!/^[a-z][a-z0-9_]{0,62}$/.test(runtimeRole) || /^(pg_|neon_|neondb_owner$|postgres$)/.test(runtimeRole)))) {
      throw new Error('An explicit distinct least-privilege runtime role is required for tool entitlements.');
    }
    if (runtimeRole) {
      const [role] = await q.query(`SELECT rolname<>current_user AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls) AS scoped
        FROM pg_catalog.pg_roles WHERE rolname=$1`, [runtimeRole]);
      if (role?.scoped !== true) throw new Error('Unexpected database role for tool entitlements.');
    }
    await q.query(`CREATE TABLE public.team_tool_access (
      user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
      tool varchar(16) NOT NULL CHECK (tool IN ('nextcloud','jitsi','mailpit')),
      PRIMARY KEY(user_id,tool)
    )`);
    await q.query('REVOKE ALL ON public.team_tool_access FROM PUBLIC');
    if (runtimeRole) {
      await q.query(`REVOKE ALL ON public.team_tool_access FROM "${runtimeRole}"`);
      await q.query(`GRANT SELECT ON public.team_tool_access TO "${runtimeRole}"`);
      const [privileges] = await q.query(`SELECT has_table_privilege($1,'public.team_tool_access','SELECT') AS can_read,
        has_table_privilege($1,'public.team_tool_access','INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') AS can_change`, [runtimeRole]);
      if (privileges?.can_read !== true || privileges.can_change !== false) {
        throw new Error('Tool entitlement table is not read-only to the API role.');
      }
    }
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE public.team_tool_access');
  }
}
