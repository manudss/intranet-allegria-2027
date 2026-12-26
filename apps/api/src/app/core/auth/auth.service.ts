import { Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Role, User, UserRole } from '../entities';
import { LoginDto } from './auth.types';
import { verifyPassword } from './password.util';
import { attestManagedDatabase, managedProfile, managedSessionCookie, managedSessionIdentity, readManagedDatabaseObservation, type ManagedProfile } from './prod-managed-auth';
import { NeonAuth } from './neon-auth';

type SessionUser = {
  id: number;
  email: string;
  roles: string[];
};

@Injectable()
export class AuthService {
  private readonly sessions = new Map<string, SessionUser>();
  private managedAttested = false;

  constructor(
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
    @InjectRepository(UserRole)
    private readonly userRolesRepository: Repository<UserRole>,
    @InjectRepository(Role)
    private readonly rolesRepository: Repository<Role>,
    private readonly neon: NeonAuth = new NeonAuth(),
  ) {}

  async login(dto: LoginDto) {
    const user = await this.usersRepository.findOneBy({ email: dto.email.toLowerCase().trim() });

    if (!user || !user.isActive || !verifyPassword(dto.password, user.passwordHash)) {
      throw new UnauthorizedException('Email ou mot de passe invalide');
    }

    const roles = await this.findUserRoleCodes(user.id);
    const token = randomUUID();

    this.sessions.set(token, {
      id: user.id,
      email: user.email,
      roles,
    });

    return {
      accessToken: token,
      tokenType: 'Bearer',
      user: {
        id: user.id,
        email: user.email,
        roles,
      },
    };
  }

  /**
   * Connexion Better Auth gérée par Neon. Le fournisseur authentifie, puis le
   * compte doit être rattaché et actif : sinon la session est immédiatement fermée
   * chez le fournisseur et rien n'est renvoyé au navigateur.
   */
  async loginManaged(email: string, password: string) {
    const session = await this.neon.signIn(email, password);
    const user = await this.resolveManagedSession(session.cookie);
    if (!user) {
      await this.neon.signOut(session.cookie).catch(() => undefined);
      throw new UnauthorizedException('Ce compte n’a pas accès à Alegria.');
    }
    return { user, cookies: session.cookies };
  }

  logoutManaged(header: string | undefined) {
    return this.neon.signOut(managedSessionCookie(header));
  }

  /**
   * Session Better Auth gérée par Neon. Fermée par défaut : sans profil attesté
   * (et sans cible de base vérifiée), aucune session managée n'est acceptée et
   * la connexion historique reste le seul chemin. Aucun repli sur un e-mail.
   */
  async resolveManagedSession(cookie: string | undefined): Promise<SessionUser | null> {
    return (await this.resolveManagedToolIdentity(cookie))?.user ?? null;
  }

  async attestToolAccess(issuer: string): Promise<void> {
    const profile = managedProfile();
    if (!profile || profile.issuer !== issuer) {
      throw new ServiceUnavailableException('Cible d’identité outil non attestée.');
    }
    await this.attestManagedTarget(profile);
  }

  async resolveManagedToolIdentity(cookie: string | undefined) {
    const profile = managedProfile();
    if (!profile || !cookie || managedSessionCookie(cookie) !== cookie) return null;
    await this.attestManagedTarget(profile);
    const identity = await managedSessionIdentity(profile, cookie);
    if (!identity || identity.emailVerified !== true) return null;
    const [bound] = await this.usersRepository.query(
      `SELECT u.id FROM public.users u
        WHERE u."isActive" AND u.neon_auth_issuer = $1 AND u.neon_auth_id = $2`,
      [profile.issuer, identity.id],
    );
    if (!Number.isSafeInteger(bound?.id) || bound.id <= 0) return null;
    const roles = await this.findUserRoleCodes(bound.id);
    return { issuer: profile.issuer, subject: identity.id, user: { id: bound.id, email: identity.email, roles } };
  }

  private async attestManagedTarget(profile: ManagedProfile): Promise<void> {
    if (this.managedAttested) return;
    await attestManagedDatabase(profile, (sql) => readManagedDatabaseObservation(
      this.usersRepository.manager.connection.createQueryRunner(), sql,
    ));
    this.managedAttested = true;
  }

  async resolveToken(token: string): Promise<SessionUser | null> {
    const sessionUser = this.sessions.get(token);

    if (!sessionUser) {
      return null;
    }

    const current = await this.usersRepository.findOneBy({ id: sessionUser.id });
    if (!current?.isActive) {
      this.sessions.delete(token);
      return null;
    }
    // Reload roles from DB to keep RBAC checks up to date even with long-lived sessions.
    const freshRoles = await this.findUserRoleCodes(sessionUser.id);

    return {
      ...sessionUser,
      roles: freshRoles,
    };
  }

  private async findUserRoleCodes(userId: number): Promise<string[]> {
    const userRoles = await this.userRolesRepository.find({
      where: { userId },
      relations: { role: true },
    });

    return userRoles.map((row) => row.role.code);
  }
}
