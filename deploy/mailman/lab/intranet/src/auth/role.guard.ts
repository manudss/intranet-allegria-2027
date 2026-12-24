import { CanActivate } from '@nestjs/common';
export class RoleGuard implements CanActivate { canActivate(){return true;} }
