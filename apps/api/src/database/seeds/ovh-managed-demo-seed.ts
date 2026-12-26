import { createHash } from 'node:crypto';
import type { DataSource, QueryRunner } from 'typeorm';
import { DURABLE_DEMO_ORIGINS, DURABLE_DEMO_SIGN_IN, isDurableDemoEmail } from '../../app/core/auth/ovh-durable-auth';
import { fetchPrivateAuth, PRIVATE_AUTH_SEED_SOCKET } from '../../app/core/auth/ovh-private-auth-transport';
import { assertOvhDurableMarker, DURABLE_MARKER_SQL, ovhDurableTarget } from './ovh-auth-durable-target';

type Target = ReturnType<typeof ovhDurableTarget>;
export type DemoIdentityLookup = (email: string) => string;
export type DemoDataDb = Pick<DataSource, 'getRepository' | 'query' | 'manager'>;
export const demoDataDb = (manager: DataSource['manager']): DemoDataDb => ({
  manager, getRepository: manager.getRepository.bind(manager), query: manager.query.bind(manager),
});
type SeedProvider = { create(email: string): Promise<string>; close(): Promise<void> };
const expectedCount = 140;

class DemoSeedError extends Error {
  constructor(message: string) { super(message); this.name = 'DemoSeedError'; }
}
function need(value: unknown, message: string): asserts value {
  if (!value) throw new DemoSeedError(message);
}
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const syntheticAddress = (target: Target, email: string) => isDurableDemoEmail(email, target.captureDomain);

