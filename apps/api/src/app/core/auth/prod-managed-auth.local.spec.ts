import { ServiceUnavailableException } from '@nestjs/common';
import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service';
import { AuthTokenGuard } from './auth-token.guard';
import {
  assertManagedTarget,
  assertManagedOrigin,
  attestManagedDatabase,
  MANAGED_OBSERVATION_SQL,
  MANAGED_SESSION_COOKIE,
  managedProfile,
  managedSessionCookie,
  managedSessionIdentity,
  readManagedDatabaseObservation,
  type ManagedDatabaseObservation,
} from './prod-managed-auth';

// Fixtures uniquement : aucune valeur réelle, aucun compte, aucune base jointe.
const issuer = 'https://ep-fiction-prod.neonauth.eu-west-1.aws.neon.tech/allegria_prod_fiction/auth';
const origin = 'https://fiction.example.invalid';
const fictional = (): NodeJS.ProcessEnv => ({
  NODE_ENV: 'test',
  ALEGRIA_PROD_AUTH_BRANCH: 'br-fiction-prod',
  ALEGRIA_PROD_AUTH_ENDPOINT: 'ep-fiction-prod',
  ALEGRIA_PROD_AUTH_DATABASE: 'allegria_prod_fiction',
  ALEGRIA_PROD_AUTH_RUNTIME_ROLE: 'fiction_runtime',
  ALEGRIA_PROD_AUTH_MIGRATION_ROLE: 'fiction_migrator',
  ALEGRIA_PROD_AUTH_ORIGIN: origin,
  ALEGRIA_PROD_AUTH_ISSUER: issuer,
  ALEGRIA_PRODUCTION_STRICT_DB: 'true',
  DATABASE_URL: 'postgresql://fiction_runtime:placeholder@ep-fiction-prod.eu-west-1.aws.neon.tech/allegria_prod_fiction?sslmode=verify-full',
});
const mockEnv = (): NodeJS.ProcessEnv => ({
  ...fictional(),
  ALEGRIA_PROD_AUTH_ISSUER: 'http://127.0.0.1:18729/allegria_prod_fiction/auth',
  ALEGRIA_PROD_AUTH_ORIGIN: 'http://127.0.0.1:18729',
  DATABASE_URL: 'postgresql://fiction_runtime:placeholder@ep-fiction-prod.eu-west-1.aws.neon.tech/allegria_prod_fiction?sslmode=verify-full',
});
const observation: ManagedDatabaseObservation = {
  database: 'allegria_prod_fiction', loginRole: 'fiction_runtime', branch: 'br-fiction-prod',
  endpoint: 'ep-fiction-prod', tls: true,
};

