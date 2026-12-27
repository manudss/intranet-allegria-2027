import { BadRequestException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { emailVerificationEnabled } from './auth-verification';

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

const stubMail = (mode: string) => {
  for (const [key, value] of Object.entries(profileEnv())) vi.stubEnv(key, value);
  vi.stubEnv('ALEGRIA_PROD_AUTH_MAIL_MODE', mode);
  vi.stubEnv('ALEGRIA_PROD_AUTH_MAIL_SEND_ALLOWED', 'true');
};

const request = (user?: { email?: string }) => ({
  headers: { origin: 'http://127.0.0.1:18729' } as Record<string, string>,
  query: {},
  user,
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

const service = (overrides: Partial<Record<keyof AuthService, unknown>> = {}) =>
  ({
    requestVerificationEmail: vi.fn().mockResolvedValue(undefined),
    requestAuthMail: vi.fn().mockResolvedValue([]),
    resetPassword: vi.fn(),
    finishMagicLink: vi.fn(),
    startSocialLogin: vi.fn(),
    finishSocialLogin: vi.fn(),
    login: vi.fn(),
    loginManaged: vi.fn(),
    logoutManaged: vi.fn(),
  }) as unknown as AuthService;

afterEach(() => vi.unstubAllEnvs());

describe('Validation de l’adresse e-mail', () => {
  it('suit le mode d’envoi : fermée quand aucun fournisseur n’est ouvert', () => {
    for (const [key, value] of Object.entries(profileEnv())) vi.stubEnv(key, value);
    expect(emailVerificationEnabled()).toBe(false);
    stubMail('capture');
    expect(emailVerificationEnabled()).toBe(true);
  });

  it('annonce la méthode seulement quand elle est servie', () => {
    for (const [key, value] of Object.entries(profileEnv())) vi.stubEnv(key, value);
    expect(new AuthController(service()).methods().emailVerification).toBe(false);
    stubMail('capture');
    expect(new AuthController(service()).methods().emailVerification).toBe(true);
  });

  it('répond 404 quand la validation n’est pas servie', async () => {
    for (const [key, value] of Object.entries(profileEnv())) vi.stubEnv(key, value);
    const controller = new AuthController(service());
    await expect(controller.resendVerification({ surface: 'web' }, request({ email: 'moi@exemple.fr' }) as never, response() as never))
      .rejects.toBeInstanceOf(NotFoundException);
  });

  it('exige une session : aucune adresse fournie par l’appelant n’est utilisée', async () => {
    stubMail('capture');
    const auth = service();
    const controller = new AuthController(auth);
    await expect(controller.resendVerification({ surface: 'web' }, request() as never, response() as never))
      .rejects.toBeInstanceOf(UnauthorizedException);
    expect(auth.requestVerificationEmail).not.toHaveBeenCalled();

    await controller.resendVerification(
      { surface: 'web', email: 'autre@exemple.fr' },
      request({ email: 'moi@exemple.fr' }) as never,
      response() as never,
    );
    expect(auth.requestVerificationEmail).toHaveBeenCalledWith('moi@exemple.fr', 'web', 'http://127.0.0.1:18729');
  });

  it('refuse un écran inconnu', async () => {
    stubMail('capture');
    const controller = new AuthController(service());
    await expect(controller.resendVerification({ surface: 'autre' }, request({ email: 'moi@exemple.fr' }) as never, response() as never))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  it('ne délivre aucune session au retour du lien de validation', () => {
    stubMail('capture');
    const controller = new AuthController(service());
    const res = response();
    controller.verifyEmailCallback('web', res as never);
    expect(res.headers['location']).toBe('/accueil?auth=verified');
    expect(res.headers['set-cookie']).toBeUndefined();
  });
});
