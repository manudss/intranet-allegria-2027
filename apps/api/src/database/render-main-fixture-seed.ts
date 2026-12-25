import { createHash } from 'node:crypto';
import { RENDER_MAIN_FIXTURE_DB, RENDER_TEST_PURPOSE, revisionPattern } from '../app/config/render-main-release';

type PgQuery = (sql: string, args?: unknown[]) => Promise<Record<string, unknown>[]>;

export async function fixtureIdentityMigration(query: PgQuery, source: string, intent: string) {
  const [bound] = await query(`SELECT current_database() AS db, current_user AS role, state, source, intent
    FROM alegria_render_control.release WHERE singleton`);
  if (bound?.db !== RENDER_MAIN_FIXTURE_DB || bound.role !== 'fixture_user' || bound.state !== 'fresh' ||
      bound.source !== source || bound.intent !== intent || (await query('SELECT 1 FROM public.users LIMIT 1')).length) {
    throw new Error('Closed migration target refused.');
  }
  await query('ALTER TABLE public.users ADD COLUMN neon_auth_id varchar(128) UNIQUE');
  await query('ALTER TABLE public.users ALTER COLUMN "passwordHash" DROP NOT NULL');
}

// Called inside one transaction on the disposable CI database. This starter set has
// no users, passwords, identities, email addresses or provider calls.
export async function seedRenderMainFixture(query: PgQuery, source: string, intent: string) {
  if (!revisionPattern.test(source) || !/^[1-9][0-9]{0,19}\.[1-9][0-9]{0,5}$/.test(intent)) throw new Error('Invalid fixture intent.');
  const witness = await query(`SELECT current_database() AS db, current_user AS role, purpose, source, intent, state
    FROM alegria_render_control.release WHERE singleton FOR UPDATE`);
  const w = witness[0];
  if (witness.length !== 1 || w.db !== RENDER_MAIN_FIXTURE_DB || w.role !== 'fixture_user' ||
      w.purpose !== RENDER_TEST_PURPOSE || w.source !== source || w.intent !== intent || w.state !== 'migrated') {
    throw new Error('Seed refused: unrelated or already consumed fixture.');
  }
  const [before] = await query(`SELECT NOT EXISTS(SELECT FROM public.users) AND NOT EXISTS(SELECT FROM public.groups)
    AND NOT EXISTS(SELECT FROM public.participants) AND NOT EXISTS(SELECT FROM public.volunteers)
    AND to_regnamespace('neon_auth') IS NULL AS empty`);
  if (before?.empty !== true) throw new Error('Seed refused: fixture data or Auth schema already exists.');
  const references = `SELECT jsonb_build_object(
    'roles', (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM public.roles r),
    'access', (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.access_rules a),
    'teamTypes', (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.volunteer_team_types t),
    'documentCategories', (SELECT jsonb_agg(to_jsonb(d) ORDER BY d.id) FROM public.document_categories d),
    'healthPresets', (SELECT jsonb_agg(to_jsonb(h) ORDER BY h.id) FROM public.health_follow_groups h)
    )::text AS refs`;
  const [referenceBefore] = await query(references);
  if (typeof referenceBefore?.refs !== 'string' || !referenceBefore.refs.includes('"TREATMENT"')) throw new Error('Missing migration references.');

  const [group] = await query(`INSERT INTO public.groups(name,notes) VALUES ('Groupe fictif Render','Recette sans données réelles') RETURNING id`);
  await query(`INSERT INTO public.participants("firstName","lastName","dateOfBirth",sex,group_id)
    VALUES ('Ari','Exemple fictif','2012-01-01','UNDISCLOSED',$1), ('Noa','Exemple fictif','2013-01-01','UNDISCLOSED',$1)`, [group.id]);
  await query(`INSERT INTO public.volunteers("firstName","lastName",group_id)
    VALUES ('Sacha','Exemple fictif',$1)`, [group.id]);

  const [referenceAfter] = await query(references);
  const [counts] = await query(`SELECT (SELECT count(*)::int FROM public.groups) AS groups,
    (SELECT count(*)::int FROM public.participants) AS participants, (SELECT count(*)::int FROM public.volunteers) AS volunteers,
    (SELECT count(*)::int FROM public.users) AS accounts, to_regnamespace('neon_auth') IS NULL AS auth_absent`);
  if (referenceAfter.refs !== referenceBefore.refs || counts.groups !== 1 || counts.participants !== 2 || counts.volunteers !== 1 ||
      counts.accounts !== 0 || counts.auth_absent !== true) throw new Error('Fixture or reference rows did not validate.');
  const marker = 'sha256:' + createHash('sha256').update(JSON.stringify([RENDER_TEST_PURPOSE, source, intent, referenceBefore.refs, counts])).digest('hex');
  const [final] = await query(`WITH saved AS (UPDATE alegria_render_control.release SET state='seed-complete', marker=$1
    WHERE singleton AND state='migrated' AND source=$2 AND intent=$3 RETURNING marker) SELECT marker FROM saved`, [marker, source, intent]);
  if (final?.marker !== marker) throw new Error('Fixture receipt not recorded.');
  return marker;
}
