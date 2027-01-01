import { BadRequestException, Body, Controller, ForbiddenException, Get, Header, HttpCode, NotFoundException, Post, Req, Res, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { Public } from './public.decorator';
import { toolBridgeAllows, toolOidcConfig, toolOidcRequest, ToolSsoService } from './tool-sso.service';

const prefix = '/api/sso/team';
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
const stagePage = (req: Request, res: Response, stage: 'login' | 'consent') => {
  const at = req.originalUrl.indexOf('?');
  const query = toolOidcRequest(at < 0 ? '' : req.originalUrl.slice(at + 1));
  const login = stage === 'login';
  const label = query.config.tool === 'mailpit' ? 'la boîte de test Mailpit' : 'Nextcloud';
  const name = query.config.tool === 'mailpit' ? 'Mailpit' : 'Nextcloud';
  return res.type('html').set({
    'Cache-Control': 'private, no-store',
    'Content-Security-Policy': `default-src 'none'; form-action 'self' ${new URL(query.config.callback).origin}; frame-ancestors 'none'; base-uri 'none'; style-src 'unsafe-inline'; img-src 'self'`,
    // same-origin, pas no-referrer : Chrome et Firefox omettent l en-tete Origin sur un
    // POST de formulaire quand la page est en no-referrer, et le controle d origine du
    // POST rejetait alors toute connexion. Le referent reste absent vers les autres origines.
    'Referrer-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow',
  }).send(`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${name} | Alegria</title>
<style>body{margin:2rem auto;max-width:32rem;padding:1rem;background:#fff8fa;color:#282028;font:1rem/1.5 system-ui}img{width:10rem}button{padding:.65rem .9rem;margin-right:.5rem}</style>
<main><img src="/assets/logo-allegria.svg" alt="Alegria 2027"><h1>${login ? 'Connexion à' : 'Autoriser la connexion à'} ${label}</h1>
<p>${login ? 'Continuez avec votre session Alegria. Si vous n’êtes pas connecté, connectez-vous à l’intranet dans un autre onglet, puis revenez ici.' : `${name} demande votre identifiant d’équipe et, selon la demande, votre nom et votre adresse e-mail.`}</p>
<form method="post" action="${prefix}/${stage}"><input type="hidden" name="oauth_query" value="${escapeHtml(query.raw)}">
<button name="decision" value="accept">${login ? 'Continuer avec ma session' : 'Autoriser'}</button>${login ? '' : '<button name="decision" value="deny">Refuser</button>'}</form></main></html>`);
};

@Controller('sso/team')
export class ToolSsoController {
  constructor(private readonly service: ToolSsoService) {}

  @Public()
  @Get('login')
  login(@Req() req: Request, @Res() res: Response) { return stagePage(req, res, 'login'); }

  @Public()
  @Get('consent')
  consent(@Req() req: Request, @Res() res: Response) { return stagePage(req, res, 'consent'); }

  private async submit(stage: 'login' | 'consent', req: Request, res: Response, body: Record<string, unknown> | undefined) {
    if (!req.is('application/x-www-form-urlencoded')) throw new BadRequestException();
    if (body?.decision !== 'accept' && (stage !== 'consent' || body?.decision !== 'deny')) throw new BadRequestException();
    const query = toolOidcRequest(body?.oauth_query);
    if (req.headers.origin !== query.config.origin) throw new ForbiddenException();
    const url = await this.service.oidc(query, req.headers.cookie, stage, body?.decision === 'accept');
    res.redirect(303, url);
  }

  @Public()
  @Post('login')
  @UseGuards(ThrottlerGuard)
  @Throttle({ 'tool-sso': { limit: 15, ttl: 600000 } })
  @Header('Cache-Control', 'private, no-store')
  @Header('Referrer-Policy', 'no-referrer')
  submitLogin(@Req() req: Request, @Res() res: Response, @Body() body: Record<string, unknown>) {
    return this.submit('login', req, res, body);
  }

  @Public()
  @Post('consent')
  @UseGuards(ThrottlerGuard)
  @Throttle({ 'tool-sso': { limit: 15, ttl: 600000 } })
  @Header('Cache-Control', 'private, no-store')
  @Header('Referrer-Policy', 'no-referrer')
  submitConsent(@Req() req: Request, @Res() res: Response, @Body() body: Record<string, unknown>) {
    return this.submit('consent', req, res, body);
  }

  // Only a trusted adapter that has verified the OIDC identity may call this, never the browser.
  @Public()
  @Post('entitlements/nextcloud')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  async nextcloudAccess(@Req() req: Request, @Body() body: Record<string, unknown> | undefined) {
    return this.toolAccess('nextcloud', req, body);
  }

  @Public()
  @Post('entitlements/mailpit')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  async mailpitAccess(@Req() req: Request, @Body() body: Record<string, unknown> | undefined) {
    return this.toolAccess('mailpit', req, body);
  }

  private async toolAccess(tool: 'nextcloud' | 'mailpit', req: Request, body: Record<string, unknown> | undefined) {
    if (!toolBridgeAllows(tool, req.headers.authorization)) throw new NotFoundException();
    const { issuer } = toolOidcConfig(tool);
    if (!req.is('application/json') || body?.iss !== issuer || typeof body?.sub !== 'string') throw new BadRequestException();
    return { allowed: await this.service.allowed(tool, issuer, body.sub) };
  }

  // The global guard verifies the current application session and origin before this action.
  @Post('jitsi/rooms')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @Header('Referrer-Policy', 'no-referrer')
  jitsiRoom(@Req() req: Request) {
    return this.service.jitsi(req.headers.cookie, req.headers.origin);
  }

  @Post('jitsi/join')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @Header('Referrer-Policy', 'no-referrer')
  jitsiJoin(@Req() req: Request, @Body() body: Record<string, unknown> | undefined) {
    if (!req.is('application/json') || typeof body?.invitation !== 'string') throw new BadRequestException();
    return this.service.jitsi(req.headers.cookie, req.headers.origin, body.invitation);
  }
}
