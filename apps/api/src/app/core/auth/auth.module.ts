import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Role, User, UserRole } from '../entities';
import { AccessRightsService } from '../access-rights/access-rights.service';
import { AuthController } from './auth.controller';
import { NeonAuth } from './neon-auth';
import { TeamOAuthController } from './team-oauth.controller';
import { TeamOAuthService } from './team-oauth.service';
import { AuthService } from './auth.service';
import { AuthTokenGuard } from './auth-token.guard';
import { GlobalAuthGuard } from './global-auth.guard';
import { RoleGuard } from './role.guard';
import { RolesController } from './roles.controller';
import { RolesService } from './roles.service';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [TypeOrmModule.forFeature([User, Role, UserRole]), ThrottlerModule.forRoot([{ name: 'auth-mail', ttl: 600000, limit: 8 }])],
  controllers: [AuthController, UsersController, RolesController, TeamOAuthController],
  providers: [
    NeonAuth,
    AuthService,
    TeamOAuthService,
    UsersService,
    RolesService,
    AuthTokenGuard,
    RoleGuard,
    AccessRightsService,
    { provide: APP_GUARD, useClass: GlobalAuthGuard },
  ],
  exports: [
    NeonAuth,
    AuthService,
    UsersService,
    RolesService,
    AuthTokenGuard,
    RoleGuard,
    AccessRightsService,
  ],
})
export class AuthModule {}
