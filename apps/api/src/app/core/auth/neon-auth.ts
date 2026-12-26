import {
  ConflictException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';

import { assertIdentityWritesEnabled, durableDemoSignInTarget, durableEndpointPair, isDurableAuthCanary, durableSignupEnabled, durableSignupUsesOtp, isDurableSignupAddress } from './ovh-durable-auth';

const SESSION = '__Secure-neon-auth.session_token';
const COOKIE_NAME = /^__Secure-neon-auth\.(session_token|session_data|dont_remember)$/;
const MAIL_VALUE = /^[A-Za-z0-9._~+%:/=-]{1,2048}$/;
const PREVIEW_MAIL_ORIGIN = /^https:\/\/al-(?:na-[1-9][0-9]{0,23}|pr[1-9][0-9]{0,5}(?:-neon)?)-api(?:-[a-z0-9]+)?\.onrender\.com$/;

export function validMailValue(value: unknown): value is string {
  return typeof value === 'string' && MAIL_VALUE.test(value);
}

export function authMailEnabled(env: NodeJS.ProcessEnv = process.env) {
  if (isDurableAuthCanary(env)) return false;
  // No implicit sending on the production or persistent preproduction paths.
  return env.PREVIEW_DEPLOYMENT === 'true' && env.NEON_AUTH_EMAIL_LINKS_MODE === 'capture' &&
    PREVIEW_MAIL_ORIGIN.test(env.NEON_AUTH_APP_ORIGIN ?? '');
}

export function neonCookie(header: string | undefined): string {
  // Neither application cookies nor the provider's cached session_data are sent upstream.
  const values = (header ?? '').split(';').map((piece) => piece.trim())
    .filter((piece) => piece.startsWith(`${SESSION}=`));
  return values.length === 1 && /^[\x21-\x7e]+$/.test(values[0]) ? values[0] : '';
}

export function browserCookies(headers: Headers): string[] {
  return headers.getSetCookie().flatMap((raw) => {
    const [cookie, ...attrs] = raw.split(';').map((x) => x.trim());
    const name = cookie.split('=')[0];
    if (!COOKIE_NAME.test(name) || name.endsWith('.session_data')) return [];
    const lifetime = attrs.filter((attr) => /^(?:max-age|expires)=/i.test(attr));
    // Host-only, same-origin session shared by the intranet and /m/; the provider owns the value.
    return [[cookie, 'Path=/', 'HttpOnly', 'Secure', 'SameSite=Strict', ...lifetime].join('; ')];
  });
}

export function neonConfig(env: NodeJS.ProcessEnv = process.env) {
  if (isDurableAuthCanary(env) && !durableEndpointPair(env, false)) {
    throw new ServiceUnavailableException('Configuration de recette Neon invalide.');
  }
  const value = env.NEON_AUTH_BASE_URL;
  const origin = env.NEON_AUTH_APP_ORIGIN;
  if (!value || !origin) throw new ServiceUnavailableException('Connexion Neon non configurée.');
  const url = new URL(value);
  const app = new URL(origin);
  const mock = env.NODE_ENV === 'test' && url.origin === 'http://127.0.0.1:18729';
  if ((!mock && (url.protocol !== 'https:' || !/^ep-[a-z0-9-]+\.neonauth(?:\.c-[0-9]+)?\.[a-z0-9-]+\.[a-z0-9-]+\.neon\.tech$/.test(url.hostname) || !!url.port)) ||
    !/^\/[A-Za-z0-9_-]+\/auth\/?$/.test(url.pathname) || url.username || url.password || url.search || url.hash ||
    origin !== app.origin || (app.protocol !== 'https:' && (app.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(app.hostname)))) {
    throw new ServiceUnavailableException('Configuration de connexion Neon invalide.');
  }
  return { base: url.href.replace(/\/$/, ''), origin };
}

export type NeonIdentity = { id: string; email: string; emailVerified?: boolean };
interface SessionResponse { user?: NeonIdentity; session?: { userId?: string } }

function identity(data: { user?: NeonIdentity } | null): NeonIdentity | null {
  const user = data?.user;
  return typeof user?.id === 'string' && user.id.length > 0 && user.id.length <= 128 &&
    typeof user.email === 'string' ? user : null;
}

@Injectable()
export class NeonAuth {
  private async request(path: string, options: { body?: Record<string, unknown>; cookie?: string; proxy?: boolean } = {}) {
    const { base, origin } = neonConfig();
    try {
      return await fetch(`${base}/${path}`, {
        method: options.body ? 'POST' : 'GET',
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(8_000),
        headers: {
          origin,
          accept: 'application/json',
          ...(options.body ? { 'content-type': 'application/json' } : {}),
          ...(options.cookie ? { cookie: options.cookie } : {}),
          ...(options.proxy ? { 'x-neon-auth-middleware': 'true' } : {}),
        },
        body: options.body ? JSON.stringify(options.body) : undefined,
      });
    } catch {
      throw new ServiceUnavailableException('Le service de connexion est indisponible.');
    }
  }

  async signIn(email: string, password: string) {
    if (!durableDemoSignInTarget()) assertIdentityWritesEnabled();
    return this.passwordSession(email, password);
  }

  async beginTestSignup(email: string, password: string) {
    this.assertTestAddress(email);
    const { origin } = neonConfig();
    const response = await this.request('sign-up/email', { body: {
      email, password, name: 'Compte de recette', callbackURL: `${origin}/api/auth/test-account`,
    } });
    if (!response.ok) throw new UnauthorizedException('Inscription de recette non confirmée.');
    // Never send a signup-time session to the browser, even on provider misconfiguration.
    const cookie = neonCookie(response.headers.getSetCookie().map((x) => x.split(';')[0]).join('; '));
    if (cookie) {
      await this.signOut(cookie);
      throw new ServiceUnavailableException('La vérification du compte de recette est mal configurée.');
    }
  }

  async verifyTestAccount(email: string, otp: string) {
    this.assertTestAddress(email);
    if (!durableSignupUsesOtp() || !/^[0-9]{6}$/.test(otp)) throw new UnauthorizedException('Vérification de recette indisponible.');
    const response = await this.request('email-otp/verify-email', { body: { email, otp } });
    if (!response.ok) throw new UnauthorizedException('Code de vérification non confirmé.');
    const cookie = neonCookie(response.headers.getSetCookie().map((x) => x.split(';')[0]).join('; '));
    if (cookie) {
      await this.signOut(cookie);
      throw new ServiceUnavailableException('Session inattendue après vérification ; reconnectez-vous.');
    }
    const out = await response.json().catch(() => null) as { status?: boolean; user?: { email?: string; emailVerified?: boolean } } | null;
    if (out?.status !== true || out.user?.email !== email || out.user.emailVerified !== true) {
      throw new UnauthorizedException('Compte vérifié non confirmé.');
    }
  }

  async signInTestAccount(email: string, password: string) {
    this.assertTestAddress(email);
    const session = await this.passwordSession(email, password);
    const verified = await this.getSession(session.cookie).catch(() => null);
    if (!verified || verified.id !== session.user.id || verified.email !== email || verified.emailVerified !== true) {
      await this.signOut(session.cookie);
      throw new UnauthorizedException('Compte de recette non vérifié.');
    }
    return { user: verified, cookies: session.cookies, cookie: session.cookie };
  }

  private assertTestAddress(email: string) {
    if (!durableSignupEnabled() || !isDurableSignupAddress(email)) {
      throw new UnauthorizedException('Adresse de recette non autorisée.');
    }
  }

  private async passwordSession(email: string, password: string) {
    const response = await this.request('sign-in/email', { body: { email, password } });
    if ([400, 401, 403].includes(response.status)) throw new UnauthorizedException('Email ou mot de passe invalide');
    const data = await response.json().catch(() => null);
    const user = identity(data);
    const cookies = browserCookies(response.headers);
    const cookie = neonCookie(cookies.find((part) => part.startsWith(`${SESSION}=`))?.split(';')[0]);
    if (!response.ok || !user || !cookie) throw new ServiceUnavailableException('Connexion Neon indisponible.');
    return { user, cookies, cookie };
  }

  async requestPasswordReset(email: string, redirectTo: string) {
    assertIdentityWritesEnabled();
    const response = await this.request('request-password-reset', { body: { email, redirectTo }, proxy: true });
    if (!response.ok) throw new ServiceUnavailableException('Envoi du lien indisponible.');
  }

  async resetPassword(token: string, newPassword: string): Promise<boolean> {
    assertIdentityWritesEnabled();
    const response = await this.request('reset-password', { body: { token, newPassword }, proxy: true });
    if (response.status === 400 || response.status === 401 || response.status === 403) return false;
    if (!response.ok) throw new ServiceUnavailableException('Réinitialisation indisponible.');
    return true;
  }

  async requestMagicLink(email: string, callbackURL: string, errorCallbackURL: string) {
    assertIdentityWritesEnabled();
    const response = await this.request('sign-in/magic-link', { body: { email, callbackURL, errorCallbackURL }, proxy: true });
    if (!response.ok) throw new ServiceUnavailableException('Envoi du lien indisponible.');
  }

  async exchangeMagicLink(verifier: string) {
    // The provider's email-link verifier is distinct from the social OAuth challenge.
    // Callers must consume the server-side Alegria browser proof before this exchange.
    if (isDurableAuthCanary()) return null;
    if (!validMailValue(verifier) || !verifier.startsWith('ml-')) return null;
    const query = new URLSearchParams({ neon_auth_session_verifier: verifier, disableCookieCache: 'true' });
    const response = await this.request(`get-session?${query}`, { proxy: true });
    if ([400, 401, 403].includes(response.status)) return null;
    if (!response.ok) throw new ServiceUnavailableException('Connexion par lien indisponible.');
    const cookies = browserCookies(response.headers);
    const cookie = neonCookie(cookies.find((part) => part.startsWith(`${SESSION}=`))?.split(';')[0]);
    if (!cookie) return null;
    const user = await this.getSession(cookie).catch(() => null);
    if (!user) {
      await this.signOut(cookie).catch(() => undefined);
      return null;
    }
    return { user, cookies, cookie };
  }

  async getSession(cookie: string): Promise<NeonIdentity | null> {
    if (!cookie) return null;
    const response = await this.request('get-session?disableCookieCache=true', { cookie });
    if ([401, 403].includes(response.status)) return null;
    if (!response.ok) throw new ServiceUnavailableException('Session Neon indisponible.');
    const data: SessionResponse | null = await response.json().catch(() => null);
    const user = identity(data);
    return user && data?.session?.userId === user.id ? user : null;
  }

  async signOut(cookie: string): Promise<string[]> {
    if (cookie) {
      const response = await this.request('sign-out', { body: {}, cookie });
      if (!response.ok && response.status !== 401) {
        throw new ServiceUnavailableException('Déconnexion Neon indisponible.');
      }
    }
    return [`${SESSION}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`];
  }

  async administrator() {
    assertIdentityWritesEnabled();
    const email = process.env.NEON_AUTH_SERVICE_EMAIL;
    const password = process.env.NEON_AUTH_SERVICE_PASSWORD;
    if (!email || !password) throw new ServiceUnavailableException('Gestion des comptes Neon non configurée.');
    const { cookie } = await this.signIn(email, password).catch(() => {
      throw new ServiceUnavailableException('Gestion des comptes Neon indisponible.');
    });
    return {
      create: async (email: string, password: string): Promise<NeonIdentity> => {
        const response = await this.request('admin/create-user', { cookie, body: { email, name: email, password, role: 'user' } });
        const data = await response.json().catch(() => null);
        if (response.status === 409 || data?.code === 'USER_ALREADY_EXISTS' || data?.code === 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL') {
          throw new ConflictException('Un compte Better Auth existe déjà pour cet email.');
        }
        const user = identity(data);
        if (!response.ok || !user || user.email.toLowerCase() !== email) {
          throw new ServiceUnavailableException('Création du compte Neon indisponible.');
        }
        return user;
      },
      changePassword: async (id: string, password: string) => {
        const response = await this.request('admin/set-user-password', { cookie, body: { userId: id, newPassword: password } });
        if (!response.ok) throw new ServiceUnavailableException('Modification du mot de passe Neon indisponible.');
        await this.revokeSessions(cookie, id);
      },
      setActive: async (id: string, active: boolean) => {
        const response = await this.request(active ? 'admin/unban-user' : 'admin/ban-user', { cookie, body: { userId: id } });
        if (!response.ok) throw new ServiceUnavailableException('Modification du compte Neon indisponible.');
        if (!active) await this.revokeSessions(cookie, id);
      },
      close: async () => { await this.signOut(cookie); },
    };
  }

  private async revokeSessions(cookie: string, id: string) {
    const response = await this.request('admin/revoke-user-sessions', { cookie, body: { userId: id } });
    if (!response.ok) throw new ServiceUnavailableException('Révocation des sessions Neon indisponible.');
  }
}
