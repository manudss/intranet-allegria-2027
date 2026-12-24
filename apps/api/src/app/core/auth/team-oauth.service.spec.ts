import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TeamToolAccess1792130000000 } from '../../../database/migrations/1792130000000-TeamToolAccess';
import { teamOAuthConfig, teamOAuthRequest, teamToolBridgeAllows, toolRedirect, TeamOAuthService, type TeamClient } from './team-oauth.service';

const origin = 'https://al-ts-123456-api.onrender.com';
const issuer = 'https://ep-fiction.neonauth.us-east-1.aws.neon.tech/allegria_tools_auth_preview/auth';
const clients: TeamClient[] = [{ id: 'fixture-nextcloud', tool: 'nextcloud', callback: 'https://nextcloud.fixture.test/callback' }];
const query = `client_id=fixture-nextcloud&scope=openid%20profile&redirect_uri=${encodeURIComponent(clients[0].callback)}&response_type=code&state=STATE&code_challenge_method=S256&code_challenge=${'a'.repeat(43)}&sig=fixture%2Bbytes`;
const baseEnv = {
  ALEGRIA_TEAM_OAUTH_MODE: 'fictional-probe', PREVIEW_DEPLOYMENT: 'true', NEON_AUTH_BASE_URL: issuer,
  NEON_AUTH_PILOT_EXPIRES_AT: new Date(Date.now() + 3600000).toISOString(), NEON_AUTH_APP_ORIGIN: origin,
  ALEGRIA_TEAM_OAUTH_CLIENTS: JSON.stringify(clients), NODE_ENV: 'test',
};
const mockConfig = () => Object.entries(baseEnv).forEach(([k, v]) => vi.stubEnv(k, v));
afterEach(() => vi.unstubAllEnvs());

