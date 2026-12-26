import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { neonConfig, neonCookie } from './neon-auth';
import { durableDemoSignInTarget, isDurableDemoOrigin, isDurableAuthCanary, isDurableSignupAddress } from './ovh-durable-auth';

export function assertAuthOrigin(request: Pick<Request, 'headers'>) {
  const allowed = durableDemoSignInTarget()
    ? isDurableDemoOrigin(request.headers.origin, request.headers.host)
    : request.headers.origin === neonConfig().origin;
  if (!allowed) throw new ForbiddenException('Origine non autorisée.');
}

@Injectable()
export class AuthTokenGuard implements CanActivate {
  constructor(private readonly authService: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const request = http.getRequest<Request & { user?: NonNullable<Awaited<ReturnType<AuthService['resolveSession']>>> }>();
    if (request.user) return true;
    if (!neonCookie(request.headers.cookie)) throw new UnauthorizedException('Session manquante');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) assertAuthOrigin(request);
    const user = await this.authService.resolveSession(request.headers.cookie);
    if (!user) throw new UnauthorizedException('Session invalide');
    if (isDurableAuthCanary() && !durableDemoSignInTarget() && isDurableSignupAddress(user.email) &&
        (request.method !== 'GET' || !['/api/users/me', '/api/home'].includes(request.path))) {
      throw new ForbiddenException('Ce compte de recette ne peut ouvrir que son profil et l’accueil.');
    }
    http.getResponse<Response>().setHeader('Cache-Control', 'private, no-store');
    request.user = user;
    return true;
  }
}
