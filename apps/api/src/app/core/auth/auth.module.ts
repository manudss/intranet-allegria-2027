import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ThrottlerModule } from '@nestjs/throttler';
import { Role, User, UserRole } from '../entities';
import { AccessRightsService } from '../access-rights/access-rights.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthTokenGuard } from './auth-token.guard';
import { NeonAuth } from './neon-auth';
import { GlobalAuthGuard } from './global-auth.guard';
import { RoleGuard } from './role.guard';
import { RolesController } from './roles.controller';
import { RolesService } from './roles.service';
import { UsersController } from './users.controller';
import { ToolSsoController } from './tool-sso.controller';
import { ToolSsoService } from './tool-sso.service';
import { UsersService } from './users.service';

@Module({
  imports: [TypeOrmModule.forFeature([User, Role, UserRole]), ThrottlerModule.forRoot([{ name: 'tool-sso', ttl: 600000, limit: 15 }])],
  controllers: [AuthController, UsersController, RolesController, ToolSsoController],
  providers: [
    AuthService,
    NeonAuth,
    ToolSsoService,
    UsersService,
    RolesService,
    AuthTokenGuard,
    RoleGuard,
    AccessRightsService,
    { provide: APP_GUARD, useClass: GlobalAuthGuard },
  ],
  exports: [
    AuthService,
    UsersService,
    RolesService,
    AuthTokenGuard,
    RoleGuard,
    AccessRightsService,
  ],
})
export class AuthModule {}
