import { demoEmailDomain } from './demo-email';
import type { DataSource } from 'typeorm';
import { NeonAuth, neonConfig } from '../../app/core/auth/neon-auth';

export const toolsSeedTarget = 'disposable-tools-preview';

export function assertDisposableSeed(env = process.env) {
  const mode = env.NEON_AUTH_SEED_TARGET;
  const { base, origin } = neonConfig(env);
  if (mode === 'ci-fixture' && env.NODE_ENV === 'test' && base === 'http://127.0.0.1:18729/allegria_auth_preview/auth'
      && !env.DATABASE_URL && !env.DATABASE_URL_DIRECT && !env.NEON_DATABASE_URL && env.DB_HOST === 'localhost') return;
  const localProof = env.GITHUB_ACTIONS === 'true' && /^[1-9][0-9]{0,23}$/.test(env.NEON_AUTH_PROOF_RUN_ID ?? '') && origin === 'http://localhost:3000';
  const run = env.NEON_AUTH_PROOF_RUN_ID ?? '';
  const hostedPilot = env.GITHUB_ACTIONS === 'true' && /^[1-9][0-9]{0,23}$/.test(run)
    && new RegExp(`^https://al-na-${run}-api(?:-[a-z0-9]+)?\\.onrender\\.com$`).test(origin);
  const tools = mode === toolsSeedTarget;
  const suitePilot = env.GITHUB_ACTIONS === 'true' && env.GITHUB_REF === 'refs/heads/feat/alegria-tools-proof-runner' &&
    env.NEON_TEAM_PROOF_APPLY === 'isolated-fiction-only' && /^[1-9][0-9]{0,23}$/.test(run) &&
    new RegExp(`^https://al-ts-${run}-api(?:-[a-z0-9]+)?\\.onrender\\.com$`).test(origin);
  const regular = mode === 'disposable-preview' && (localProof || hostedPilot || /^https:\/\/al-pr[1-9][0-9]*-api(?:-[a-z0-9]+)?\.onrender\.com$/.test(origin));
  if (!(tools ? suitePilot : regular) || !env.DATABASE_URL || !env.DATABASE_URL_DIRECT) {
    throw new Error('Seed refused: no confirmed disposable Neon preview target.');
  }
  const database = tools ? 'allegria_tools_auth_preview' : 'allegria_auth_preview';
  const auth = new URL(base);
  const endpoint = auth.hostname.split('.')[0];
  const direct = new URL(env.DATABASE_URL_DIRECT);
  const pooled = new URL(env.DATABASE_URL);
  if (direct.protocol !== 'postgresql:' || pooled.protocol !== 'postgresql:' ||
      direct.hostname.split('.')[0] !== endpoint || pooled.hostname.split('.')[0] !== `${endpoint}-pooler` ||
      [auth.pathname, direct.pathname, pooled.pathname].some((path) => path.split('/')[1] !== database)) {
    throw new Error('Seed refused: preview DB and Neon Auth do not share the dedicated endpoint/database.');
  }
}

export function demoSeedPassword(fixturePassword: string, env = process.env): string {
  if (!env.NEON_AUTH_APP_ORIGIN?.startsWith('https://')) return fixturePassword;
  const password = env.NEON_AUTH_HOSTED_DEMO_SEED_PASSWORD ?? '';
  if (!/^[A-Za-z0-9]{24,128}$/.test(password) || password === fixturePassword) {
    throw new Error('A separate private password is required before seeding an HTTPS preview.');
  }
  return password;
}

export async function assertDisposableDatabase(ds: DataSource) {
  if (process.env.NEON_AUTH_SEED_TARGET === 'ci-fixture') return;
  const [row] = await ds.query('SELECT purpose FROM preview_neon_seed_safety');
  const purpose = process.env.NEON_AUTH_SEED_TARGET === toolsSeedTarget ? 'fictional-tools-preview' : 'fictional-auth-preview';
  if (row?.purpose !== purpose) throw new Error('Seed refused: preview DB marker missing.');
}

export async function linkDemoIdentities(ds: DataSource, password: string) {
  const rows: { id: number; email: string; neon_auth_id: string | null }[] = await ds.query(`
    SELECT u.id, u.email, i.neon_auth_id FROM users u
    LEFT JOIN preview_neon_seed_identities i ON i.email = u.email ORDER BY u.id`);
  const domain = demoEmailDomain();
  if (rows.some(({ email }) => {
    const [handle, actualDomain, extra] = email.split('@');
    return !/^[a-z0-9.-]{1,64}$/.test(handle) || actualDomain !== domain || extra !== undefined;
  })) {
    throw new Error('Seed refused: every account must use the exact fictional domain for this target.');
  }
  const admin = await new NeonAuth().administrator();
  try {
    for (const { id, email, neon_auth_id } of rows) {
      let identity = neon_auth_id;
      if (!identity) {
        // Bind only the immutable ID returned from creating this user on this branch. An
        // existing provider account for the address is not accepted as proof of ownership.
        identity = (await admin.create(email, password)).id;
        await ds.query('INSERT INTO preview_neon_seed_identities(email, neon_auth_id) VALUES ($1,$2)', [email, identity]);
      }
      await ds.query('UPDATE users SET neon_auth_id = $1 WHERE id = $2', [identity, id]);
    }
  } finally {
    await admin.close().catch(() => undefined);
  }
  console.log(`${rows.length} identités fictives liées à Better Auth.`);
}
