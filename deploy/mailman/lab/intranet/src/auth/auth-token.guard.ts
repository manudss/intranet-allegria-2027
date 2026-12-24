import { CanActivate, ExecutionContext, UnauthorizedException } from '@nestjs/common';
export class AuthTokenGuard implements CanActivate {
 canActivate(ctx:ExecutionContext){
  if(ctx.switchToHttp().getRequest().headers.authorization !== `Bearer ${process.env.FIXTURE_HTTP_TOKEN}`) throw new UnauthorizedException();
  return true;
 }
}
