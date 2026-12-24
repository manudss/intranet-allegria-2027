import { BadRequestException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { DataSource } from 'typeorm';
import { NeonAuth, neonConfig, neonCookie } from './neon-auth';

export const toolNames = { nextcloud: 'Nextcloud', jitsi: 'Visio Alegria', mailpit: 'Boîte de test Alegria' } as const;
export type TeamTool = keyof typeof toolNames;
export type TeamClient = { id: string; tool: TeamTool; callback: string; resource?: string; offlineAccess?: boolean };
const proofOrigin = /^https:\/\/(?:al-ts-[1-9][0-9]{0,23}-api(?:-[a-z0-9]+)?\.onrender\.com)$/;
const permittedScopes = new Set(['openid', 'email', 'profile', 'offline_access']);
const exactHttps = (s: string) => {
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && !u.port && !u.username && !u.password && !u.hash && !u.search && u.href === s;
  } catch { return false; }
};

export function teamOAuthConfig(env = process.env) {
  if (env.ALEGRIA_TEAM_OAUTH_MODE !== 'fictional-probe') throw new NotFoundException();
  const { base: issuer, origin } = neonConfig(env);
  const expiry = Date.parse(env.NEON_AUTH_PILOT_EXPIRES_AT ?? '');
  if (env.PREVIEW_DEPLOYMENT !== 'true' || !Number.isFinite(expiry) || expiry <= Date.now() || !proofOrigin.test(origin) ||
      new URL(issuer).pathname !== '/allegria_tools_auth_preview/auth') throw new ServiceUnavailableException('Cible SSO de preuve non vérifiée.');
  let clients: TeamClient[];
  try {
    clients = JSON.parse(env.ALEGRIA_TEAM_OAUTH_CLIENTS ?? '[]');
  } catch { throw new ServiceUnavailableException('Clients outils non configurés.'); }
  if (!Array.isArray(clients) || !clients.length || clients.length > 3 || clients.some((c) =>
    !c || !Object.prototype.hasOwnProperty.call(toolNames, c.tool) || !/^[A-Za-z0-9_.~-]{6,180}$/.test(c.id) || !exactHttps(c.callback) ||
    (c.resource !== undefined && !exactHttps(c.resource)) || (c.offlineAccess !== undefined && typeof c.offlineAccess !== 'boolean')) || new Set(clients.map(c => c.id)).size !== clients.length ||
    new Set(clients.map(c => c.tool)).size !== clients.length) throw new ServiceUnavailableException('Clients outils non configurés.');
  return { issuer, origin, clients };
}

export function teamOAuthRequest(raw: unknown, clients: TeamClient[]) {
  if (typeof raw !== 'string' || !raw || raw.length > 6000 || (/[\r\n]/.test(raw) || raw.includes('\0'))) throw new BadRequestException('Demande de connexion invalide.');
  const q = new URLSearchParams(raw);
  const one = (name: string) => {
    const entries = q.getAll(name);
    if (entries.length > 1) throw new BadRequestException('Demande de connexion invalide.');
    return entries[0];
  };
  const id = one('client_id');
  const client = clients.find(c => c.id === id);
  const callback = one('redirect_uri');
  const state = one('state');
  const scopes = (one('scope') ?? '').split(' ').filter(Boolean);
  const resource = one('resource');
  if (!client || callback !== client.callback || !state || state.length > 512 || !scopes.includes('openid') ||
      scopes.some(s => !permittedScopes.has(s) || (s === 'offline_access' && !client.offlineAccess)) || one('response_type') !== 'code' || one('code_challenge_method') !== 'S256' ||
      !/^[A-Za-z0-9_-]{43}$/.test(one('code_challenge') ?? '') || resource !== client.resource) {
    throw new BadRequestException('Demande de connexion invalide.');
  }
  // Keep the exact signed bytes for Neon; the parsed fields only enforce local policy.
  return { raw, client, state, scopes };
}
export type TeamRequest = ReturnType<typeof teamOAuthRequest>;

