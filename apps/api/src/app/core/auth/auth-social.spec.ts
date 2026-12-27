import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { googleEnabled, googleLinkVerifiedEmail } from './auth-social';

const profileEnv = (): Record<string, string> => ({
  ALEGRIA_PROD_AUTH_BRANCH: 'br-fiction-prod',
  ALEGRIA_PROD_AUTH_ENDPOINT: 'ep-fiction-prod',
  ALEGRIA_PROD_AUTH_DATABASE: 'allegria_prod_fiction',
  ALEGRIA_PROD_AUTH_RUNTIME_ROLE: 'fiction_runtime',
  ALEGRIA_PROD_AUTH_MIGRATION_ROLE: 'fiction_migrator',
  ALEGRIA_PROD_AUTH_ORIGIN: 'http://127.0.0.1:18729',
  ALEGRIA_PROD_AUTH_ISSUER: 'http://127.0.0.1:18729/allegria_prod_fiction/auth',
  ALEGRIA_PRODUCTION_STRICT_DB: 'true',
  DATABASE_URL: 'postgresql://fiction_runtime:placeholder@ep-fiction-prod.eu-west-1.aws.neon.tech/allegria_prod_fiction?sslmode=verify-full',
});

const stubGoogle = (link = 'false') => {
  for (const [key, value] of Object.entries(profileEnv())) vi.stubEnv(key, value);
  vi.stubEnv('ALEGRIA_PROD_AUTH_GOOGLE_ENABLED', 'true');
  vi.stubEnv('ALEGRIA_PROD_AUTH_GOOGLE_LINK_EMAIL', link);
};

const request = (overrides: { origin?: string; cookie?: string; query?: Record<string, string> } = {}) => ({
  headers: { origin: 'http://127.0.0.1:18729', ...overrides } as Record<string, string>,
  query: overrides.query ?? {},
});

const response = () => {
  const headers: Record<string, string | string[]> = {};
  return {
    headers,
    setHeader: (name: string, value: string | string[]) => {
      headers[name.toLowerCase()] = value;
    },
    redirect: (status: number, url: string) => {
      headers['location'] = url;
      headers['status'] = String(status);
    },
  };
};

const fakes = () => {
  const users = { query: vi.fn().mockResolvedValue([{ id: 7 }]) };
  const userRoles = { find: vi.fn().mockResolvedValue([{ role: { code: 'ADMIN' } }]) };
  const neon = {
    startSocial: vi.fn().mockResolvedValue('https://compte.example/consentement'),
    exchangeEmailVerifier: vi.fn(),
    signOut: vi.fn().mockResolvedValue([]),
  };
  const attempts = {
    remember: vi.fn().mockResolvedValue(undefined),
    take: vi.fn().mockResolvedValue(''),
  };
  return { users, userRoles, neon, attempts };
};

const service = () => {
  const f = fakes();
  const auth = new AuthService(f.users as never, f.userRoles as never, {} as never, f.neon as never, f.attempts as never);
  return { auth, ...f };
};

afterEach(() => vi.unstubAllEnvs());

describe('Ouverture de la connexion Google', () => {
  it('reste fermée sans drapeau, même avec un profil attesté', () => {
    for (const [key, value] of Object.entries(profileEnv())) vi.stubEnv(key, value);
    expect(googleEnabled()).toBe(false);
    expect(googleLinkVerifiedEmail()).toBe(false);
  });

  it('s’ouvre avec le drapeau et un profil attesté', () => {
    stubGoogle();
    expect(googleEnabled()).toBe(true);
  });

  it('ne rattache par adresse que sur décision explicite', () => {
    stubGoogle('false');
    expect(googleLinkVerifiedEmail()).toBe(false);
    stubGoogle('true');
    expect(googleLinkVerifiedEmail()).toBe(true);
  });

  it('n’expose la route que lorsque le fournisseur est ouvert', async () => {
    for (const [key, value] of Object.entries(profileEnv())) vi.stubEnv(key, value);
    const controller = new AuthController(service().auth);
    expect(controller.methods().google).toBe(false);
    await expect(controller.startSocial({ surface: 'web' }, request() as never, response() as never))
      .rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuse un écran inconnu et une origine étrangère', async () => {
    stubGoogle();
    const controller = new AuthController(service().auth);
    await expect(controller.startSocial({ surface: 'autre' }, request() as never, response() as never))
      .rejects.toBeInstanceOf(BadRequestException);
    await expect(controller.startSocial({ surface: 'web' }, request({ origin: 'https://ailleurs.example' }) as never, response() as never))
      .rejects.toBeInstanceOf(ForbiddenException);
  });

  it('pose la preuve navigateur et renvoie l’URL du fournisseur', async () => {
    stubGoogle();
    const { auth, attempts } = service();
    const controller = new AuthController(auth);
    const res = response();
    const result = await controller.startSocial({ surface: 'mobile' }, request() as never, res as never);
    expect(result.url).toContain('https://');
    expect(String(res.headers['set-cookie'])).toContain('__Host-alegria.magic-attempt=');
    expect(attempts.remember).toHaveBeenCalledWith(expect.anything(), null, 'mobile', 'google');
  });
});