describe('SSO équipe et droits outils', () => {
  it('reste désactivé par défaut et refuse une cible ordinaire, expirée ou non isolée', () => {
    expect(() => teamOAuthConfig({})).toThrow();
    for (const overrides of [
      { PREVIEW_DEPLOYMENT: 'false' }, { NEON_AUTH_APP_ORIGIN: 'https://intranet.alegria2027.fr' },
      { NEON_AUTH_PILOT_EXPIRES_AT: '2020-01-01' }, { NEON_AUTH_BASE_URL: issuer.replace('allegria_tools_auth_preview', 'neondb') },
      { ALEGRIA_TEAM_OAUTH_CLIENTS: JSON.stringify([...clients, { ...clients[0], id: 'double-fixture' }]) },
    ]) expect(() => teamOAuthConfig({ ...baseEnv, ...overrides })).toThrow();
    expect(teamOAuthConfig(baseEnv)).toEqual({ origin, issuer, clients });
  });

  it('préserve les octets signés pour Neon et accepte le client, le retour et les seules portées attendues', () => {
    expect(teamOAuthRequest(query, clients)).toEqual({ raw: query, client: clients[0], state: 'STATE', scopes: ['openid', 'profile'] });
    for (const invalid of [
      `${query}&client_id=fixture-nextcloud`, `${query}&state=STATE`, `${query}&resource=https%3A%2F%2Ffixture.test`,
      query.replace('fixture-nextcloud', 'fixture-jitsi'), query.replace('nextcloud.fixture.test', 'elsewhere.fixture.test'),
      query.replace('S256', 'plain'), query.replace('openid', 'email'), query.replace('profile', 'offline_access'),
    ]) expect(() => teamOAuthRequest(invalid, clients)).toThrow();
  });

  it('ne suit que le retour HTTPS enregistré ou le consentement du même hôte', () => {
    const req = teamOAuthRequest(query, clients);
    expect(toolRedirect(`${origin}/api/sso/team/consent?${query}`, req, origin)).toContain('/api/sso/team/consent?');
    expect(toolRedirect(`${clients[0].callback}?state=STATE&code=fixture`, req, origin)).toContain('code=fixture');
    for (const invalid of [
      'https://elsewhere.fixture.test/callback?state=STATE', `${clients[0].callback}/?state=STATE`, `${clients[0].callback}?state=DIFFERENT`,
      `${origin}/api/sso/team/login?${query}`, `${origin}/api/sso/team/consent?state=STATE&client_id=another`,
    ]) expect(() => toolRedirect(invalid, req, origin)).toThrow();
  });

  it('cloisonne la vérification serveur de chaque outil', () => {
    vi.stubEnv('ALEGRIA_NEXTCLOUD_ACCESS_TOKEN', 'a'.repeat(43));
    vi.stubEnv('ALEGRIA_JITSI_ACCESS_TOKEN', 'b'.repeat(43));
    expect(teamToolBridgeAllows('nextcloud', `Bearer ${'a'.repeat(43)}`)).toBe(true);
    expect(teamToolBridgeAllows('jitsi', `Bearer ${'a'.repeat(43)}`)).toBe(false);
    expect(teamToolBridgeAllows('nextcloud', `Bearer ${'é'.repeat(43)}`)).toBe(false);
    expect(teamToolBridgeAllows('mailpit', `Bearer ${'a'.repeat(43)}`)).toBe(false);
  });

  it('refuse famille, mauvais issuer et compte inactif, suit la révocation immédiate en base', async () => {
    mockConfig();
    const pg = new PGlite();
    try {
      await pg.exec(`CREATE TABLE users(id integer PRIMARY KEY, email text NOT NULL, neon_auth_id text UNIQUE, "isActive" boolean NOT NULL);
        INSERT INTO users VALUES (1, 'exemple@fixture.test', 'staff-1', true), (2, 'autre@fixture.test', 'staff-2', false);`);
      const migration = new TeamToolAccess1792130000000();
      await migration.up({ query: (sql: string) => pg.exec(sql) } as never);
      const sso = new TeamOAuthService({ query: async (sql: string, args: string[]) => (await pg.query(sql, args)).rows } as never, {} as never);
      expect(await sso.allowed(issuer, 'staff-1', 'nextcloud')).toBe(false);
      await pg.exec("INSERT INTO team_tool_access VALUES (1, 'nextcloud'), (2, 'nextcloud')");
      expect(await sso.allowed(issuer, 'staff-1', 'nextcloud')).toBe(true);
      expect(await sso.allowed(issuer, 'staff-1', 'jitsi')).toBe(false);
      expect(await sso.allowed(issuer, 'staff-2', 'nextcloud')).toBe(false);
      expect(await sso.allowed(issuer.replace('tools', 'family'), 'staff-1', 'nextcloud')).toBe(false);
      expect(await sso.allowed(issuer, 'exemple@fixture.test', 'nextcloud')).toBe(false);
      await pg.exec("DELETE FROM team_tool_access WHERE user_id=1 AND tool='nextcloud'");
      expect(await sso.allowed(issuer, 'staff-1', 'nextcloud')).toBe(false);
      await migration.down({ query: (sql: string) => pg.exec(sql) } as never);
    } finally { await pg.close(); }
  });

  it('attend un compte autorisé avant de continuer ou de consentir, et ferme la nouvelle session si refusée', async () => {
    mockConfig();
    const req = teamOAuthRequest(query, clients);
    const signOut = vi.fn(async () => []);
    const continueTeamOAuth = vi.fn(async () => `${origin}/api/sso/team/consent?${query}`);
    const consentTeamOAuth = vi.fn(async () => `${clients[0].callback}?state=STATE&error=access_denied`);
    const provider = { signOut, continueTeamOAuth, consentTeamOAuth,
      signIn: async () => ({ user: { id: 'staff-1' }, cookie: 'fixture-cookie', cookies: ['fixture-cookie'] }),
      getSession: async () => ({ id: 'staff-1' }),
    };
    const db = { query: vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([1]).mockResolvedValueOnce([]) };
    const sso = new TeamOAuthService(db as never, provider as never);
    const credentials = { email: 'exemple@fixture.test', password: 'fixture' };
    await expect(sso.start(req, undefined, credentials)).rejects.toThrow();
    expect(continueTeamOAuth).not.toHaveBeenCalled();
    expect(signOut).toHaveBeenCalledWith('fixture-cookie');
    await expect(sso.start(req, undefined, credentials)).resolves.toEqual({ url: `${origin}/api/sso/team/consent?${query}`, cookies: ['fixture-cookie'] });
    expect(continueTeamOAuth).toHaveBeenCalledWith(query, 'fixture-cookie');
    const cookie = '__Secure-neon-auth.session_token=fixture';
    await expect(sso.consent(req, cookie, true)).rejects.toThrow();
    expect(consentTeamOAuth).not.toHaveBeenCalled();
    await expect(sso.consent(req, cookie, false)).resolves.toContain('error=access_denied');
    expect(consentTeamOAuth).toHaveBeenCalledWith(query, cookie, false);
  });
});
