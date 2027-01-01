import { Injectable, Logger, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User, UserRole } from '../entities';
import { NeonAuth, authMailEnabled, authMailLiveProduction, managedIssuer, neonConfig, neonCookie, siblingMobileOrigin, validMailValue, type NeonIdentity } from './neon-auth';
import { MagicMailAttempt, newMagicAttempt, type MailSurface } from './magic-mail-attempt';
import { googleEnabled, googleLinkVerifiedEmail } from './auth-social';
import { emailVerificationEnabled } from './auth-verification';
import { durableDemoSignInTarget, isDurableDemoEmail, isDurableAuthCanary, durableSignupEnabled, isDurableSignupAddress } from './ovh-durable-auth';

@Injectable()
export class AuthService {

  /**
   * Origine de l'hote qui a lance la demande. Le cookie de preuve est un
   * `__Host-` : il n'est valable que sur l'hote exact qui l'a recu. Le retour du
   * fournisseur doit donc revenir sur ce meme hote, sinon la preuve est perdue
   * et le formulaire se reaffiche. L'application mobile a son propre hote.
   */
  private surfaceOrigin(surface: MailSurface): string {
    const { origin } = neonConfig();
    if (surface !== 'mobile') return origin;
    return siblingMobileOrigin(origin) ?? origin;
  }
  private readonly logger = new Logger(AuthService.name);
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(UserRole) private readonly userRoles: Repository<UserRole>,
    private readonly neon: NeonAuth,
    private readonly magicAttempts: MagicMailAttempt,
  ) {}

  async login(email: string, password: string) {
    const session = await this.neon.signIn(email, password);
    try {
      const demo = durableDemoSignInTarget();
      const identity = demo ? await this.neon.getSession(session.cookie) : session.user;
      const user = identity && (!demo || (identity.id === session.user.id && identity.email === email))
        ? await this.findApplicationUser(identity) : null;
      if (!user) throw new UnauthorizedException('Ce compte n’a pas accès à Alegria.');
      return { user, cookies: session.cookies };
    } catch (error) {
      await this.neon.signOut(session.cookie).catch(() => undefined);
      throw error;
    }
  }

  requestTestSignup(email: string, password: string) {
    return this.neon.beginTestSignup(email, password);
  }

  async loginTestAccount(email: string, password: string) {
    const session = await this.neon.signInTestAccount(email, password);
    try {
      const [created] = await this.users.query('SELECT public.ovh_create_test_signup($1,$2) AS id', [session.user.email, session.user.id]);
      if (!Number.isSafeInteger(created?.id) || created.id <= 0 || !await this.findApplicationUser(session.user)) {
        throw new UnauthorizedException('Compte de recette indisponible.');
      }
      return session.cookies;
    } catch (error) {
      await this.neon.signOut(session.cookie);
      throw error;
    }
  }

  async hasTestSession(header: string | undefined) {
    if (!durableSignupEnabled()) return false;
    const identity = await this.neon.getSession(neonCookie(header));
    return !!identity && isDurableSignupAddress(identity.email) && !!await this.findApplicationUser(identity);
  }

  async requestAuthMail(email: string, surface: MailSurface, kind: 'reset' | 'magic'): Promise<string[]> {
    // Keep the response shape the same for fictitious addresses whether linked or not.
    const attempt = kind === 'magic' ? newMagicAttempt() : null;
    const acknowledgement = attempt ? [attempt.cookie] : [];
    // En production servie, le courriel part vers de vrais benevoles : la
    // restriction aux adresses de recette ne s'applique qu'ailleurs.
    if (!authMailLiveProduction() && !email.endsWith('@test.alegria2027.fr')) return acknowledgement;
    const account = await this.users.findOneBy({ email, isActive: true });
    if (!account?.neonAuthId) return acknowledgement;
    const origin = this.surfaceOrigin(surface);
    try {
      if (kind === 'reset') {
        await this.neon.requestPasswordReset(email, `${origin}/api/auth/password-reset/callback/${surface}`);
      } else if (attempt) {
        await this.magicAttempts.remember(attempt, account.neonAuthId, surface);
        const callback = new URL(`/api/auth/magic-link/callback/${surface}`, origin);
        callback.searchParams.set('attempt', attempt.id);
        await this.neon.requestMagicLink(email, callback.href,
          `${origin}${surface === 'mobile' ? '/m/login' : '/login'}?auth=magic-error`);
      }
    } catch {
      this.logger.warn('Le fournisseur n’a pas confirmé une demande de courriel de connexion.');
    }
    return acknowledgement;
  }

  /**
   * Demarre une connexion par fournisseur social depuis un ecran donne.
   *
   * La preuve navigateur est posee avant la redirection : au retour, la meme
   * instance de navigateur doit la presenter, sinon aucune session n'est delivree.
   */
  async startSocialLogin(surface: MailSurface): Promise<{ url: string; cookies: string[] }> {
    if (!googleEnabled()) throw new ServiceUnavailableException('Connexion par fournisseur non configurée.');
    const origin = this.surfaceOrigin(surface);
    const attempt = newMagicAttempt();
    await this.magicAttempts.remember(attempt, SOCIAL_PROOF, surface);
    const callback = new URL(`/api/auth/social/callback/${surface}`, origin);
    callback.searchParams.set('attempt', attempt.id);
    const url = await this.neon.startSocial('google', callback.href,
      `${origin}${surface === 'mobile' ? '/m/login' : '/login'}?auth=google-error`);
    // Meme forme que la demande de lien : le controleur pose les cookies tels quels.
    return { url, cookies: [attempt.cookie] };
  }

  /**
   * Retour du fournisseur : preuve navigateur, echange, puis compte Alegria.
   * Une identite sans compte rattache est refusee, sauf regle explicite de
   * rattachement par adresse verifiee.
   */
  async finishSocialLogin(verifier: unknown, attempt: unknown, header: string | undefined, surface: MailSurface) {
    if (!googleEnabled()) return null;
    const proof = await this.magicAttempts.take(attempt, header, surface);
    if (proof !== SOCIAL_PROOF) {
      // Trace volontairement sans donnee personnelle : ni adresse, ni jeton.
      this.logger.warn(`Connexion sociale refusee : preuve navigateur absente ou perimee (ecran ${surface}).`);
      return null;
    }
    const session = await this.neon.exchangeSessionVerifier(verifier);
    if (!session) {
      this.logger.warn('Connexion sociale refusee : echange du verificateur de session refuse.');
      return null;
    }
    let user = await this.findApplicationUser(session.user);
    if (!user && googleLinkVerifiedEmail()) user = await this.bindVerifiedEmail(session.user);
    if (!user) {
      this.logger.warn(`Connexion sociale refusee : aucune identite applicative pour ${session.user.id} (${session.user.email.split('@')[1] ?? 'domaine inconnu'}).`);
      await this.neon.signOut(session.cookie);
      return null;
    }
    return session.cookies;
  }

  /**
   * Rattache une identite sociale a un compte Alegria existant portant la meme
   * adresse, quand le fournisseur la declare verifiee. Jamais de creation de
   * compte, jamais d'adoption d'un compte deja rattache, jamais de droits en plus.
   */
  private async bindVerifiedEmail(identity: NeonIdentity) {
    if (identity.emailVerified !== true) return null;
    const rows: { id: number }[] = await this.users.query(
      `UPDATE public.users u SET neon_auth_id = $1
        WHERE u.id = (
          SELECT id FROM public.users
           WHERE lower(email) = lower($2) AND "isActive" AND neon_auth_id IS NULL
           ORDER BY id
           LIMIT 1)
          AND u.neon_auth_id IS NULL
        RETURNING u.id`,
      [identity.id, identity.email]);
    const [linked] = rows;
    if (!Number.isSafeInteger(linked?.id) || linked.id <= 0) return null;
    this.logger.warn(`Compte Alegria ${linked.id} rattaché à une identité Google vérifiée.`);
    const roles = await this.userRoles.find({ where: { userId: linked.id }, relations: { role: true } });
    return { id: linked.id, email: identity.email, roles: roles.map((row) => row.role.code), emailVerified: identity.emailVerified === true };
  }

  /**
   * Demande d'envoi du lien de validation, pour l'adresse du compte connecte
   * uniquement : jamais une adresse fournie par l'appelant.
   */
  async requestVerificationEmail(email: string, surface: MailSurface): Promise<void> {
    if (!emailVerificationEnabled()) throw new ServiceUnavailableException('Validation d’adresse non configurée.');
    const { origin } = neonConfig();
    const address = email.trim().toLowerCase();
    const account = await this.users.findOneBy({ email: address, isActive: true });
    if (!account?.neonAuthId) return;
    await this.neon.sendVerificationEmail(address, `${origin}/api/auth/verify-email/callback/${surface}`);
  }

  resetPassword(token: string, newPassword: string) {
    return this.neon.resetPassword(token, newPassword);
  }

  async finishMagicLink(verifier: unknown, attempt: unknown, header: string | undefined, surface: MailSurface) {
    if (!validMailValue(verifier) || !verifier.startsWith('ml-')) return null;
    const subject = await this.magicAttempts.take(attempt, header, surface);
    if (!subject) return null;
    const session = await this.neon.exchangeMagicLink(verifier);
    if (!session) return null;
    const user = session.user.id === subject && await this.findApplicationUser(session.user);
    if (!user) {
      await this.neon.signOut(session.cookie);
      return null;
    }
    return session.cookies;
  }

  /**
   * Invitation d'un compte existant : envoie un lien de connexion a l'adresse du
   * compte, jamais a une adresse fournie par l'appelant. Un seul courriel, une
   * seule action pour le benevole : il clique, il entre, et son adresse est prouvee.
   *
   * Pas de preuve navigateur ici : le lien part vers la boite du benevole, qui
   * l'ouvre depuis un autre navigateur que celui de l'administrateur. La garantie
   * est que l'adresse est celle du compte et que le lien ne sert qu'une fois.
   */
  async sendInvitation(userId: number, surface: MailSurface): Promise<void> {
    if (!authMailEnabled()) throw new ServiceUnavailableException('Envoi des invitations non configure.');
    const user = await this.users.findOneBy({ id: userId });
    if (!user || !user.isActive) throw new NotFoundException('Compte introuvable ou inactif.');
    if (!user.neonAuthId) throw new ServiceUnavailableException('Ce compte n’est pas rattache a la connexion actuelle.');
    // L'origine est celle de l'application configuree, jamais celle annoncee par l'appelant :
    // un lien d'acces ne doit pas pouvoir pointer ailleurs.
    const { origin } = neonConfig();
    const callback = new URL(`/api/auth/invite/callback/${surface}`, origin);
    await this.neon.requestMagicLink(user.email, callback.href, `${origin}${surface === 'mobile' ? '/m/login' : '/login'}?auth=invite-error`);
  }

  /**
   * Retour du lien d'invitation : le fournisseur valide son lien, le compte doit
   * exister et etre actif, puis l'adresse est marquee validee — cliquer le lien
   * recu prouve l'adresse.
   */
  async finishInvitation(verifier: unknown): Promise<string[] | null> {
    const session = await this.neon.exchangeSessionVerifier(verifier);
    if (!session) return null;
    const user = await this.findApplicationUser(session.user);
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
   * Verifie que l'emetteur demande par un outil connecte est bien celui de l'identite
   * managee configuree. L'ancienne production lisait cet emetteur sur chaque ligne
   * utilisateur (`users.neon_auth_issuer`) ; main ne remplit pas cette colonne, et il
   * n'y a qu'un fournisseur : la reference est donc la configuration elle-meme.
   */
  attestToolIssuer(issuer: string): void {
    if (!issuer || issuer !== managedIssuer()) {
      throw new ServiceUnavailableException('Cible d’identité outil non attestée.');
    }
  }

  /** Identite outil : emetteur configure, sujet du fournisseur et compte applicatif actif. */
  async resolveToolIdentity(header: string | undefined) {
    const cookie = neonCookie(header);
    if (!cookie) return null;
    const identity = await this.neon.getSession(cookie).catch(() => null);
    if (!identity) return null;
    const user = await this.findApplicationUser(identity);
    if (!user) return null;
    return { issuer: managedIssuer(), subject: identity.id, user: { ...user, emailVerified: identity.emailVerified === true } };
  }

  async resolveSession(header: string | undefined) {
    const identity = await this.neon.getSession(neonCookie(header));
    return identity ? this.findApplicationUser(identity) : null;
  }

  logout(header: string | undefined) {
    return this.neon.signOut(neonCookie(header));
  }

  private async findApplicationUser(identity: NeonIdentity) {
    const demo = durableDemoSignInTarget();
    if (demo) {
      if (identity.emailVerified !== true || !isDurableDemoEmail(identity.email, demo.captureDomain)) return null;
      const [linked] = await this.users.query(`SELECT u.id FROM public.ovh_managed_demo_seed s
        JOIN public.ovh_managed_demo_accounts b ON b.seed = s.singleton
        JOIN public.users u ON u.id=b.user_id
        WHERE s.singleton AND s.status='complete' AND s.issuer=$3 AND s.origin=$4 AND s.capture_domain=$5
          AND current_database()=$6 AND current_user=$7
          AND current_setting('neon.branch_id',true)=$8 AND current_setting('neon.endpoint_id',true)=$9
          AND b.subject=$1 AND b.email=$2 AND u.neon_auth_id=$1 AND u.email=$2 AND u."isActive"`,
      [identity.id, identity.email, demo.issuer, demo.origin, demo.captureDomain, demo.database, demo.runtimeRole, demo.branch, demo.endpoint]);
      if (!Number.isSafeInteger(linked?.id) || linked.id <= 0) return null;
      const roles = await this.userRoles.find({ where: { userId: linked.id }, relations: { role: true } });
      return { id: linked.id, email: identity.email, roles: roles.map((row) => row.role.code), emailVerified: identity.emailVerified === true };
    }
    if (isDurableAuthCanary()) {
      if (!durableSignupEnabled() || identity.emailVerified !== true || !isDurableSignupAddress(identity.email)) return null;
      const [binding] = await this.users.query(`SELECT u.id FROM public.ovh_test_signup_bindings b
        JOIN public.users u ON u.id=b.user_id WHERE b.subject=$1 AND b.email=$2 AND u.neon_auth_id=$1
          AND u.email=$2 AND u."isActive"`, [identity.id, identity.email]);
      return Number.isSafeInteger(binding?.id) && binding.id > 0 ? { id: binding.id, email: identity.email, roles: [], emailVerified: identity.emailVerified === true } : null;
    }
    const user = await this.users.findOneBy({ neonAuthId: identity.id, isActive: true });
    if (!user) return null;
    const roles = await this.userRoles.find({ where: { userId: user.id }, relations: { role: true } });
    return { id: user.id, email: user.email, roles: roles.map((row) => row.role.code), emailVerified: identity.emailVerified === true };
  }
}

// Preuve stockee pour une tentative de connexion sociale : elle ne designe aucun
// compte, le compte est resolu apres l'echange avec le fournisseur.
const SOCIAL_PROOF = 'social:google';