describe('Retour du fournisseur', () => {
  it('ne délivre rien sans preuve navigateur', async () => {
    stubGoogle();
    const { auth, attempts, neon } = service();
    attempts.take.mockResolvedValue(null);
    const controller = new AuthController(auth);
    const res = response();
    await controller.socialCallback('web', request({ query: { neon_auth_session_verifier: 'verifier' } }) as never, res as never);
    expect(res.headers['location']).toBe('/login?auth=google-error');
    expect(neon.exchangeEmailVerifier).not.toHaveBeenCalled();
  });

  it('refuse une identité sans compte Alegria quand le rattachement est fermé', async () => {
    stubGoogle('false');
    const { auth, neon } = service();
    neon.exchangeEmailVerifier.mockResolvedValue({
      user: { id: 'subject-1', email: 'inconnu@exemple.fr', emailVerified: true },
      cookies: ['__Secure-neon-auth.session_token=session; Path=/'],
      cookie: '__Secure-neon-auth.session_token=session',
    });
    vi.spyOn(auth as unknown as { resolveManagedSession: () => Promise<null> }, 'resolveManagedSession')
      .mockResolvedValue(null);
    const controller = new AuthController(auth);
    const res = response();
    await controller.socialCallback('web', request({ query: { neon_auth_session_verifier: 'verifier' } }) as never, res as never);
    expect(res.headers['location']).toBe('/login?auth=google-error');
    expect(neon.signOut).toHaveBeenCalled();
  });

  it('rattache un compte existant quand le fournisseur déclare l’adresse vérifiée', async () => {
    stubGoogle('true');
    const { auth, users, neon } = service();
    neon.exchangeEmailVerifier.mockResolvedValue({
      user: { id: 'subject-1', email: 'benevole@exemple.fr', emailVerified: true },
      cookies: ['__Secure-neon-auth.session_token=session; Path=/'],
      cookie: '__Secure-neon-auth.session_token=session',
    });
    vi.spyOn(auth as unknown as { resolveManagedSession: () => Promise<null> }, 'resolveManagedSession')
      .mockResolvedValue(null);
    const controller = new AuthController(auth);
    const res = response();
    await controller.socialCallback('mobile', request({ query: { neon_auth_session_verifier: 'verifier' } }) as never, res as never);
    expect(users.query).toHaveBeenCalledTimes(1);
    expect(String((users.query.mock.calls[0] as unknown[][])[0])).toContain('neon_auth_id IS NULL');
    expect(res.headers['location']).toBe('/m/');
  });

  it('ne rattache jamais une identité dont l’adresse n’est pas vérifiée', async () => {
    stubGoogle('true');
    const { auth, users, neon } = service();
    neon.exchangeEmailVerifier.mockResolvedValue({
      user: { id: 'subject-1', email: 'benevole@exemple.fr', emailVerified: false },
      cookies: ['__Secure-neon-auth.session_token=session; Path=/'],
      cookie: '__Secure-neon-auth.session_token=session',
    });
    vi.spyOn(auth as unknown as { resolveManagedSession: () => Promise<null> }, 'resolveManagedSession')
      .mockResolvedValue(null);
    const controller = new AuthController(auth);
    const res = response();
    await controller.socialCallback('web', request({ query: { neon_auth_session_verifier: 'verifier' } }) as never, res as never);
    expect(users.query).not.toHaveBeenCalled();
    expect(res.headers['location']).toBe('/login?auth=google-error');
  });
});
