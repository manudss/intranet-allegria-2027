import { BadRequestException, Body, Controller, Get, Header, HttpCode, NotFoundException, Param, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { assertManagedOrigin, managedProfile } from './prod-managed-auth';
import { AuthService } from './auth.service';
import { LoginDto } from './auth.types';
import { Public } from './public.decorator';
import { CLEAR_RESET_COOKIE, RESET_COOKIE, RESET_COOKIE_ATTRS, authMailEnabled, loginPage, mailSurface, resetContext, validMailValue, type MailSurface } from './auth-mail';
import { CLEAR_MAGIC_ATTEMPT } from './magic-mail-attempt';
import { googleEnabled } from './auth-social';
import { emailVerificationEnabled } from './auth-verification';

/** Contrôle linéaire, sans expression régulière : aucune longueur ne peut faire dérailler le serveur. */
function validEmail(value: string): boolean {
  if (value.length === 0 || value.length > 254) return false;
  const at = value.indexOf('@');
  if (at <= 0 || at !== value.lastIndexOf('@') || at === value.length - 1) return false;
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  if (local.length > 64 || domain.length > 253) return false;
  if (domain.startsWith('.') || domain.endsWith('.') || !domain.includes('.')) return false;
  for (const part of domain.split('.')) if (part.length === 0) return false;
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code <= 32 || code === 127) return false;
  }
  return true;
}

/** Corps d'une demande de lien : adresse valide et écran d'origine connu. */
function mailRequest(body: { email?: unknown; surface?: unknown }) {
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const surface = mailSurface(body?.surface);
  if (!validEmail(email)) throw new BadRequestException('Adresse e-mail invalide.');
  if (!surface) throw new BadRequestException('Écran inconnu.');
  return { email, surface };
}

