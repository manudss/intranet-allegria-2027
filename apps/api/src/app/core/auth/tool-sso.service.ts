import { BadRequestException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { DataSource } from 'typeorm';
import { AuthService } from './auth.service';
import { NeonAuth, neonConfig, neonCookie } from './neon-auth';

type OidcTool = 'nextcloud' | 'mailpit';
type Tool = OidcTool | 'jitsi';
const oidcTools = ['nextcloud', 'mailpit'] as const;
const oidcFlag = (tool: OidcTool) => `ALEGRIA_${tool.toUpperCase()}_OIDC_ENABLED`;
const oidcCallbacks: Record<OidcTool, string[]> = {
  nextcloud: ['/apps/user_oidc/code', '/index.php/apps/user_oidc/code'],
  mailpit: ['/oauth2/callback'],
};
const opaque = /^[A-Za-z0-9_-]{32,160}$/;
const roomId = /^alegria-[a-f0-9]{24}$/;
const providerGrant = /^[A-Za-z0-9_.~-]{6,180}$/;
const subjectId = /^\S{1,128}$/u;
const hasControl = (value: string) => Array.from(value).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);

function managedReady(env: NodeJS.ProcessEnv) {
  try { neonConfig(env); return true; } catch { return false; }
}

function appConfig(flag: string, env: NodeJS.ProcessEnv) {
  if (env[flag] !== 'true' || !managedReady(env)) throw new NotFoundException();
  const config = neonConfig(env);
  if (!config.origin.startsWith('https://')) throw new ServiceUnavailableException('Origine SSO non configurée.');
  return config;
}

export function toolOidcConfig(tool: OidcTool, env = process.env) {
  const { base, origin } = appConfig(oidcFlag(tool), env);
  const key = `ALEGRIA_${tool.toUpperCase()}_OIDC`;
  const clientId = env[`${key}_CLIENT_ID`] ?? '';
  const callback = env[`${key}_CALLBACK`] ?? '';
  const other = tool === 'nextcloud' ? 'mailpit' : 'nextcloud';
  const otherKey = `ALEGRIA_${other.toUpperCase()}_OIDC`;
  if (env[oidcFlag(other)] === 'true' && clientId === env[`${otherKey}_CLIENT_ID`]) {
    throw new ServiceUnavailableException('Les outils doivent utiliser des clients OIDC distincts.');
  }
  let url: URL;
  try { url = new URL(callback); } catch { throw new ServiceUnavailableException('Client OIDC non configuré.'); }
  if (!providerGrant.test(clientId) || url.protocol !== 'https:' || url.origin === origin || url.port ||
      url.username || url.password || url.search || url.hash || url.href !== callback ||
      !oidcCallbacks[tool].includes(url.pathname)) {
    throw new ServiceUnavailableException('Client OIDC non configuré.');
  }
  return { tool, issuer: base, origin, clientId, callback };
}

export function toolOidcRequest(raw: unknown, config?: ReturnType<typeof toolOidcConfig>, env = process.env) {
  const enabled = oidcTools.filter(tool => env[oidcFlag(tool)] === 'true');
  if (enabled.length === 0 || !managedReady(env)) throw new NotFoundException();
  if (typeof raw !== 'string' || !raw || raw.length > 6000 || hasControl(raw)) throw new BadRequestException();
  const params = new URLSearchParams(raw);
  // Le fournisseur repete ba_param une fois par parametre transmis ; toute autre cle doit rester unique.
  const keys = [...params.keys()].filter(key => key !== 'ba_param');
  if (new Set(keys).size !== keys.length || [...params.values()].some(hasControl) ||
      params.getAll('ba_param').some(value => !/^[A-Za-z0-9_]{1,32}$/.test(value))) throw new BadRequestException();
  const clientId = params.get('client_id');
  if (!config) {
    const tool = enabled.find(value => env[`ALEGRIA_${value.toUpperCase()}_OIDC_CLIENT_ID`] === clientId);
    if (!tool) throw new BadRequestException();
    config = toolOidcConfig(tool, env);
  }
  const scopes = (params.get('scope') ?? '').split(' ').filter(Boolean);
  const state = params.get('state');
  if (params.get('client_id') !== config.clientId || params.get('redirect_uri') !== config.callback ||
      !state || state.length > 512 || !scopes.includes('openid') || scopes.some(s => !['openid', 'email', 'profile'].includes(s)) ||
      params.get('response_type') !== 'code' || params.get('code_challenge_method') !== 'S256' ||
      !/^[A-Za-z0-9_-]{43}$/.test(params.get('code_challenge') ?? '') || params.has('resource') ||
      (params.has('response_mode') && params.get('response_mode') !== 'query')) throw new BadRequestException();
  // Preserve the provider's signed request bytes, not a reserialization of URLSearchParams.
  return { raw, state, config };
}

