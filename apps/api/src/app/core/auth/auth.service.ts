import { Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User, UserRole } from '../entities';
import { NeonAuth, neonCookie, type NeonIdentity } from './neon-auth';

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(UserRole) private readonly userRoles: Repository<UserRole>,
    private readonly neon: NeonAuth,
  ) {}

  async login(email: string, password: string) {
    const session = await this.neon.signIn(email, password);
    const user = await this.findApplicationUser(session.user);
    if (!user) {
      await this.neon.signOut(session.cookie);
      throw new UnauthorizedException('Ce compte n’a pas accès à Alegria.');
    }
    return { user, cookies: session.cookies };
  }

  async resolveSession(header: string | undefined) {
    const identity = await this.neon.getSession(neonCookie(header));
    return identity ? this.findApplicationUser(identity) : null;
  }

  logout(header: string | undefined) {
    return this.neon.signOut(neonCookie(header));
  }

  private async findApplicationUser(identity: NeonIdentity) {
    const user = await this.users.findOneBy({ neonAuthId: identity.id, isActive: true });
    if (!user) return null;
    const roles = await this.userRoles.find({ where: { userId: user.id }, relations: { role: true } });
    return { id: user.id, email: user.email, roles: roles.map((row) => row.role.code) };
  }
}
