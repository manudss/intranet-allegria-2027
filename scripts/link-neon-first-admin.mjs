// The caller owns the transaction and connection. This file does not contact Neon.
// Run only on the approved fresh logical database prepared by the isolated fixture.
export async function linkFirstAdmin(db, plan, { attestConnection } = {}) {
  if (plan?.operation !== 'link-local-admin' || typeof attestConnection !== 'function' || !await attestConnection(plan)) {
    throw new Error('No independently checked clean bootstrap target.');
  }
  return db.transaction(async sql => {
    // Prevent racing bootstrap or another write to the three small fresh tables.
    await sql.query('LOCK TABLE public.users, public.roles, public.user_roles IN SHARE ROW EXCLUSIVE MODE');
    const [stamp] = await sql.query(`SELECT current_database() AS database, purpose, issuer, branch
      FROM public.neon_first_admin_target WHERE singleton`);
    const columns = await sql.query(`SELECT column_name FROM information_schema.columns
      WHERE table_schema='public' AND table_name='users' AND column_name IN ('passwordHash','neon_auth_id')`);
    if (!stamp || stamp.database !== plan.database || stamp.purpose !== 'fictional-clean-neon-admin' ||
        stamp.issuer !== plan.issuer || stamp.branch !== plan.branch || columns.length !== 1 || columns[0].column_name !== 'neon_auth_id') {
      throw new Error('The database is not the exact clean managed identity schema.');
    }
    const users = await sql.query('SELECT id, email, neon_auth_id, "isActive" FROM public.users LIMIT 2');
    const roles = await sql.query(`SELECT ur.user_id, r.code FROM public.user_roles ur JOIN public.roles r ON r.id=ur.role_id LIMIT 2`);
    if (users.length === 1 && users[0].email === plan.mailbox && users[0].neon_auth_id === plan.subject && users[0].isActive === true &&
        roles.length === 1 && roles[0].user_id === users[0].id && roles[0].code === 'ADMIN') return { action: 'already-linked' };
    if (users.length || roles.length) throw new Error('Refusing to replace, adopt or elevate any existing account.');
    const [admin] = await sql.query(`INSERT INTO public.users(email,neon_auth_id,"isActive")
      VALUES ($1,$2,true) RETURNING id`, [plan.mailbox, plan.subject]);
    await sql.query(`INSERT INTO public.roles(code,label) VALUES ('ADMIN','Administrateur') ON CONFLICT (code) DO NOTHING`);
    const [role] = await sql.query(`SELECT id FROM public.roles WHERE code='ADMIN'`);
    await sql.query('INSERT INTO public.user_roles(user_id,role_id) VALUES ($1,$2)', [admin.id, role.id]);
    return { action: 'linked' };
  });
}
