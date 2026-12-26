import { BadRequestException, Body, Controller, Get, Header, HttpCode, NotFoundException, Param, Post, Req, Res, UseGuards, ValidationPipe } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { AuthMailRequestDto, LoginDto, PasswordResetDto, TestVerificationDto } from './auth.types';
import { Public } from './public.decorator';
import { assertAuthOrigin } from './auth-token.guard';
import { authMailEnabled, validMailValue } from './neon-auth';
import { durableSignupEnabled, durableSignupUsesOtp } from './ovh-durable-auth';
import { testAccountPage } from './ovh-test-account-page';
import { clearMagicAttempt, type MailSurface } from './magic-mail-attempt';

const dtoValidation = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, validationError: { target: false, value: false } });
const resetCookieName = '__Secure-allegria.reset';
const resetCookieAttrs = 'Path=/api/auth/password-reset; HttpOnly; Secure; SameSite=Strict';
const clearReset = `${resetCookieName}=; ${resetCookieAttrs}; Max-Age=0`;

function enabled() {
  if (!authMailEnabled()) throw new NotFoundException();
}

function loginPage(surface: string) {
  if (surface === 'web') return '/login';
  if (surface === 'mobile') return '/m/login';
  throw new NotFoundException();
}

function resetContext(cookie: string | undefined) {
  const values = (cookie ?? '').split(';').map((part) => part.trim())
    .filter((part) => part.startsWith(`${resetCookieName}=`)).map((part) => part.slice(resetCookieName.length + 1));
  return values.length === 1 && validMailValue(values[0]) ? values[0] : '';
}

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Get('test-account')
  @Header('Cache-Control', 'private, no-store')
  @Header('Referrer-Policy', 'no-referrer')
  @Header('Content-Type', 'text/html; charset=utf-8')
  async testAccount(@Req() req: Request) {
    if (!durableSignupEnabled()) throw new NotFoundException();
    return testAccountPage(await this.authService.hasTestSession(req.headers.cookie), req.query['status'] === 'check',
      durableSignupUsesOtp(), req.query['status'] === 'verified', process.env.NEON_AUTH_OVH_TEST_SIGNUP === 'capture-domain-with-seed-v1');
  }

  @Public()
  @Post('test-account/signup')
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(ThrottlerGuard)
  @Throttle({ 'auth-mail': { limit: 5, ttl: 600000 } })
  async signupTestAccount(@Body(dtoValidation) dto: LoginDto, @Req() req: Request, @Res() res: Response) {
    if (!durableSignupEnabled()) throw new NotFoundException();
    assertAuthOrigin(req);
    await this.authService.requestTestSignup(dto.email.trim().toLowerCase(), dto.password);
    res.redirect(303, '/api/auth/test-account?status=check');
  }

  @Public()
  @Post('test-account/verify')
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(ThrottlerGuard)
  @Throttle({ 'auth-mail': { limit: 5, ttl: 600000 } })
  async verifyTestAccount(@Body(dtoValidation) dto: TestVerificationDto, @Req() req: Request, @Res() res: Response) {
    if (!durableSignupUsesOtp()) throw new NotFoundException();
    assertAuthOrigin(req);
    await this.authService.verifyTestAccount(dto.email.trim().toLowerCase(), dto.otp);
    res.redirect(303, '/api/auth/test-account?status=verified');
  }

  @Public()
  @Post('test-account/login')
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(ThrottlerGuard)
  @Throttle({ 'auth-mail': { limit: 8, ttl: 600000 } })
  async loginTestAccount(@Body(dtoValidation) dto: LoginDto, @Req() req: Request, @Res() res: Response) {
    if (!durableSignupEnabled()) throw new NotFoundException();
    assertAuthOrigin(req);
    res.setHeader('Set-Cookie', await this.authService.loginTestAccount(dto.email.trim().toLowerCase(), dto.password));
    res.redirect(303, '/accueil');
  }

  @Public()
  @Post('test-account/logout')
  @Header('Cache-Control', 'private, no-store')
  async logoutTestAccount(@Req() req: Request, @Res() res: Response) {
    if (!durableSignupEnabled()) throw new NotFoundException();
    assertAuthOrigin(req);
    res.setHeader('Set-Cookie', await this.authService.logout(req.headers.cookie));
    res.redirect(303, '/api/auth/test-account');
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  async login(@Body(dtoValidation) dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    assertAuthOrigin(req);
    const { user, cookies } = await this.authService.login(dto.email.trim().toLowerCase(), dto.password);
    res.setHeader('Set-Cookie', cookies);
    return { user };
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  @Header('Cache-Control', 'private, no-store')
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    assertAuthOrigin(req);
    res.setHeader('Set-Cookie', await this.authService.logout(req.headers.cookie));
  }

  @Public()
  @Get('email-options')
  @Header('Cache-Control', 'private, no-store')
  emailOptions() { return { enabled: authMailEnabled() }; }

  @Public()
  @Post('password-reset/request')
  @HttpCode(202)
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(ThrottlerGuard)
  @Throttle({ 'auth-mail': { limit: 5, ttl: 600000 } })
  async requestReset(@Body(dtoValidation) dto: AuthMailRequestDto, @Req() req: Request) {
    enabled();
    assertAuthOrigin(req);
    await this.authService.requestAuthMail(dto.email.toLowerCase(), dto.surface, 'reset');
  }

  @Public()
  @Get('password-reset/callback/:surface')
  @Header('Cache-Control', 'private, no-store')
  @Header('Referrer-Policy', 'no-referrer')
  resetCallback(@Param('surface') surface: string, @Req() req: Request, @Res() res: Response) {
    enabled();
    const page = loginPage(surface);
    const token = req.query['token'];
    if (req.query['error'] || !validMailValue(token)) {
      res.setHeader('Set-Cookie', clearReset);
      res.redirect(303, `${page}?auth=reset-error`);
      return;
    }
    res.setHeader('Set-Cookie', `${resetCookieName}=${token}; ${resetCookieAttrs}; Max-Age=600`);
    res.redirect(303, `${page}?auth=reset`);
  }

  @Public()
  @Post('password-reset/complete')
  @HttpCode(204)
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(ThrottlerGuard)
  @Throttle({ 'auth-mail': { limit: 8, ttl: 600000 } })
  async completeReset(@Body(dtoValidation) dto: PasswordResetDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    enabled();
    assertAuthOrigin(req);
    const token = resetContext(req.headers.cookie);
    const accepted = token && await this.authService.resetPassword(token, dto.newPassword);
    res.setHeader('Set-Cookie', clearReset);
    if (!accepted) throw new BadRequestException('Ce lien est invalide ou a expiré. Demandez un nouveau lien.');
  }

  @Public()
  @Post('magic-link/request')
  @HttpCode(202)
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(ThrottlerGuard)
  @Throttle({ 'auth-mail': { limit: 5, ttl: 600000 } })
  async requestMagic(@Body(dtoValidation) dto: AuthMailRequestDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    enabled();
    assertAuthOrigin(req);
    const cookies = await this.authService.requestAuthMail(dto.email.toLowerCase(), dto.surface, 'magic');
    if (cookies.length) res.setHeader('Set-Cookie', cookies);
  }

  @Public()
  @Get('magic-link/callback/:surface')
  @Header('Cache-Control', 'private, no-store')
  @Header('Referrer-Policy', 'no-referrer')
  async magicCallback(@Param('surface') surface: string, @Req() req: Request, @Res() res: Response) {
    enabled();
    const page = loginPage(surface);
    const verifier = req.query['neon_auth_session_verifier'];
    const cookies = !req.query['error']
      ? await this.authService.finishMagicLink(verifier, req.query['attempt'], req.headers.cookie, surface as MailSurface).catch(() => null) : null;
    if (cookies?.length) res.setHeader('Set-Cookie', [clearMagicAttempt, ...cookies]);
    res.redirect(303, cookies?.length ? (surface === 'mobile' ? '/m/' : '/accueil') : `${page}?auth=magic-error`);
  }
}
