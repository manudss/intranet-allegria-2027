import { ConflictException, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { managedProfile, managedSessionCookie, managedSessionIdentity, type ManagedIdentity } from './prod-managed-auth';
import { validMailValue } from './auth-mail';

/**
 * Client Better Auth de production, repris du client déjà éprouvé en préproduction.
 *
 * Ce module ne contient que ce qui sert à une session navigateur : configuration
 * attestée, connexion par mot de passe, lecture de session, déconnexion, et création
 * de comptes par un compte de service administrateur Neon Auth. Aucun e-mail n'est
 * envoyé : les parcours d'inscription et de liens de courriel restent hors de ce fichier.
 */

const SESSION = '__Secure-neon-auth.session_token';
const COOKIE_NAME = /^__Secure-neon-auth\.(session_token|session_data|dont_remember)$/;

export const neonCookie = managedSessionCookie;

/** Seuls les cookies du fournisseur sont réémis, sans le cache de session, en host-only strict. */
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
  const profile = managedProfile(env);
  if (!profile) throw new ServiceUnavailableException('Connexion managée non configurée.');
  return { base: profile.issuer, origin: profile.origin, profile };
}

function identity(data: { user?: ManagedIdentity } | null): ManagedIdentity | null {
  const user = data?.user;
  return typeof user?.id === 'string' && user.id.length > 0 && user.id.length <= 128 &&
    typeof user.email === 'string' ? user : null;
}

type RequestOptions = { body?: Record<string, unknown>; cookie?: string; proxy?: boolean };