type ToolOidcRequest = ReturnType<typeof toolOidcRequest>;
export function toolOidcRedirect(value: string, req: ToolOidcRequest, stage: 'login' | 'consent') {
  let url: URL;
  try { url = new URL(value); } catch { throw new ServiceUnavailableException('Retour de connexion indisponible.'); }
  if (value.length <= 9500 && !url.username && !url.password && !url.hash &&
      url.searchParams.getAll('state').length === 1 && url.searchParams.get('state') === req.state) {
    if (url.origin + url.pathname === req.config.callback) {
      const codes = url.searchParams.getAll('code');
      const errors = url.searchParams.getAll('error');
      if ((codes.length === 1 && codes[0] && errors.length === 0) ||
          (errors.length === 1 && errors[0] && codes.length === 0)) return url.href;
    }
    if (stage === 'login' && url.origin === req.config.origin && url.pathname === '/api/sso/team/consent') {
      toolOidcRequest(url.search.slice(1), req.config);
      return url.href;
    }
  }
  throw new ServiceUnavailableException('Retour de connexion indisponible.');
}

function jitsiConfig(env = process.env) {
  const { base: issuer, origin } = appConfig('ALEGRIA_JITSI_SSO_ENABLED', env);
  const domain = env.ALEGRIA_JITSI_DOMAIN ?? '';
  const subject = env.ALEGRIA_JITSI_JWT_SUBJECT ?? '';
  const dns = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
  const appId = env.ALEGRIA_JITSI_APP_ID ?? '';
  const audience = env.ALEGRIA_JITSI_AUDIENCE ?? '';
  const key = env.ALEGRIA_JITSI_APP_SECRET ?? '';
  if (domain.length > 253 || subject.length > 253 || !dns.test(domain) || !dns.test(subject) ||
      !/^[A-Za-z0-9_.-]{1,128}$/.test(appId) || !/^[A-Za-z0-9_.-]{1,128}$/.test(audience) || !opaque.test(key)) {
    throw new ServiceUnavailableException('Visio non configurée.');
  }
  const invitationKey = env.ALEGRIA_JITSI_INVITATION_SECRET ?? '';
  if (invitationKey && (!opaque.test(invitationKey) || invitationKey === key)) {
    throw new ServiceUnavailableException('Invitations visio non configurées.');
  }
  return { issuer, origin, domain, subject, appId, audience, key, invitationKey };
}

