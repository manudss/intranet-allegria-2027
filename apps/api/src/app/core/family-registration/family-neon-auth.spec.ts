import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { FamilyRegistration1790600000000 } from '../../../database/migrations/1790600000000-FamilyRegistration';
import { FamilyNeonIdentity1792120000000 } from '../../../database/migrations/1792120000000-FamilyNeonIdentity';
import { FamilyNeonAccess, familyBrowserCookie, familyNeonConfig, familyUpstreamCookie } from './family-neon-auth';

const mail = 'famille-a@test.alegria2027.fr';
const family = { id: 'family-provider-id', email: mail, emailVerified: true };
const providerCookie = '__Secure-neon-auth.session_token=fake-fixture-session';
const familyCookie = '__Secure-alegria.family_session=fake-fixture-session';
const baseline = {
  FAMILY_AUTH_MODE: 'neon-preview', PREVIEW_DEPLOYMENT: 'true', NEON_AUTH_EMAIL_LINKS_MODE: 'capture',
  NEON_AUTH_APP_ORIGIN: 'https://al-na-12300001-api.onrender.com',
  NEON_AUTH_BASE_URL: 'https://ep-staff.neonauth.eu-central-1.aws.neon.tech/allegria_auth_preview/auth',
  NEON_AUTH_FAMILY_BASE_URL: 'https://ep-family.neonauth.eu-central-1.aws.neon.tech/allegria_family_auth_preview/auth',
};

describe('Fictional family magic-link authorization', () => {
  let pg: PGlite;
  let access: FamilyNeonAccess;
  const neon = {
    requestMagicLink: vi.fn(async (..._args: string[]) => []),
    finishMagicLink: vi.fn(async (..._args: unknown[]) => ({ user: family, cookie: providerCookie })),
    getSession: vi.fn(async (cookie: string) => cookie === providerCookie ? family : null),
    signOut: vi.fn(async (..._args: string[]) => []),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    for (const [key, value] of Object.entries(baseline)) vi.stubEnv(key, value);
    pg = new PGlite();
    const runner = { query: (sql: string) => pg.exec(sql) } as never;
    await new FamilyRegistration1790600000000().up(runner);
    await new FamilyNeonIdentity1792120000000().up(runner);
    const query = async (sql: string, params: unknown[] = []) => (await pg.query(sql, params)).rows;
    const db = { query, transaction: (fn: (m: {query: typeof query}) => Promise<unknown>) => pg.transaction((tx) =>
      fn({query: async (sql, params = []) => (await tx.query(sql, params)).rows})) };
    access = new FamilyNeonAccess(db as never, neon as never);
  });
  afterEach(async () => { await pg?.close(); vi.unstubAllEnvs(); });

  it('requires an explicit disposable preview and a distinct family provider', () => {
    expect(familyNeonConfig(baseline).base).toBe(baseline.NEON_AUTH_FAMILY_BASE_URL);
    expect(() => familyNeonConfig({...baseline, PREVIEW_DEPLOYMENT: 'false'})).toThrow();
    expect(() => familyNeonConfig({...baseline, NEON_AUTH_APP_ORIGIN: 'https://alegria2027.fr'})).toThrow();
    expect(() => familyNeonConfig({...baseline, NEON_AUTH_FAMILY_BASE_URL: baseline.NEON_AUTH_BASE_URL.replace('allegria_auth_preview','allegria_family_auth_preview')})).toThrow();
  });

  it('does not send to a real inbox or create a dossier before the link is verified', async () => {
    await access.send('famille@example.org');
    expect(neon.requestMagicLink).not.toHaveBeenCalled();
    await access.send(mail);
    expect(neon.requestMagicLink).toHaveBeenCalledWith(mail, `${baseline.NEON_AUTH_APP_ORIGIN}/api/public/family-space/magic/callback`, `${baseline.NEON_AUTH_APP_ORIGIN}/familles/espace-famille?connexion=lien-invalide`);
    expect((await pg.query('SELECT id FROM registration_families')).rows).toEqual([]);
    await expect(access.firstVerifiedFamily({...family, emailVerified:false})).rejects.toThrow();
    await expect(access.owner(familyCookie)).rejects.toThrow();
    expect(await access.complete('verifier-fixture')).toContain(`${familyCookie}; Path=/api/public/family-space; HttpOnly; Secure`);
    const id = await access.owner(familyCookie);
    expect((await pg.query('SELECT email FROM registration_families WHERE id=$1', [id])).rows).toEqual([{email:mail}]);
    expect(await access.firstVerifiedFamily(family)).toBe(id);
    expect((await pg.query('SELECT digest FROM registration_sessions')).rows).toEqual([]);
  });

  it('keeps the existing fictitious dossier and rejects replacement of its provider subject or changed email', async () => {
    const id = randomUUID();
    await pg.query('INSERT INTO registration_families(id,email,dossier) VALUES($1,$2,$3)', [id, mail, {id, retained:true}]);
    expect(await access.firstVerifiedFamily(family)).toBe(id);
    expect((await pg.query('SELECT dossier FROM registration_families WHERE id=$1', [id])).rows).toEqual([{dossier:{id,retained:true}}]);
    await expect(access.firstVerifiedFamily({...family,id:'foreign-provider-id'})).rejects.toThrow();
    await expect(access.firstVerifiedFamily({...family,email:'other@test.alegria2027.fr'})).rejects.toThrow();
    await pg.query('UPDATE registration_families SET family_auth_disabled=true WHERE id=$1', [id]);
    await expect(access.firstVerifiedFamily(family)).rejects.toThrow();
    await expect(access.owner(familyCookie)).rejects.toThrow();
  });

  it('does not accept staff, ambiguous or legacy family cookies as the provider session', () => {
    expect(familyUpstreamCookie(providerCookie)).toBe('');
    expect(familyUpstreamCookie(`alegria_family=old; ${familyCookie}; ${familyCookie}`)).toBe('');
    expect(familyUpstreamCookie(`${providerCookie}; ${familyCookie}`)).toBe(providerCookie);
    expect(familyBrowserCookie(providerCookie)).not.toContain(upstreamName());
  });
});
function upstreamName() { return '__Secure-neon-auth.session_token'; }
