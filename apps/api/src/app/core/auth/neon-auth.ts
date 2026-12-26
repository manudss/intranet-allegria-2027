import { Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { managedProfile, managedSessionCookie, managedSessionIdentity, type ManagedIdentity } from './prod-managed-auth';

/**
 * Client Better Auth de production, repris du client déjà éprouvé en préproduction.
 *
 * Ce module ne contient que ce qui sert à une session navigateur : configuration
 * attestée, connexion par mot de passe, lecture de session, déconnexion. Les
 * parcours de recette (inscription de test, liens de courriel, gestion de comptes)
 * restent hors de ce fichier : ni politique d'invitation, ni canal d'envoi.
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

@Injectable()
export class NeonAuth {
  private async request(path: string, options: { body?: Record<string, unknown>; cookie?: string } = {}) {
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

  getSession(cookie: string): Promise<ManagedIdentity | null> {
    return managedSessionIdentity(neonConfig().profile, cookie);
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
