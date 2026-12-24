import { BadRequestException, Body, Controller, ForbiddenException, Get, Header, HttpCode, NotFoundException, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { assertAuthOrigin } from './auth-token.guard';
import { Public } from './public.decorator';
import { TeamOAuthService, teamOAuthConfig, teamOAuthRequest, teamToolBridgeAllows, toolNames, type TeamRequest, type TeamTool } from './team-oauth.service';

const prefix = '/api/sso/team';
const escape = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
const scopeNames: Record<string, string> = { openid: 'Identifiant de votre compte équipe', email: 'Adresse e-mail et son statut de vérification', profile: 'Nom et profil', offline_access: 'Maintien de la connexion après avoir quitté cet écran' };
const query = (req: Request) => req.originalUrl.slice(req.originalUrl.indexOf('?') + 1);
const csrfForm = (req: Request) => {
  assertAuthOrigin(req);
  if (!req.is('application/x-www-form-urlencoded')) throw new BadRequestException();
};

function page(res: Response, req: TeamRequest, stage: 'login' | 'consent', body: string) {
  res.type('html').set({
    'Cache-Control': 'private, no-store',
    'Content-Security-Policy': `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self' ${new URL(req.client.callback).origin}; frame-ancestors 'none'; base-uri 'none'`,
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow',
  }).send(`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Accès équipe | Alegria 2027</title>
<style>*{box-sizing:border-box}body{background:#f7f7f9;color:#222222;font:1rem system-ui;margin:0;padding:clamp(1rem,6vw,4rem)}main{background:white;max-width:31rem;margin:0 auto;padding:clamp(1rem,5vw,2rem);border:1px solid #f3d7df;border-radius:1.25rem}img{max-width:10rem;height:auto}label{display:block;margin:.75rem 0 .25rem}input:not([type=hidden]){display:block;width:100%;padding:.65rem;border:1px solid #666666;border-radius:.35rem}button{margin:.5rem .35rem 0 0;padding:.7rem 1rem;border:1px solid #bf294e;border-radius:.45rem;background:#bf294e;color:white;font:inherit}button.secondary{background:white;color:#bf294e}button:focus-visible,input:focus-visible{outline:3px solid #bf294e;outline-offset:2px}</style>
<main><img src="/assets/logo-allegria.svg" alt="Alegria 2027"><h1>${stage === 'login' ? 'Connexion équipe' : 'Autoriser la connexion'}</h1><p>Outil : <strong>${escape(toolNames[req.client.tool])}</strong></p><p>Hôte de retour : <strong>${escape(new URL(req.client.callback).hostname)}</strong></p>
<form method="post" action="${prefix}/${stage}"><input type="hidden" name="oauth_query" value="${escape(req.raw)}">${body}</form></main></html>`);
}

@Public()
@Controller('sso/team')
export class TeamOAuthController {
  constructor(private readonly sso: TeamOAuthService) {}

  @Get('login')
  login(@Req() req: Request, @Res() res: Response) {
    const request = teamOAuthRequest(query(req), teamOAuthConfig().clients);
    page(res, request, 'login', `<p>Si vous êtes déjà connecté à l'intranet, continuez avec cette session.</p><button class="secondary" name="action" value="continue" formnovalidate>Utiliser ma session</button>
<p>Sinon, connectez-vous avec votre compte équipe Alegria.</p><label for="email">Adresse e-mail</label><input id="email" name="email" type="email" maxlength="254" autocomplete="username" required><label for="password">Mot de passe</label><input id="password" name="password" type="password" maxlength="256" autocomplete="current-password" required><button name="action" value="sign-in">Me connecter</button>`);
  }

  @Post('login')
  @UseGuards(ThrottlerGuard)
  @Throttle({ 'auth-mail': { limit: 8, ttl: 600000 } })
  @Header('Cache-Control', 'private, no-store')
  @Header('Referrer-Policy', 'no-referrer')
  async submitLogin(@Req() req: Request, @Res() res: Response, @Body() body: Record<string, unknown>) {
    const request = teamOAuthRequest(body.oauth_query, teamOAuthConfig().clients);
    csrfForm(req);
    let credentials: { email: string; password: string } | undefined;
    if (body.action === 'sign-in' && typeof body.email === 'string' && body.email.length <= 254 && body.email.includes('@') &&
        typeof body.password === 'string' && body.password.length > 0 && body.password.length <= 256) {
      credentials = { email: body.email.trim().toLowerCase(), password: body.password };
    } else if (body.action !== 'continue') throw new BadRequestException('Identifiants invalides.');
    const result = await this.sso.start(request, req.headers.cookie, credentials);
    if (result.cookies.length) res.setHeader('Set-Cookie', result.cookies);
    res.redirect(303, result.url);
  }

  @Get('consent')
  async consent(@Req() req: Request, @Res() res: Response) {
    const { issuer, clients } = teamOAuthConfig();
    const request = teamOAuthRequest(query(req), clients);
    const { identity } = await this.sso.session(req.headers.cookie);
    const allowed = identity && await this.sso.allowed(issuer, identity.id, request.client.tool);
    if (!identity) throw new ForbiddenException('Reconnectez-vous avec votre compte équipe.');
    page(res, request, 'consent', allowed
      ? `<p>Cet outil demande l'accès aux informations suivantes :</p><ul>${request.scopes.map(s => `<li>${escape(scopeNames[s])}</li>`).join('')}</ul><button name="decision" value="accept">Autoriser</button> <button class="secondary" name="decision" value="deny">Refuser</button>`
      : `<p>Votre compte équipe n'a pas accès à cet outil.</p><button class="secondary" name="decision" value="deny">Annuler</button>`);
  }

  @Post('consent')
  @Header('Cache-Control', 'private, no-store')
  @Header('Referrer-Policy', 'no-referrer')
  async submitConsent(@Req() req: Request, @Res() res: Response, @Body() body: Record<string, unknown>) {
    const request = teamOAuthRequest(body.oauth_query, teamOAuthConfig().clients);
    csrfForm(req);
    if (body.decision !== 'accept' && body.decision !== 'deny') throw new BadRequestException();
    res.redirect(303, await this.sso.consent(request, req.headers.cookie, body.decision === 'accept'));
  }

  @Post('entitlements/:tool')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  async check(@Param('tool') tool: TeamTool, @Req() req: Request, @Body() body: Record<string, unknown>) {
    const { clients } = teamOAuthConfig();
    if (!clients.some(c => c.tool === tool) || !teamToolBridgeAllows(tool, req.headers.authorization)) throw new NotFoundException();
    if (!req.is('application/json')) throw new BadRequestException();
    return { allowed: await this.sso.allowed(body.iss, body.sub, tool) };
  }
}