export function toolRedirect(raw: unknown, req: TeamRequest, origin: string) {
  if (typeof raw !== 'string' || raw.length > 9500) throw new ServiceUnavailableException('Retour de connexion indisponible.');
  let result: URL;
  try { result = new URL(raw); } catch { throw new ServiceUnavailableException('Retour de connexion indisponible.'); }
  if (result.username || result.password || result.hash || result.searchParams.getAll('state').length !== 1 || result.searchParams.get('state') !== req.state) {
    throw new ServiceUnavailableException('Retour de connexion indisponible.');
  }
  if (result.origin + result.pathname === req.client.callback) return result.href;
  if (result.origin === origin && result.pathname === '/api/sso/team/consent' && result.searchParams.get('client_id') === req.client.id) return result.href;
  throw new ServiceUnavailableException('Retour de connexion indisponible.');
}

@Injectable()
export class TeamOAuthService {
  constructor(private readonly db: DataSource, private readonly neon: NeonAuth) {}

  async allowed(issuer: unknown, subject: unknown, tool: TeamTool) {
    if (issuer !== teamOAuthConfig().issuer || typeof subject !== 'string' || !subject || subject.length > 128) return false;
    const rows = await this.db.query(`SELECT 1 FROM users u JOIN team_tool_access a ON a.user_id=u.id
      WHERE u.neon_auth_id=$1 AND u."isActive"=true AND a.tool=$2 LIMIT 1`, [subject, tool]);
    return rows.length === 1;
  }

  async session(header?: string) {
    const cookie = neonCookie(header);
    return { cookie, identity: await this.neon.getSession(cookie) };
  }

  async start(req: TeamRequest, header?: string, credentials?: { email: string; password: string }) {
    const { issuer, origin } = teamOAuthConfig();
    const fresh = credentials ? await this.neon.signIn(credentials.email, credentials.password) : undefined;
    try {
      const current = fresh ? { cookie: fresh.cookie, identity: fresh.user } : await this.session(header);
      if (!current.identity || !current.cookie) throw new UnauthorizedException('Reconnectez-vous avec votre compte équipe.');
      if (!(await this.allowed(issuer, current.identity.id, req.client.tool))) throw new ForbiddenException('Ce compte n’a pas accès à cet outil.');
      const next = await this.neon.continueTeamOAuth(req.raw, current.cookie);
      return { url: toolRedirect(next, req, origin), cookies: fresh?.cookies ?? [] };
    } catch (err) {
      if (fresh) await this.neon.signOut(fresh.cookie).catch(() => undefined);
      throw err;
    }
  }

  async consent(req: TeamRequest, header: string | undefined, accept: boolean) {
    const { issuer, origin } = teamOAuthConfig();
    const current = await this.session(header);
    if (!current.identity || !current.cookie) throw new UnauthorizedException('Reconnectez-vous avec votre compte équipe.');
    if (accept && !(await this.allowed(issuer, current.identity.id, req.client.tool))) throw new ForbiddenException('Ce compte n’a pas accès à cet outil.');
    return toolRedirect(await this.neon.consentTeamOAuth(req.raw, current.cookie, accept), req, origin);
  }
}

// Private tool bridges authenticate with a separate credential per tool; browsers never call this route.
export function teamToolBridgeAllows(tool: TeamTool, header?: string) {
  const expected = process.env[`ALEGRIA_${tool.toUpperCase()}_ACCESS_TOKEN`];
  if (!expected || !/^[A-Za-z0-9_-]{32,160}$/.test(expected) || !header?.startsWith('Bearer ') || header.length !== expected.length + 7) return false;
  const provided = Buffer.from(header.slice(7));
  const secret = Buffer.from(expected);
  return provided.length === secret.length && timingSafeEqual(provided, secret);
}
