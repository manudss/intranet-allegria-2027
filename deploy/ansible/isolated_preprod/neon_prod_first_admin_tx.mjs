// First Alegria admin transaction. The caller must derive the verified subject from
// the pinned managed provider, not from input fields sent by a client.
export async function provisionFirstAdmin(db, expected, identity) {
  const need = (v) => { if (!v) throw new Error('First managed administrator bootstrap refused'); };
  const email=expected.email;
  const issuer=expected.issuer;
  const subject=identity?.subject;
  need(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email===email.toLowerCase() && email.length<=254);
  need(/^https:\/\/ep-[a-z0-9-]+[.]neonauth(?:[.]c-[0-9]+)?[.][a-z0-9-]+[.][a-z0-9-]+[.]neon[.]tech\/[a-z0-9_]+\/auth$/.test(issuer));
  need(identity.issuer===issuer && identity.email===email && identity.emailVerified===true &&
    typeof subject==='string' && /^[\x21-\x7e]{1,128}$/.test(subject));
  await db.query('SELECT pg_advisory_xact_lock(72790427)');
  const {rows:[state]}=await db.query(`SELECT current_database() AS db, current_user AS role,
    current_setting('neon.branch_id',true) AS branch,current_setting('neon.endpoint_id',true) AS endpoint,
    (SELECT count(*)::int FROM public.users) AS users,
    (SELECT count(*)::int FROM public.user_roles) AS assignments`);
  need(state.db===expected.database && state.role===expected.migrator && state.branch===expected.branch &&
    state.endpoint===expected.endpoint && state.users===0 && state.assignments===0);
  await db.query(`INSERT INTO public.roles (code,label) VALUES ('ADMIN','Administrateur') ON CONFLICT (code) DO NOTHING`);
  const {rows:[u]}=await db.query(`INSERT INTO public.users (email,"passwordHash","isActive",neon_auth_issuer,neon_auth_id)
    VALUES ($1,'managed-account-no-legacy-password',true,$2,$3) RETURNING id`,[email,issuer,subject]);
  need(Number.isInteger(u?.id) && u.id>0);
  const {rowCount}=await db.query(`INSERT INTO public.user_roles (user_id,role_id)
    SELECT $1,id FROM public.roles WHERE code='ADMIN'`,[u.id]);
  need(rowCount===1);
  return u.id;
}
