import { Injectable, Logger, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Role, User, UserRole } from '../entities';
import { LoginDto } from './auth.types';
import { verifyPassword } from './password.util';
import { attestManagedDatabase, managedProfile, managedSessionCookie, managedSessionIdentity, readManagedDatabaseObservation, type ManagedIdentity, type ManagedProfile } from './prod-managed-auth';
import { NeonAuth } from './neon-auth';
import { authMailEnabled, authMailOrigin, callbackOrigin, loginPage, validMailValue, type MailSurface } from './auth-mail';
import { MagicMailAttempt, newMagicAttempt } from './magic-mail-attempt';
import { googleEnabled, googleLinkVerifiedEmail } from './auth-social';
import { emailVerificationEnabled } from './auth-verification';

type SessionUser = {
  id: number;
  email: string;
  roles: string[];
  /** Le fournisseur atteste que l'adresse est validée ; l'accès n'en dépend pas. */
  emailVerified?: boolean;
};

@Injectable()
export class AuthService {
  private readonly sessions = new Map<string, SessionUser>();
  private readonly logger = new Logger(AuthService.name);
  private managedAttested = false;

  constructor(
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
    @InjectRepository(UserRole)
    private readonly userRolesRepository: Repository<UserRole>,
    @InjectRepository(Role)
    private readonly rolesRepository: Repository<Role>,
    private readonly neon: NeonAuth = new NeonAuth(),
    private readonly magicAttempts?: MagicMailAttempt,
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
   * Demande d'envoi d'un lien (réinitialisation ou connexion).
   *
   * Réponse uniforme : une adresse inconnue, un compte sans rattachement ou un
   * envoi refusé par le fournisseur produisent exactement la même réponse que le
   * cas nominal. Aucun courriel ne part vers une adresse qui n'est pas un compte
   * Alegria actif et rattaché : c'est ce qui protège la réputation d'envoi.
   */
  async requestAuthMail(
    email: string,
    surface: MailSurface,
    kind: 'reset' | 'magic',
    requestOrigin: string | undefined,
  ): Promise<string[]> {
    const attempt = kind === 'magic' ? newMagicAttempt() : null;
    const acknowledgement = attempt ? [attempt.cookie] : [];
    const origin = callbackOrigin(requestOrigin);
    if (!authMailEnabled() || !origin) return acknowledgement;
    const address = email.trim().toLowerCase();
    const account = await this.usersRepository.findOneBy({ email: address, isActive: true });
    if (!account?.neonAuthId || !account.neonAuthIssuer) return acknowledgement;
    try {
      if (kind === 'reset') {
        await this.neon.requestPasswordReset(address, `${origin}/api/auth/password-reset/callback/${surface}`);
      } else if (attempt && this.magicAttempts) {
        await this.magicAttempts.remember(attempt, account.neonAuthId, surface);
        const callback = new URL(`/api/auth/magic-link/callback/${surface}`, origin);
        callback.searchParams.set('attempt', attempt.id);
        await this.neon.requestMagicLink(address, callback.href, `${origin}${loginPage(surface)}?auth=magic-error`);
      }
    } catch {
      this.logger.warn('Le fournisseur n’a pas confirmé une demande de lien de connexion.');
    }
    return acknowledgement;
  }

  resetPassword(token: string, newPassword: string) {
    return this.neon.resetPassword(token, newPassword);
  }

  /**
   * Fin du lien magique : la preuve navigateur est consommée avant l'échange,
   * puis le compte Alegria doit correspondre exactement à l'identité du fournisseur.
   */
  async finishMagicLink(verifier: unknown, attempt: unknown, header: string | undefined, surface: MailSurface) {
    if (!validMailValue(verifier) || !verifier.startsWith('ml-') || !this.magicAttempts) return null;
    const subject = await this.magicAttempts.take(attempt, header, surface);
    if (!subject) return null;
    const session = await this.neon.exchangeEmailVerifier(verifier);
    if (!session) return null;
    const user = session.user.id === subject ? await this.resolveManagedSession(session.cookie) : null;
    if (!user) {
      await this.neon.signOut(session.cookie).catch(() => undefined);
      return null;
    }
    return session.cookies;
  }

  /**
   * Démarre une connexion par fournisseur social depuis un écran donné.
   *
   * La preuve navigateur est posée avant la redirection : au retour, la même
   * instance de navigateur doit la présenter, sinon la session n'est pas délivrée.
   */
  async startSocialLogin(surface: MailSurface, requestOrigin: string | undefined): Promise<{ url: string; cookie: string }> {
    const origin = callbackOrigin(requestOrigin);
    if (!googleEnabled() || !origin || !this.magicAttempts) {
      throw new ServiceUnavailableException('Connexion par fournisseur non configurée.');
    }
    const attempt = newMagicAttempt();
    await this.magicAttempts.remember(attempt, null, surface, 'google');
    const callback = new URL(`/api/auth/social/callback/${surface}`, origin);
    callback.searchParams.set('attempt', attempt.id);
    const url = await this.neon.startSocial(
      'google',
      callback.href,
      `${origin}${loginPage(surface)}?auth=google-error`,
    );
    return { url, cookie: attempt.cookie };
  }

  /**
   * Retour du fournisseur : preuve navigateur, échange, puis compte Alegria.
   * Une identité sans compte rattaché est refusée, sauf règle explicite de
   * rattachement par adresse vérifiée.
   */
  async finishSocialLogin(
    verifier: unknown,
    attempt: unknown,
    header: string | undefined,
    surface: MailSurface,
  ): Promise<string[] | null> {
    if (!googleEnabled() || !this.magicAttempts) return null;
    const proof = await this.magicAttempts.take(attempt, header, surface, 'google');
    if (proof === null) return null;
    const session = await this.neon.exchangeEmailVerifier(verifier);
    if (!session) return null;
    let user = await this.resolveManagedSession(session.cookie);
    if (!user && googleLinkVerifiedEmail()) {
      user = await this.bindVerifiedEmail(session.user);
    }
    if (!user) {
      await this.neon.signOut(session.cookie).catch(() => undefined);
      return null;
    }
    return session.cookies;
  }

  /**
   * Rattache une identité sociale à un compte Alegria existant portant la même
   * adresse, quand le fournisseur la déclare vérifiée. Jamais de création de
   * compte, jamais d'adoption d'un compte déjà rattaché, jamais de droits en plus.
   */
  private async bindVerifiedEmail(identity: ManagedIdentity): Promise<SessionUser | null> {
    const profile = managedProfile();
    if (!profile || identity.emailVerified !== true) return null;
    const rows: { id: number }[] = await this.usersRepository.query(
      `UPDATE public.users u
          SET neon_auth_id = $2, neon_auth_issuer = $1
        WHERE u.id = (
          SELECT id FROM public.users
           WHERE lower(email) = lower($3) AND "isActive" AND neon_auth_id IS NULL
           ORDER BY id
           LIMIT 1)
          AND u.neon_auth_id IS NULL
        RETURNING u.id`,
      [profile.issuer, identity.id, identity.email],
    );
    const [linked] = rows;
    if (!Number.isSafeInteger(linked?.id) || linked.id <= 0) return null;
    this.logger.warn(`Compte Alegria ${linked.id} rattaché à une identité Google vérifiée.`);
    const roles = await this.findUserRoleCodes(linked.id);
    return { id: linked.id, email: identity.email, roles };
  }

  /**
   * Demande d'envoi du lien de validation, pour l'adresse du compte connecté
   * uniquement : jamais une adresse fournie par l'appelant.
   */
  async requestVerificationEmail(
    email: string,
    surface: MailSurface,
    requestOrigin: string | undefined,
  ): Promise<void> {
    const origin = callbackOrigin(requestOrigin);
    if (!emailVerificationEnabled() || !origin) {
      throw new ServiceUnavailableException('Validation d’adresse non configurée.');
    }
    const address = email.trim().toLowerCase();
    const account = await this.usersRepository.findOneBy({ email: address, isActive: true });
    if (!account?.neonAuthId) return;
    await this.neon.sendVerificationEmail(address, `${origin}/api/auth/verify-email/callback/${surface}`);
  }

  /**
   * Invitation d'un compte existant : envoie un lien de connexion à l'adresse du
   * compte, jamais à une adresse fournie par l'appelant. Un seul courriel, une
   * seule action pour le bénévole : il clique, il entre, et son adresse est prouvée.
   */
  async sendInvitation(userId: number, surface: MailSurface, requestOrigin: string | undefined): Promise<void> {
    const origin = callbackOrigin(requestOrigin);
    if (!authMailEnabled() || !origin) throw new ServiceUnavailableException('Envoi des invitations non configuré.');
    const user = await this.usersRepository.findOneBy({ id: userId });
    if (!user || !user.isActive) throw new NotFoundException('Compte introuvable ou inactif.');
    if (!user.neonAuthId || !user.neonAuthIssuer) {
      throw new ServiceUnavailableException('Ce compte n’est pas rattaché à la connexion actuelle.');
    }
    const callback = new URL(`/api/auth/invite/callback/${surface}`, origin);
    await this.neon.requestMagicLink(user.email, callback.href, `${origin}${loginPage(surface)}?auth=invite-error`);
  }

  /**
   * Retour du lien d'invitation : le fournisseur valide son lien, le compte doit
   * exister et être actif, puis l'adresse est marquée validée — c'est la preuve
   * demandée par Emmanuel : cliquer le lien reçu prouve l'adresse.
   */
  async finishInvitation(verifier: unknown): Promise<string[] | null> {
    const session = await this.neon.exchangeEmailVerifier(verifier);
    if (!session) return null;
    const user = await this.resolveManagedSession(session.cookie);
    if (!user) {
      await this.neon.signOut(session.cookie).catch(() => undefined);
      return null;
    }
    if (session.user.emailVerified !== true) {
      await this.neon.markEmailVerified(session.user.id).catch(() => undefined);
    }
    return session.cookies;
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
    // La connexion n'exige plus une adresse validée : le bandeau la demande, mais
    // un compte légitime ne perd pas l'accès. La validation reste visible dans la session.
    if (!identity) return null;
    const [bound] = await this.usersRepository.query(
      `SELECT u.id FROM public.users u
        WHERE u."isActive" AND u.neon_auth_issuer = $1 AND u.neon_auth_id = $2`,
      [profile.issuer, identity.id],
    );
    if (!Number.isSafeInteger(bound?.id) || bound.id <= 0) return null;
    const roles = await this.findUserRoleCodes(bound.id);
    // Le champ est indispensable au bandeau de validation côté web : sans lui, une
    // adresse non validée n'affiche aucune demande. Il vient du fournisseur, qui
    // l'atteste dans la session ; l'accès, lui, n'en dépend pas.
    return {
      issuer: profile.issuer,
      subject: identity.id,
      user: { id: bound.id, email: identity.email, roles, emailVerified: identity.emailVerified === true },
    };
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