describe("Profil d'identité managée de production : attestation stricte", () => {
  it('accepte la seule cible cohérente et normalise la barre finale de l’issuer', () => {
    expect(managedProfile(fictional())).toEqual({
      branch: 'br-fiction-prod', endpoint: 'ep-fiction-prod', database: 'allegria_prod_fiction',
      runtimeRole: 'fiction_runtime', migrationRole: 'fiction_migrator', issuer, origin,
    });
    expect(managedProfile({ ...fictional(), ALEGRIA_PROD_AUTH_ISSUER: `${issuer}/` })?.issuer).toBe(issuer);
  });

  it('reste fermé sur toute divergence ou contamination d’environnement', () => {
    const divergences: NodeJS.ProcessEnv[] = [
      { ...fictional(), ALEGRIA_PROD_AUTH_ISSUER: undefined },
      { ...fictional(), ALEGRIA_PROD_AUTH_ISSUER: issuer.replace('/allegria_prod_fiction/', '/neondb/') },
      { ...fictional(), ALEGRIA_PROD_AUTH_ISSUER: 'https://ep-autre.neonauth.eu-west-1.aws.neon.tech/allegria_prod_fiction/auth' },
      { ...fictional(), ALEGRIA_PROD_AUTH_ISSUER: issuer.replace('https://', 'http://') },
      { ...fictional(), ALEGRIA_PROD_AUTH_ORIGIN: 'https://fiction.example.invalid:8443' },
      { ...fictional(), ALEGRIA_PROD_AUTH_ORIGIN: 'https://fiction.example.invalid/' },
      { ...fictional(), ALEGRIA_PROD_AUTH_RUNTIME_ROLE: 'fiction_migrator' },
      { ...fictional(), ALEGRIA_PROD_AUTH_RUNTIME_ROLE: 'neondb_owner' },
      { ...fictional(), ALEGRIA_PROD_AUTH_DATABASE: 'postgres' },
      { ...fictional(), DATABASE_URL: fictional().DATABASE_URL?.replace('ep-fiction-prod.', 'ep-fiction-prod-pooler.') },
      { ...fictional(), ALEGRIA_PRODUCTION_STRICT_DB: 'false' },
      { ...fictional(), PREVIEW_DEPLOYMENT: 'true' },
      { ...fictional(), NEON_AUTH_SEED_TARGET: 'durable-ovh-preprod' },
      { ...fictional(), NEON_AUTH_DURABLE_CANARY: 'true' },
      { ...fictional(), DATABASE_URL: 'postgresql://fiction_runtime:placeholder@ep-fiction-prod.eu-west-1.aws.neon.tech/allegria_prod_fiction' },
      { ...fictional(), DATABASE_URL: 'postgresql://fiction_migrator:placeholder@ep-fiction-prod.eu-west-1.aws.neon.tech/allegria_prod_fiction?sslmode=verify-full' },
    ];
    for (const env of divergences) expect(managedProfile(env)).toBeNull();
  });

  it('permits a separate exact mobile origin without accepting a wildcard or cousin origin', () => {
    const env = { ...fictional(), ALEGRIA_PROD_AUTH_CLIENT_ORIGINS: 'https://mobile.fixture.example.invalid' };
    expect(() => assertManagedOrigin(origin, env)).not.toThrow();
    expect(() => assertManagedOrigin('https://mobile.fixture.example.invalid', env)).not.toThrow();
    expect(() => assertManagedOrigin('https://mobile.fixture.example.invalid.evil.invalid', env)).toThrow();
    expect(() => assertManagedOrigin(origin, { ...env, ALEGRIA_PROD_AUTH_CLIENT_ORIGINS: '*' })).toThrow();
  });

  it('requires a verified TLS socket on the actual client used for the query', async () => {
    const query = vi.fn(async () => [{ ...observation, tls: false }]);
    const release = vi.fn(async () => undefined);
    const runner = (authorized: boolean, encrypted = true) => ({
      connect: async () => ({ connection: { stream: { encrypted, authorized } } }), query, release,
    });
    await expect(readManagedDatabaseObservation(runner(false), MANAGED_OBSERVATION_SQL))
      .rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(readManagedDatabaseObservation(runner(true, false), MANAGED_OBSERVATION_SQL))
      .rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(query).not.toHaveBeenCalled();
    await expect(readManagedDatabaseObservation(runner(true), MANAGED_OBSERVATION_SQL)).resolves.toEqual([observation]);
    expect(query).toHaveBeenCalledWith(MANAGED_OBSERVATION_SQL);
    expect(release).toHaveBeenCalledTimes(3);
  });

  it('n’accepte qu’un seul cookie de session fournisseur', () => {
    const cookie = `${MANAGED_SESSION_COOKIE}=fiction-value`;
    expect(managedSessionCookie(`theme=dark; ${cookie}; autre=1`)).toBe(cookie);
    expect(managedSessionCookie(`${cookie}; ${cookie}`)).toBe('');
    expect(managedSessionCookie('theme=dark')).toBe('');
    expect(managedSessionCookie(undefined)).toBe('');
  });

  it('refuse une base observée qui n’est pas la cible attestée, avant toute session', async () => {
    const profile = managedProfile(fictional())!;
    expect(() => assertManagedTarget(profile, observation)).not.toThrow();
    for (const change of [{ branch: 'br-autre' }, { database: 'neondb' }, { endpoint: 'ep-autre' },
      { loginRole: 'fiction_migrator' }, { tls: false }]) {
      expect(() => assertManagedTarget(profile, { ...observation, ...change })).toThrow(ServiceUnavailableException);
    }
    await expect(attestManagedDatabase(profile, async (sql) => {
      expect(sql).toBe(MANAGED_OBSERVATION_SQL);
      return [{ ...observation, branch: 'br-autre' }];
    })).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(attestManagedDatabase(profile, async () => [])).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});

describe('Session managée : fournisseur fictif local et appariement strict', () => {
  let server: Server;
  const seenOrigins: string[] = [];

  beforeAll(async () => {
    server = createServer((request, response) => {
      seenOrigins.push(String(request.headers.origin ?? ''));
      const cookie = String(request.headers.cookie ?? '');
      const send = (status: number, body: unknown) => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(JSON.stringify(body));
      };
      if (!request.url?.startsWith('/allegria_prod_fiction/auth/get-session')) return send(404, {});
      if (cookie === `${MANAGED_SESSION_COOKIE}=fiction-session`) {
        return send(200, { user: { id: 'subject-fiction', email: 'fiction@example.invalid', emailVerified: true }, session: { userId: 'subject-fiction' } });
      }
      if (cookie === `${MANAGED_SESSION_COOKIE}=fiction-unverified`) {
        return send(200, { user: { id: 'subject-fiction', email: 'fiction@example.invalid', emailVerified: false }, session: { userId: 'subject-fiction' } });
      }
      if (cookie === `${MANAGED_SESSION_COOKIE}=fiction-mismatch`) {
        return send(200, { user: { id: 'subject-fiction', email: 'fiction@example.invalid', emailVerified: true }, session: { userId: 'autre-subject' } });
      }
      if (cookie === `${MANAGED_SESSION_COOKIE}=fiction-expired`) return send(401, {});
      if (cookie === `${MANAGED_SESSION_COOKIE}=fiction-boom`) return send(500, {});
      return send(401, {});
    });
    await new Promise<void>((resolve) => server.listen(18729, '127.0.0.1', resolve));
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const service = (rows: { bound?: { id: number }[]; observation?: ManagedDatabaseObservation; roles?: string[] }) => {
    const queries: string[] = [];
    const users = {
      manager: { connection: { createQueryRunner: () => ({
        connect: async () => ({ connection: { stream: { encrypted: true, authorized: (rows.observation ?? observation).tls } } }),
        query: async (sql: string) => { queries.push(sql); return [rows.observation ?? observation]; },
        release: async () => undefined,
      }) } },
      query: async (sql: string) => {
        queries.push(sql);
        if (sql.includes('FROM public.users u')) return rows.bound ?? [];
        throw new Error(`Requête inattendue: ${sql}`);
      },
    };
    const userRoles = { find: async () => (rows.roles ?? ['ADMIN']).map((code) => ({ role: { code } })) };
    return { auth: new AuthService(users as never, userRoles as never, {} as never), queries };
  };

  it('accepte une session fournisseur vérifiée seulement si le compte est rattaché et actif', async () => {
    vi.stubEnv('ALEGRIA_PROD_AUTH_ISSUER', mockEnv().ALEGRIA_PROD_AUTH_ISSUER!);
    vi.stubEnv('ALEGRIA_PROD_AUTH_ORIGIN', mockEnv().ALEGRIA_PROD_AUTH_ORIGIN!);
    vi.stubEnv('ALEGRIA_PROD_AUTH_BRANCH', 'br-fiction-prod');
    vi.stubEnv('ALEGRIA_PROD_AUTH_ENDPOINT', 'ep-fiction-prod');
    vi.stubEnv('ALEGRIA_PROD_AUTH_DATABASE', 'allegria_prod_fiction');
    vi.stubEnv('ALEGRIA_PROD_AUTH_RUNTIME_ROLE', 'fiction_runtime');
    vi.stubEnv('ALEGRIA_PROD_AUTH_MIGRATION_ROLE', 'fiction_migrator');
    vi.stubEnv('ALEGRIA_PRODUCTION_STRICT_DB', 'true');
    vi.stubEnv('DATABASE_URL', mockEnv().DATABASE_URL!);
    try {
      const bound = service({ bound: [{ id: 42 }], roles: ['ADMIN'] });
      await expect(bound.auth.resolveManagedSession(`${MANAGED_SESSION_COOKIE}=fiction-session`))
        .resolves.toEqual({ id: 42, email: 'fiction@example.invalid', roles: ['ADMIN'], emailVerified: true });
      // Une seule attestation de cible par processus, puis appariement par (issuer, subject).
      expect(bound.queries.filter((sql) => sql === MANAGED_OBSERVATION_SQL)).toHaveLength(1);
      expect(bound.queries.some((sql) => sql.includes('neon_auth_issuer = $1'))).toBe(true);

      const unbound = service({ bound: [] });
      await expect(unbound.auth.resolveManagedSession(`${MANAGED_SESSION_COOKIE}=fiction-session`)).resolves.toBeNull();

      // Une adresse non validée n'empêche plus l'entrée : la session le dit, le bandeau le demande.
      await expect(bound.auth.resolveManagedSession(`${MANAGED_SESSION_COOKIE}=fiction-unverified`))
        .resolves.toEqual({ id: 42, email: 'fiction@example.invalid', roles: ['ADMIN'], emailVerified: false });

      for (const cookie of ['fiction-mismatch', 'fiction-expired', 'inconnu']) {
        const auth = service({ bound: [{ id: 42 }] });
        await expect(auth.auth.resolveManagedSession(`${MANAGED_SESSION_COOKIE}=${cookie}`)).resolves.toBeNull();
      }
      await expect(service({}).auth.resolveManagedSession(undefined)).resolves.toBeNull();
      expect(seenOrigins.every((value) => value === 'http://127.0.0.1:18729')).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('reste fermée sans profil attesté et ne contacte alors aucun fournisseur', async () => {
    const { auth } = service({ bound: [{ id: 42 }] });
    await expect(auth.resolveManagedSession(`${MANAGED_SESSION_COOKIE}=fiction-session`)).resolves.toBeNull();
    const profile = managedProfile(mockEnv())!;
    await expect(managedSessionIdentity(profile, `${MANAGED_SESSION_COOKIE}=fiction-boom`))
      .rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('refuse la session si la cible de base ne correspond pas, même avec un cookie valide', async () => {
    vi.stubEnv('ALEGRIA_PROD_AUTH_ISSUER', mockEnv().ALEGRIA_PROD_AUTH_ISSUER!);
    vi.stubEnv('ALEGRIA_PROD_AUTH_ORIGIN', mockEnv().ALEGRIA_PROD_AUTH_ORIGIN!);
    vi.stubEnv('ALEGRIA_PROD_AUTH_BRANCH', 'br-fiction-prod');
    vi.stubEnv('ALEGRIA_PROD_AUTH_ENDPOINT', 'ep-fiction-prod');
    vi.stubEnv('ALEGRIA_PROD_AUTH_DATABASE', 'allegria_prod_fiction');
    vi.stubEnv('ALEGRIA_PROD_AUTH_RUNTIME_ROLE', 'fiction_runtime');
    vi.stubEnv('ALEGRIA_PROD_AUTH_MIGRATION_ROLE', 'fiction_migrator');
    vi.stubEnv('ALEGRIA_PRODUCTION_STRICT_DB', 'true');
    vi.stubEnv('DATABASE_URL', mockEnv().DATABASE_URL!);
    try {
      const { auth } = service({ bound: [{ id: 42 }], observation: { ...observation, tls: false } });
      await expect(auth.resolveManagedSession(`${MANAGED_SESSION_COOKIE}=fiction-session`))
        .rejects.toBeInstanceOf(ServiceUnavailableException);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('Garde HTTP : jeton historique inchangé, session managée fermée par défaut', () => {
  const context = (headers: Record<string, string>) => ({
    switchToHttp: () => ({ getRequest: () => ({ headers }) }),
  }) as never;

  it('refuse sans jeton ni cookie', async () => {
    const guard = new AuthTokenGuard({ resolveToken: async () => null, resolveManagedSession: async () => null } as never);
    await expect(guard.canActivate(context({}))).rejects.toThrow('Token manquant');
  });

  it('ignore le cookie fournisseur quand aucun profil n’est attesté', async () => {
    const resolveManagedSession = vi.fn(async () => ({ id: 42, email: 'fiction@example.invalid', roles: [] }));
    const guard = new AuthTokenGuard({ resolveToken: async () => null, resolveManagedSession } as never);
    await expect(guard.canActivate(context({ cookie: `${MANAGED_SESSION_COOKIE}=fiction-session` })))
      .rejects.toThrow('Token manquant');
    expect(resolveManagedSession).not.toHaveBeenCalled();
  });

  it('accepte la session managée attestée et refuse une session non résolue', async () => {
    vi.stubEnv('ALEGRIA_PROD_AUTH_ISSUER', mockEnv().ALEGRIA_PROD_AUTH_ISSUER!);
    vi.stubEnv('ALEGRIA_PROD_AUTH_ORIGIN', mockEnv().ALEGRIA_PROD_AUTH_ORIGIN!);
    vi.stubEnv('ALEGRIA_PROD_AUTH_BRANCH', 'br-fiction-prod');
    vi.stubEnv('ALEGRIA_PROD_AUTH_ENDPOINT', 'ep-fiction-prod');
    vi.stubEnv('ALEGRIA_PROD_AUTH_DATABASE', 'allegria_prod_fiction');
    vi.stubEnv('ALEGRIA_PROD_AUTH_RUNTIME_ROLE', 'fiction_runtime');
    vi.stubEnv('ALEGRIA_PROD_AUTH_MIGRATION_ROLE', 'fiction_migrator');
    vi.stubEnv('ALEGRIA_PRODUCTION_STRICT_DB', 'true');
    vi.stubEnv('DATABASE_URL', mockEnv().DATABASE_URL!);
    try {
      const request: { headers: Record<string, string>; user?: unknown } = { headers: { cookie: `${MANAGED_SESSION_COOKIE}=fiction-session` } };
      const guard = new AuthTokenGuard({
        resolveToken: async () => null,
        resolveManagedSession: async () => ({ id: 42, email: 'fiction@example.invalid', roles: ['ADMIN'] }),
      } as never);
      await expect(guard.canActivate({ switchToHttp: () => ({ getRequest: () => request }) } as never)).resolves.toBe(true);
      expect(request.user).toEqual({ id: 42, email: 'fiction@example.invalid', roles: ['ADMIN'] });

      const refusing = new AuthTokenGuard({ resolveToken: async () => null, resolveManagedSession: async () => null } as never);
      await expect(refusing.canActivate(context({ cookie: `${MANAGED_SESSION_COOKIE}=fiction-session` })))
        .rejects.toThrow('Session invalide');
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
