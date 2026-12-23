import { Body, Controller, Header, HttpCode, Post, Req, Res, ValidationPipe } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { LoginDto } from './auth.types';
import { Public } from './public.decorator';
import { assertAuthOrigin } from './auth-token.guard';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  async login(@Body(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })) dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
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
}