/** Les liens ne sont servis que lorsque le mode d'envoi est ouvert. */
function mailEnabled(): void {
  if (!authMailEnabled()) throw new NotFoundException();
}

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  /**
   * Session Better Auth gérée par Neon quand le profil de production est attesté :
   * la session part uniquement en cookies host-only strict. Sans profil attesté,
   * la connexion historique par jeton reste le seul chemin, inchangé.
   */
  @ApiOperation({ summary: 'Authentifier un utilisateur (session managée, sinon jeton historique)' })
  @Public()
  @Post('login')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!managedProfile()) return this.authService.login(dto);
    assertManagedOrigin(req.headers.origin);
    const { user, cookies } = await this.authService.loginManaged(dto.email.trim().toLowerCase(), dto.password);
    res.setHeader('Set-Cookie', cookies);
    return { user };
  }

  @ApiOperation({ summary: 'Fermer la session managée' })
  @Public()
  @Post('logout')
  @HttpCode(204)
  @Header('Cache-Control', 'private, no-store')
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    if (!managedProfile()) return;
    assertManagedOrigin(req.headers.origin);
    res.setHeader('Set-Cookie', await this.authService.logoutManaged(req.headers.cookie));
  }

  /**
   * Méthodes réellement disponibles : l'écran de connexion n'affiche que celles
   * que le serveur confirme, jamais un bouton qui échouerait.
   */
  @Public()
  @Get('methods')
  @Header('Cache-Control', 'private, no-store')
  methods() {
    const mail = authMailEnabled();
    return {
      password: !!managedProfile(),
      magicLink: mail,
      passwordReset: mail,
      google: googleEnabled(),
      emailVerification: emailVerificationEnabled(),
    };
  }

  @Public()
  @Post('password-reset/request')
  @HttpCode(202)
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(ThrottlerGuard)
  @Throttle({ 'auth-mail': { limit: 5, ttl: 600000 } })
  async requestPasswordReset(@Body() body: { email?: unknown; surface?: unknown }, @Req() req: Request) {
    mailEnabled();
    assertManagedOrigin(req.headers.origin);
    const { email, surface } = mailRequest(body);
    await this.authService.requestAuthMail(email, surface, 'reset', req.headers.origin);
  }

  /** Retour du lien de réinitialisation : le jeton reste hors de l'URL affichée. */
  @Public()
  @Get('password-reset/callback/:surface')
  @Header('Cache-Control', 'private, no-store')
  @Header('Referrer-Policy', 'no-referrer')
  resetCallback(@Param('surface') surface: string, @Req() req: Request, @Res() res: Response) {
    mailEnabled();
    const known = mailSurface(surface);
    if (!known) throw new NotFoundException();
    const token = req.query['token'];
    if (req.query['error'] || !validMailValue(token)) {
      res.setHeader('Set-Cookie', CLEAR_RESET_COOKIE);
      res.redirect(303, `${loginPage(known)}?auth=reset-error`);
      return;
    }
    res.setHeader('Set-Cookie', `${RESET_COOKIE}=${token}; ${RESET_COOKIE_ATTRS}; Max-Age=600`);
    res.redirect(303, `${loginPage(known)}?auth=reset`);
  }

  @Public()
  @Post('password-reset/complete')
  @HttpCode(204)
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(ThrottlerGuard)
  @Throttle({ 'auth-mail': { limit: 8, ttl: 600000 } })
  async completePasswordReset(@Body() body: { newPassword?: unknown }, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    mailEnabled();
    assertManagedOrigin(req.headers.origin);
    const token = resetContext(req.headers.cookie);
    const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : '';
    if (newPassword.length < 12 || newPassword.length > 128) {
      throw new BadRequestException('Le nouveau mot de passe doit contenir entre 12 et 128 caractères.');
    }
    const accepted = token ? await this.authService.resetPassword(token, newPassword) : false;
    res.setHeader('Set-Cookie', CLEAR_RESET_COOKIE);
    if (!accepted) throw new BadRequestException('Ce lien est invalide ou a expiré. Demandez un nouveau lien.');
  }

  @Public()
  @Post('magic-link/request')
  @HttpCode(202)
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(ThrottlerGuard)
  @Throttle({ 'auth-mail': { limit: 5, ttl: 600000 } })
  async requestMagicLink(@Body() body: { email?: unknown; surface?: unknown }, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    mailEnabled();
    assertManagedOrigin(req.headers.origin);
    const { email, surface } = mailRequest(body);
    const cookies = await this.authService.requestAuthMail(email, surface, 'magic', req.headers.origin);
    // Preuve de navigateur, pas un identifiant de connexion : valeur aléatoire courte,
    // conservée hachée côté serveur, jamais réutilisable, et transmise uniquement par
    // un cookie HttpOnly/Secure sur HTTPS.
    if (cookies.length) res.setHeader('Set-Cookie', cookies);
  }

  /**
   * Renvoie le lien de validation à l'adresse du compte connecté, jamais à une
   * adresse fournie par l'appelant : personne ne peut faire envoyer un courriel
   * à un tiers depuis cette route.
   */
  @Post('verify-email/resend')
  @HttpCode(202)
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(ThrottlerGuard)
  @Throttle({ 'auth-mail': { limit: 3, ttl: 600000 } })
  async resendVerification(
    @Body() body: { surface?: unknown },
    @Req() req: Request & { user?: { email?: string } },
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!emailVerificationEnabled()) throw new NotFoundException();
    assertManagedOrigin(req.headers.origin);
    const surface = mailSurface(body?.surface);
    if (!surface) throw new BadRequestException('Écran inconnu.');
    const email = req.user?.email;
    if (!email) throw new UnauthorizedException('Session requise.');
    await this.authService.requestVerificationEmail(email, surface, req.headers.origin);
    res.setHeader('Cache-Control', 'private, no-store');
  }

  /**
   * Retour du lien d'invitation : le bénévole qui clique prouve son adresse et
   * entre directement. L'adresse est marquée validée à ce moment-là.
   */
  @Public()
  @Get('invite/callback/:surface')
  @Header('Cache-Control', 'private, no-store')
  @Header('Referrer-Policy', 'no-referrer')
  async inviteCallback(@Param('surface') surface: string, @Req() req: Request, @Res() res: Response) {
    if (!authMailEnabled()) throw new NotFoundException();
    const known: MailSurface | null = mailSurface(surface);
    if (!known) throw new NotFoundException();
    const cookies = !req.query['error']
      ? await this.authService.finishInvitation(req.query['neon_auth_session_verifier']).catch(() => null)
      : null;
    if (cookies?.length) res.setHeader('Set-Cookie', cookies);
    res.redirect(303, cookies?.length ? (known === 'mobile' ? '/m/' : '/accueil') : `${loginPage(known)}?auth=invite-error`);
  }

  /** Retour du lien de validation : le fournisseur a validé, aucune session n'est délivrée ici. */
  @Public()
  @Get('verify-email/callback/:surface')
  @Header('Cache-Control', 'private, no-store')
  @Header('Referrer-Policy', 'no-referrer')
  verifyEmailCallback(@Param('surface') surface: string, @Res() res: Response) {
    const known: MailSurface | null = mailSurface(surface);
    if (!known) throw new NotFoundException();
    res.redirect(303, `${known === 'mobile' ? '/' : '/accueil'}?auth=verified`);
  }

  /** Démarre la connexion Google : renvoie l'URL de consentement du fournisseur. */
  @Public()
  @Post('social/start')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(ThrottlerGuard)
  @Throttle({ 'auth-mail': { limit: 10, ttl: 600000 } })
  async startSocial(@Body() body: { surface?: unknown }, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    if (!googleEnabled()) throw new NotFoundException();
    assertManagedOrigin(req.headers.origin);
    const surface = mailSurface(body?.surface);
    if (!surface) throw new BadRequestException('Écran inconnu.');
    const { url, cookie } = await this.authService.startSocialLogin(surface, req.headers.origin);
    res.setHeader('Set-Cookie', cookie);
    return { url };
  }

  /** Retour du fournisseur : même contrôle de preuve navigateur que le lien par courriel. */
  @Public()
  @Get('social/callback/:surface')
  @Header('Cache-Control', 'private, no-store')
  @Header('Referrer-Policy', 'no-referrer')
  async socialCallback(@Param('surface') surface: string, @Req() req: Request, @Res() res: Response) {
    if (!googleEnabled()) throw new NotFoundException();
    const known: MailSurface | null = mailSurface(surface);
    if (!known) throw new NotFoundException();
    const cookies = !req.query['error']
      ? await this.authService.finishSocialLogin(req.query['neon_auth_session_verifier'], req.query['attempt'], req.headers.cookie, known)
        .catch(() => null)
      : null;
    if (cookies?.length) res.setHeader('Set-Cookie', [CLEAR_MAGIC_ATTEMPT, ...cookies]);
    res.redirect(303, cookies?.length ? (known === 'mobile' ? '/m/' : '/accueil') : `${loginPage(known)}?auth=google-error`);
  }

  /** Retour du lien de connexion : la preuve navigateur est consommée avant l'échange. */
  @Public()
  @Get('magic-link/callback/:surface')
  @Header('Cache-Control', 'private, no-store')
  @Header('Referrer-Policy', 'no-referrer')
  async magicCallback(@Param('surface') surface: string, @Req() req: Request, @Res() res: Response) {
    mailEnabled();
    const known: MailSurface | null = mailSurface(surface);
    if (!known) throw new NotFoundException();
    const cookies = !req.query['error']
      ? await this.authService.finishMagicLink(req.query['neon_auth_session_verifier'], req.query['attempt'], req.headers.cookie, known)
        .catch(() => null)
      : null;
    if (cookies?.length) res.setHeader('Set-Cookie', [CLEAR_MAGIC_ATTEMPT, ...cookies]);
    res.redirect(303, cookies?.length ? (known === 'mobile' ? '/m/' : '/accueil') : `${loginPage(known)}?auth=magic-error`);
  }
}