function jitsiJwt(config: ReturnType<typeof jitsiConfig>, room: string, moderator: boolean) {
  if (!roomId.test(room)) throw new BadRequestException();
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const seconds = Math.floor(Date.now() / 1000);
  const claims = { iss: config.appId, aud: config.audience, sub: config.subject, room,
    iat: seconds, nbf: seconds - 2, exp: seconds + 90, jti: randomBytes(16).toString('hex'),
    context: { user: { moderator } } };
  const signingInput = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(claims)}`;
  return `${signingInput}.${createHmac('sha256', config.key).update(signingInput).digest('base64url')}`;
}

const invitationMac = (key: string, value: string) => createHmac('sha256', key).update(`alegria-staff-meeting:${value}`).digest('base64url');

function jitsiInvitation(room: string, key: string) {
  const payload = `${room}.${Math.floor(Date.now() / 1000) + 1800}`;
  return `${payload}.${invitationMac(key, payload)}`;
}

function invitationRoom(code: unknown, key: string) {
  if (typeof code !== 'string' || !/^[a-zA-Z0-9_.-]{1,128}$/.test(code) || !key) throw new ForbiddenException('Invitation invalide.');
  const [room, exp, mac, ...extra] = code.split('.');
  const now = Math.floor(Date.now() / 1000);
  const expected = invitationMac(key, `${room}.${exp}`);
  if (extra.length || !roomId.test(room) || !/^[1-9][0-9]{9}$/.test(exp) || Number(exp) <= now || Number(exp) > now + 1800 ||
      typeof mac !== 'string' || mac.length !== expected.length || !timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) {
    throw new ForbiddenException('Invitation invalide ou expirée.');
  }
  return room;
}

export function toolBridgeAllows(tool: OidcTool, header: string | undefined, env = process.env) {
  const secret = env[`ALEGRIA_${tool.toUpperCase()}_ACCESS_TOKEN`];
  const other = tool === 'nextcloud' ? 'mailpit' : 'nextcloud';
  if (secret && secret === env[`ALEGRIA_${other.toUpperCase()}_ACCESS_TOKEN`]) return false;
  if (!secret || !opaque.test(secret) || !header || !header.startsWith('Bearer ')) return false;
  const token = header.slice(7);
  return opaque.test(token) && token.length === secret.length && timingSafeEqual(Buffer.from(token), Buffer.from(secret));
}

@Injectable()
export class ToolSsoService {
  constructor(private readonly db: DataSource, private readonly auth: AuthService, private readonly neon: NeonAuth) {}

  async allowed(tool: Tool, issuer: string, subject: string) {
    if (typeof subject !== 'string' || !subjectId.test(subject) || hasControl(subject)) return false;
    // L'emetteur est atteste contre la configuration (un seul fournisseur manage) ; le
    // compte est ensuite lie par son sujet, main ne remplissant pas users.neon_auth_issuer.
    this.auth.attestToolIssuer(issuer);
    const rows = await this.db.query(`SELECT 1 FROM public.users u JOIN public.team_tool_access a ON a.user_id=u.id
      WHERE u.neon_auth_id=$1 AND u."isActive"=true AND a.tool=$2 LIMIT 1`, [subject, tool]);
    return rows.length === 1;
  }

  private async staffSession(header: string | undefined, tool: Tool, issuer: string) {
    const cookie = neonCookie(header);
    if (!cookie) throw new UnauthorizedException();
    // Resolve the application's active account first, including its deployment-specific guards.
    const identity = await this.auth.resolveToolIdentity(header);
    if (!identity || identity.issuer !== issuer) throw new UnauthorizedException();
    if (!await this.allowed(tool, issuer, identity.subject)) throw new ForbiddenException('Ce compte n’a pas accès à cet outil.');
    return cookie;
  }

  async oidc(req: ToolOidcRequest, header: string | undefined, stage: 'login' | 'consent', accept: boolean) {
    const cookie = await this.staffSession(header, req.config.tool, req.config.issuer);
    const next = stage === 'login' ? await this.neon.continueTeamOAuth(req.raw, cookie) : await this.neon.consentTeamOAuth(req.raw, cookie, accept);
    return toolOidcRedirect(next, req, stage);
  }

  async jitsi(header: string | undefined, origin: string | undefined, invitation?: unknown) {
    const config = jitsiConfig();
    if (origin !== config.origin) throw new ForbiddenException('Origine non autorisée.');
    await this.staffSession(header, 'jitsi', config.issuer);
    const room = invitation === undefined ? `alegria-${randomBytes(12).toString('hex')}` : invitationRoom(invitation, config.invitationKey);
    return { room, domain: config.domain, jwt: jitsiJwt(config, room, invitation === undefined),
      ...(invitation === undefined && config.invitationKey ? { invitation: jitsiInvitation(room, config.invitationKey) } : {}) };
  }
}