export function manageSeedProvider(target: Target, operator: string, operatorPassword: string, sharedPassword: string, request = fetch): SeedProvider {
  let session: string | undefined;
  const post = async (path: string, body: object, cookie?: string) => target.privateTransport
    ? fetchPrivateAuth(PRIVATE_AUTH_SEED_SOCKET, path, target.origin, {body, cookie, signal: AbortSignal.timeout(12_000)})
    : request(`${target.issuer}/${path}`, {
    method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(12_000),
    headers: { origin: target.origin, accept: 'application/json', 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
  return {
    async create(email) {
      need(email !== operator && syntheticAddress(target, email), 'Adresse du seed refusée.');
      if (!session) {
        const login = await post('sign-in/email', { email: operator, password: operatorPassword });
        need(login.ok, 'Identité administrative de seed non confirmée.');
        session = login.headers.getSetCookie().map((entry) => entry.split(';')[0])
          .find((entry) => /^__Secure-neon-auth\.session_token=[^;\s]+$/.test(entry));
        need(session, 'Session administrative de seed absente.');
      }
      const res = await post('admin/create-user', { email, password: sharedPassword, name: email.split('@')[0], role: 'user',
        data: { emailVerified: true } }, session);
      need(res.ok, 'Création Better Auth non confirmée ; ne pas adopter ni rejouer ce compte.');
      const out = await res.json() as { user?: { id?: unknown; email?: unknown; emailVerified?: unknown; role?: unknown } };
      const user = out.user;
      need(user?.email === email && user.emailVerified === true && user.role === 'user' &&
        typeof user.id === 'string' && user.id.length > 0 && user.id.length <= 128,
      'Compte fictif ou statut vérifié non attesté par Better Auth ; ne pas poursuivre.');
      return user.id;
    },
    async close() {
      if (!session) return;
      const old = session;
      session = undefined;
      const res = await post('sign-out', {}, old);
      need(res.ok || res.status === 401, 'Fermeture de la session administrative non confirmée.');
    },
  };
}

export async function initializeManagedDemo(q: QueryRunner, target: Target, emails: string[], pins: { source: string; ledger: string; secretVersion: string },
  provider: SeedProvider, fill: (identity: DemoIdentityLookup) => Promise<void>) {
  const plan = [...emails].sort();
  need(plan.length === expectedCount && new Set(plan).size === expectedCount && plan.every((e) => syntheticAddress(target, e)),
    'Le manifeste du seed doit contenir exactement 140 comptes fictifs distincts.');
  need(/^[a-f0-9]{40}$/.test(pins.source) && /^[a-f0-9]{64}$/.test(pins.ledger) && /^[a-zA-Z0-9_-]{12,80}$/.test(pins.secretVersion), 'Reçu de seed absent ou invalide.');
  const digest = hash({ profile: 'small', source: pins.source, ledger: pins.ledger, secretVersion: pins.secretVersion, plan });
  let lock = false;
  try {
    assertOvhDurableMarker(await q.query(DURABLE_MARKER_SQL), target);
    lock = (await q.query(`SELECT CASE WHEN current_schema()='public' THEN pg_try_advisory_lock(17821,32) ELSE FALSE END AS ok`))[0]?.ok === true;
    need(lock, 'Une mutation existe déjà sur la cible du seed.');
    const ledger = await q.query('SELECT name,"timestamp"::text AS timestamp FROM public.migrations ORDER BY id');
    need(ledger.length === 54 && ledger.filter((m: {name: string}) => m.name === 'NeonManagedIdentity1792100000000').length === 1 &&
      ledger[ledger.length - 1]?.name === 'NeonMagicMailAttempt1792120000000' && hash(ledger) === pins.ledger,
    'Registre initial différent du reçu Better Auth exact.');
    const role = target.runtimeRole;
    need(/^[a-z][a-z0-9_]{0,62}$/.test(role), 'Rôle runtime non valide.');
    const [scope] = await q.query(`SELECT rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls OR NOT rolcanlogin
      OR pg_has_role($1, session_user, 'MEMBER') OR has_schema_privilege($1,'public','CREATE')
      OR has_table_privilege($1,'public.users','INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
      OR has_any_column_privilege($1,'public.users','INSERT,UPDATE,REFERENCES')
      OR has_column_privilege($1,'public.users','passwordHash','SELECT') AS unsafe
      FROM pg_catalog.pg_roles WHERE rolname=$1`, [role]);
    need(scope?.unsafe === false, 'Le rôle runtime ne doit pas pouvoir lire les mots de passe ou modifier les identités.');
    const [tables] = await q.query(`SELECT to_regclass('public.ovh_managed_demo_seed') IS NOT NULL AS journal,
        to_regclass('public.ovh_initial_test_contents') IS NOT NULL AS old_seed`);
    need(tables.old_seed === false, 'Cette base a déjà un autre seed durable.');
    if (!tables.journal) {
      const [start] = await q.query(`SELECT EXISTS (SELECT 1 FROM users UNION ALL SELECT 1 FROM user_roles
          UNION ALL SELECT 1 FROM participants UNION ALL SELECT 1 FROM groups UNION ALL SELECT 1 FROM volunteers) AS populated`);
      need(start.populated === false, 'La base candidate ne doit contenir aucun compte ni contenu déjà seedé.');
      await q.startTransaction();
      await q.query(`CREATE TABLE public.ovh_managed_demo_seed (
        singleton boolean PRIMARY KEY CHECK (singleton), status text NOT NULL CHECK (status IN ('pending','complete')),
        source text NOT NULL, plan text NOT NULL, ledger_sha256 text NOT NULL,
        issuer text NOT NULL, origin text NOT NULL, capture_domain text NOT NULL);
        CREATE TABLE public.ovh_managed_demo_pending (email text PRIMARY KEY, subject varchar(128) UNIQUE);
        CREATE TABLE public.ovh_managed_demo_accounts (
          user_id integer PRIMARY KEY REFERENCES public.users(id), email text UNIQUE NOT NULL,
          subject varchar(128) UNIQUE NOT NULL, seed boolean NOT NULL DEFAULT TRUE REFERENCES public.ovh_managed_demo_seed(singleton));
        REVOKE ALL ON public.ovh_managed_demo_seed,public.ovh_managed_demo_pending,public.ovh_managed_demo_accounts FROM PUBLIC;`);
      await q.query(`INSERT INTO public.ovh_managed_demo_seed (singleton,status,source,plan,ledger_sha256,issuer,origin,capture_domain)
        VALUES (TRUE,'pending',$1,$2,$3,$4,$5,$6)`, [pins.source, digest, pins.ledger, target.issuer, target.origin, target.captureDomain]);
      await q.query(`REVOKE EXECUTE ON FUNCTION public.ovh_create_test_signup(text,text) FROM "${role}";
        REVOKE SELECT ON public.ovh_test_signup_bindings FROM "${role}";`);
      const [closed] = await q.query(`SELECT has_function_privilege($1, 'public.ovh_create_test_signup(text,text)', 'EXECUTE') AS signup`, [role]);
      need(closed.signup === false, 'La création d’identités depuis le runtime doit rester fermée.');
      await q.commitTransaction();
    }
    const [receipt] = await q.query(`SELECT status FROM public.ovh_managed_demo_seed
      WHERE singleton AND source=$1 AND plan=$2 AND issuer=$3 AND origin=$4 AND capture_domain=$5`,
    [pins.source, digest, target.issuer, target.origin, target.captureDomain]);
    need(receipt, 'Intention du seed différente du reçu ; ne pas écraser.');
    if (receipt.status === 'complete') {
      const [check] = await q.query(`SELECT count(*)::int AS count FROM public.ovh_managed_demo_accounts b
        JOIN public.users u ON u.id=b.user_id AND u.email=b.email AND u.neon_auth_id=b.subject`);
      need(check.count === expectedCount, 'Le seed terminé ne correspond plus aux associations vérifiées.');
      return 'already-complete';
    }
    const [existing] = await q.query('SELECT EXISTS(SELECT 1 FROM public.users) AS populated');
    need(existing.populated === false, 'Association locale inattendue avant le seed ; intervention nécessaire.');
    const prior: { email: string; subject: string | null }[] = await q.query('SELECT email,subject FROM public.ovh_managed_demo_pending');
    const planSet = new Set(plan);
    need(prior.every(({ email, subject }) => planSet.has(email) && subject), 'Intention Better Auth sans reçu ; réconcilier avant de reprendre.');
    const subjects = new Map(prior.map(({ email, subject }) => [email, subject!]));
    // Commit each claim before the external write. A conflict or a missing
    // response is not evidence that the email may be adopted or tried again.
    for (const email of plan) {
      if (subjects.has(email)) continue;
      await q.query('INSERT INTO public.ovh_managed_demo_pending(email) VALUES($1)', [email]);
      const subject = await provider.create(email);
      need(typeof subject === 'string' && subject.length > 0 && subject.length <= 128, 'Sujet Better Auth non attesté.');
      await q.query('UPDATE public.ovh_managed_demo_pending SET subject=$2 WHERE email=$1 AND subject IS NULL', [email, subject]);
      subjects.set(email, subject);
    }
    await provider.close();
    await q.startTransaction();
    assertOvhDurableMarker(await q.query(DURABLE_MARKER_SQL), target);
    await fill((email) => {
      const subject = subjects.get(email);
      need(subject, 'Le seed local demande un compte hors manifeste.');
      return subject;
    });
    await q.query(`INSERT INTO public.ovh_managed_demo_accounts(user_id,email,subject)
      SELECT u.id,u.email,u.neon_auth_id FROM public.users u
        JOIN public.ovh_managed_demo_pending p ON p.email=u.email AND p.subject=u.neon_auth_id`);
    const [counts] = await q.query(`SELECT (SELECT count(*)::int FROM public.users) AS users,
      (SELECT count(*)::int FROM public.ovh_managed_demo_accounts) AS linked,
      (SELECT count(*)::int FROM public.ovh_managed_demo_pending) AS confirmed`);
    need(counts.users === expectedCount && counts.linked === expectedCount && counts.confirmed === expectedCount,
      'Le nombre de comptes locaux et sujets Better Auth ne concorde pas.');
    await q.query(`GRANT SELECT ON public.ovh_managed_demo_seed,public.ovh_managed_demo_accounts,
      public.user_roles,public.roles TO "${role}";
      GRANT SELECT ("createdAt","updatedAt") ON public.users TO "${role}";
      GRANT SELECT ON public.access_rules, public.access_overrides, public.access_requests,
        public.program_sequences, public.program_sequence_groups, public.program_public_exports,
        public.gathering_group_sequences, public.gathering_groups, public.gathering_repartitions,
        public.gathering_group_teams, public.gathering_group_managers, public.user_group_scopes,
        public.volunteers, public.volunteer_teams, public.volunteer_team_types, public.volunteer_team_memberships,
        public.volunteer_missions, public.volunteer_shifts, public.volunteer_shift_assignments,
        public.volunteer_applications, public.volunteer_team_lodgings, public.host_families,
        public.participant_host_family_assignments, public.participants, public.person_notes,
        public.teams, public.team_participants, public.registration_families TO "${role}";
      UPDATE public.ovh_managed_demo_seed SET status='complete' WHERE singleton;`);
    await q.commitTransaction();
    return 'completed';
  } finally {
    if (q.isTransactionActive) await q.rollbackTransaction();
    try { await provider.close(); } finally {
      if (lock) await q.query('SELECT pg_advisory_unlock(17821,32)');
    }
  }
}

export async function runOvhManagedDemoSeed(dataSource: DataSource, emails: string[], fill: (db: DemoDataDb, identity: DemoIdentityLookup) => Promise<void>) {
  const env = process.env;
  need(env.OVH_AUTH_MANAGED_DEMO_SEED === DURABLE_DEMO_SIGN_IN && env.NEON_AUTH_OVH_DEMO_SIGN_IN === undefined &&
    env.NEON_AUTH_OVH_TEST_SIGNUP === undefined && env.NEON_AUTH_OVH_TEST_SIGNUP_EXPIRES_AT === undefined,
  'Mode de seed OVH distinct, sans ouverture d’inscription, requis.');
  const target = ovhDurableTarget(env);
  need(target.origin === DURABLE_DEMO_ORIGINS[0], 'Origine canonique de la préprod non attestée.');
  const operator = env.OVH_AUTH_MANAGED_DEMO_OPERATOR_EMAIL ?? '';
  const pwd = env.OVH_AUTH_MANAGED_DEMO_OPERATOR_PASSWORD ?? '';
  const password = env.OVH_AUTH_MANAGED_DEMO_PASSWORD ?? '';
  need(syntheticAddress(target, operator) && !emails.includes(operator) && pwd.length >= 24 &&
    /^[A-Za-z0-9]{24,128}$/.test(password) && password !== pwd, 'Secrets privés distincts pour le seed et son opérateur requis.');
  await dataSource.initialize();
  const runner = dataSource.createQueryRunner();
  try {
    await runner.connect();
    const result = await initializeManagedDemo(runner, target, emails, {
      source: env.OVH_AUTH_SOURCE_COMMIT ?? '', ledger: env.OVH_AUTH_INITIAL_LEDGER_SHA256 ?? '',
      secretVersion: env.OVH_AUTH_MANAGED_DEMO_SECRET_VERSION ?? '',
    }, manageSeedProvider(target, operator, pwd, password), (identity) => fill(demoDataDb(runner.manager), identity));
    return { result, accounts: expectedCount };
  } finally {
    await runner.release();
    await dataSource.destroy();
  }
}