@Injectable()
export class NeonAuth {
  private async request(path: string, options: RequestOptions = {}) {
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
          // Les parcours de courriel passent par la couche proxy du fournisseur.
          ...(options.proxy ? { 'x-neon-auth-middleware': 'true' } : {}),
        },
        body: options.body ? JSON.stringify(options.body) : undefined,
      });
    } catch {
      throw new ServiceUnavailableException('Le service de connexion est indisponible.');
    }
  }

  async signIn(email: string, password: string) {
    const response = await this.request('sign-in/email', { body: { email, password } });
    if ([400, 401, 403].includes(response.status)) throw new UnauthorizedException('Email ou mot de passe invalide');
    const data = await response.json().catch(() => null);
    const user = identity(data);
    const cookies = browserCookies(response.headers);
    const cookie = neonCookie(cookies.find((part) => part.startsWith(`${SESSION}=`))?.split(';')[0]);
    if (!response.ok || !user || !cookie) throw new ServiceUnavailableException('Connexion managée indisponible.');
    return { user, cookies, cookie };
  }

  /** Demande d'envoi du lien de réinitialisation. Le fournisseur reste seul à envoyer. */
  async requestPasswordReset(email: string, redirectTo: string): Promise<void> {
    const response = await this.request('request-password-reset', { body: { email, redirectTo }, proxy: true });
    if (!response.ok) throw new ServiceUnavailableException('Envoi du lien indisponible.');
  }

  /** Consomme le jeton de réinitialisation : faux si le fournisseur le refuse. */
  async resetPassword(token: string, newPassword: string): Promise<boolean> {
    const response = await this.request('reset-password', { body: { token, newPassword }, proxy: true });
    if ([400, 401, 403].includes(response.status)) return false;
    if (!response.ok) throw new ServiceUnavailableException('Réinitialisation indisponible.');
    return true;
  }

  /** Demande d'envoi du lien de connexion, à usage unique et de courte durée. */
  async requestMagicLink(email: string, callbackURL: string, errorCallbackURL: string): Promise<void> {
    const response = await this.request('sign-in/magic-link', { body: { email, callbackURL, errorCallbackURL }, proxy: true });
    if (!response.ok) throw new ServiceUnavailableException('Envoi du lien indisponible.');
  }

  /**
   * Démarre une connexion par fournisseur social et renvoie l'URL de redirection.
   * Le fournisseur gère le consentement ; l'application ne voit aucun secret.
   */
  async startSocial(provider: 'google', callbackURL: string, errorCallbackURL: string): Promise<string> {
    const response = await this.request('sign-in/social', {
      body: { provider, callbackURL, errorCallbackURL },
      proxy: true,
    });
    const data = await response.json().catch(() => null);
    const url = typeof data?.url === 'string' && /^https:\/\/[^\s]+$/.test(data.url) ? data.url : null;
    if (!response.ok || !url) throw new ServiceUnavailableException('Connexion par fournisseur indisponible.');
    return url;
  }

  /** Demande l'envoi du lien de validation de l'adresse e-mail. */
  async sendVerificationEmail(email: string, callbackURL: string): Promise<void> {
    const response = await this.request('send-verification-email', { body: { email, callbackURL }, proxy: true });
    if (!response.ok) throw new ServiceUnavailableException('Envoi du lien de validation indisponible.');
  }

  /**
   * Échange le vérificateur renvoyé par le fournisseur contre une session.
   *
   * L'appelant doit d'abord consommer la preuve navigateur Alegria : sans elle,
   * un lien intercepté ne suffirait pas. Le fournisseur valide ensuite son lien.
   */
  /** Marque l'adresse d'un compte comme validée, avec le compte de service. */
  async markEmailVerified(subject: string): Promise<void> {
    const admin = await this.administrator();
    try {
      await admin.setEmailVerified(subject);
    } finally {
      await admin.close();
    }
  }

  async exchangeEmailVerifier(verifier: unknown) {
    if (!validMailValue(verifier)) return null;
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

  getSession(cookie: string): Promise<ManagedIdentity | null> {
    return managedSessionIdentity(neonConfig().profile, cookie);
  }

  /**
   * Ouvre une session du compte de service pour une seule opération. Sans ses deux
   * secrets, la création de compte reste fermée.
   */
  async administrator() {
    const email = process.env.NEON_AUTH_SERVICE_EMAIL;
    const password = process.env.NEON_AUTH_SERVICE_PASSWORD;
    if (!email || !password) throw new ServiceUnavailableException('Création de compte managé non configurée.');
    const { cookie } = await this.signIn(email, password).catch(() => {
      throw new ServiceUnavailableException('Gestion des comptes indisponible.');
    });
    const remove = async (userId: string): Promise<void> => {
      const response = await this.request('admin/remove-user', { body: { userId }, cookie });
      if (!response.ok) throw new ServiceUnavailableException('Retrait du compte indisponible.');
    };
    return {
      /** Compte créé avec l'e-mail déjà vérifié : la connexion l'exige. */
      create: async (mail: string, secret: string): Promise<ManagedIdentity> => {
        const response = await this.request('admin/create-user', {
          cookie,
          body: { email: mail, name: mail, password: secret, role: 'user', data: { emailVerified: true } },
        });
        const data = await response.json().catch(() => null);
        if (response.status === 409 || String(data?.code ?? '').startsWith('USER_ALREADY_EXISTS')) {
          throw new ConflictException('Un compte de connexion existe déjà pour cet email.');
        }
        const user = identity(data);
        if (!response.ok || !user) throw new ServiceUnavailableException('Création du compte indisponible.');
        if (user.email.toLowerCase() !== mail || user.emailVerified !== true) {
          await remove(user.id);
          throw new ServiceUnavailableException('Création du compte non conforme : rien n’a été conservé.');
        }
        return user;
      },
      remove,
      /** Marque l'adresse validée : utilisé quand le lien reçu par courriel vient d'être consommé. */
      setEmailVerified: async (userId: string): Promise<void> => {
        const response = await this.request('admin/update-user', {
          cookie,
          body: { userId, data: { emailVerified: true } },
        });
        if (!response.ok) throw new ServiceUnavailableException('Validation d’adresse indisponible.');
      },
      close: async (): Promise<void> => { await this.signOut(cookie).catch(() => undefined); },
    };
  }

  private async teamOAuth(path: 'oauth2/continue' | 'oauth2/consent', body: Record<string, unknown>, cookie: string) {
    const res = await this.request(path, { body, cookie });
    const data = res.ok ? await res.json().catch(() => null) : null;
    if (data?.redirect !== true || typeof data.url !== 'string') throw new ServiceUnavailableException('Retour de connexion indisponible.');
    return data.url as string;
  }

  continueTeamOAuth(query: string, cookie: string) {
    return this.teamOAuth('oauth2/continue', { selected: true, oauth_query: query }, cookie);
  }

  consentTeamOAuth(query: string, cookie: string, accept: boolean) {
    return this.teamOAuth('oauth2/consent', { accept, oauth_query: query }, cookie);
  }

  async signOut(cookie: string): Promise<string[]> {
    if (cookie) {
      const response = await this.request('sign-out', { body: {}, cookie });
      if (!response.ok && response.status !== 401) {
        throw new ServiceUnavailableException('Déconnexion managée indisponible.');
      }
    }
    return [`${SESSION}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`];
  }
}
