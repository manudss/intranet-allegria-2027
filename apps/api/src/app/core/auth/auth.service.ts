import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User, UserRole } from '../entities';
import { NeonAuth, neonConfig, neonCookie, type NeonIdentity } from './neon-auth';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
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

  async requestAuthMail(email: string, surface: 'web' | 'mobile', kind: 'reset' | 'magic'): Promise<string[]> {
    // Do not even ask the capture provider to deliver to non-fixture recipients,
    // disabled users, unlinked accounts or non-application service identities.
    if (!email.endsWith('@test.alegria2027.fr')) return [];
    const account = await this.users.findOneBy({ email, isActive: true });
    if (!account?.neonAuthId) return [];
    const { origin } = neonConfig();
    try {
      if (kind === 'reset') {
        await this.neon.requestPasswordReset(email, `${origin}/api/auth/password-reset/callback/${surface}`);
        return [];
      }
      return await this.neon.requestMagicLink(email, `${origin}/api/auth/magic-link/callback/${surface}`,
        `${origin}${surface === 'mobile' ? '/m/login' : '/login'}?auth=magic-error`);
    } catch {
      // Same acknowledgement for known/unknown addresses and upstream refusal.
      // Do not put mailbox addresses, raw links or provider payloads in logs.
      this.logger.warn('Le fournisseur n’a pas confirmé une demande de courriel de connexion.');
      return [];
    }
  }

  resetPassword(token: string, newPassword: string) {
    return this.neon.resetPassword(token, newPassword);
  }

  async finishMagicLink(verifier: string, header: string | undefined) {
    const session = await this.neon.finishMagicLink(verifier, header);
    if (!session) return null;
    const user = await this.findApplicationUser(session.user);
    if (!user) {
      await this.neon.signOut(session.cookie);
      return null;
    }
    return session.cookies;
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
