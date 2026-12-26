import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User, UserRole } from '../entities';
import { NeonAuth, neonConfig, neonCookie, validMailValue, type NeonIdentity } from './neon-auth';
import { MagicMailAttempt, newMagicAttempt, type MailSurface } from './magic-mail-attempt';
import { durableDemoSignInTarget, isDurableDemoEmail, isDurableAuthCanary, durableSignupEnabled, isDurableSignupAddress } from './ovh-durable-auth';

import { managedVolunteerWritesEnabled } from './ovh-volunteer-broker';

export const signupRestricted = Symbol('ovh-signup-restricted');

@Injectable()
export class AuthService {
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

  verifyTestAccount(email: string, otp: string) {
    return this.neon.verifyTestAccount(email, otp);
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
    return !!identity && !!(await this.findApplicationUser(identity))?.[signupRestricted];
  }

  async requestAuthMail(email: string, surface: MailSurface, kind: 'reset' | 'magic'): Promise<string[]> {
    // Keep the response shape the same for fictitious addresses whether linked or not.
    const attempt = kind === 'magic' ? newMagicAttempt() : null;
    const acknowledgement = attempt ? [attempt.cookie] : [];
    if (!email.endsWith('@test.alegria2027.fr')) return acknowledgement;
    const account = await this.users.findOneBy({ email, isActive: true });
    if (!account?.neonAuthId) return acknowledgement;
    const { origin } = neonConfig();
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
      if (identity.emailVerified !== true || (!isDurableDemoEmail(identity.email, demo.captureDomain) &&
        !(durableSignupEnabled() && isDurableSignupAddress(identity.email)))) return null;
      const [linked] = await this.users.query(`SELECT u.id FROM public.ovh_managed_demo_seed s
        JOIN public.ovh_managed_demo_accounts b ON b.seed = s.singleton
        JOIN public.users u ON u.id=b.user_id
        WHERE s.singleton AND s.status='complete' AND s.issuer=$3 AND s.origin=$4 AND s.capture_domain=$5
          AND current_database()=$6 AND current_user=$7
          AND current_setting('neon.branch_id',true)=$8 AND current_setting('neon.endpoint_id',true)=$9
          AND b.subject=$1 AND b.email=$2 AND u.neon_auth_id=$1 AND u.email=$2 AND u."isActive"`,
      [identity.id, identity.email, demo.issuer, demo.origin, demo.captureDomain, demo.database, demo.runtimeRole, demo.branch, demo.endpoint]);
      if (Number.isSafeInteger(linked?.id) && linked.id > 0) {
        const roles = await this.userRoles.find({ where: { userId: linked.id }, relations: { role: true } });
        return { id: linked.id, email: identity.email, roles: roles.map((row) => row.role.code) };
      }
      if (managedVolunteerWritesEnabled() && isDurableSignupAddress(identity.email)) {
        const [volunteer] = await this.users.query(`SELECT u.id FROM public.ovh_managed_demo_seed s
          JOIN public.ovh_managed_volunteer_accounts b ON s.singleton
          JOIN public.users u ON u.id=b.user_id JOIN public.volunteers v ON v.id=b.volunteer_id AND v.user_id=u.id
          JOIN public.user_roles ur ON ur.user_id=u.id JOIN public.roles r ON r.id=ur.role_id AND r.code='ANIMATOR'
          WHERE s.status='complete' AND s.issuer=$3 AND s.origin=$4 AND s.capture_domain=$5
          AND current_database()=$6 AND current_user=$7
          AND current_setting('neon.branch_id',true)=$8 AND current_setting('neon.endpoint_id',true)=$9
          AND b.subject=$1 AND b.email=$2 AND u.neon_auth_id=$1 AND u.email=$2 AND u."isActive"`,
        [identity.id,identity.email,demo.issuer,demo.origin,demo.captureDomain,demo.database,demo.runtimeRole,demo.branch,demo.endpoint]);
        if (Number.isSafeInteger(volunteer?.id) && volunteer.id > 0) {
          return {id:volunteer.id,email:identity.email,roles:['ANIMATOR']};
        }
      }
      if (!durableSignupEnabled() || !isDurableSignupAddress(identity.email)) return null;
      const [signup] = await this.users.query(`SELECT u.id FROM public.ovh_managed_demo_seed s
        JOIN public.ovh_test_signup_bindings b ON s.singleton
        JOIN public.users u ON u.id=b.user_id
        WHERE s.status='complete' AND s.issuer=$3 AND s.origin=$4 AND s.capture_domain=$5
          AND current_database()=$6 AND current_user=$7
          AND current_setting('neon.branch_id',true)=$8 AND current_setting('neon.endpoint_id',true)=$9
          AND b.subject=$1 AND b.email=$2 AND u.neon_auth_id=$1 AND u.email=$2 AND u."isActive"`,
      [identity.id, identity.email, demo.issuer, demo.origin, demo.captureDomain, demo.database, demo.runtimeRole, demo.branch, demo.endpoint]);
      return Number.isSafeInteger(signup?.id) && signup.id > 0
        ? { id: signup.id, email: identity.email, roles: [], [signupRestricted]: true } : null;
    }
    if (isDurableAuthCanary()) {
      if (!durableSignupEnabled() || identity.emailVerified !== true || !isDurableSignupAddress(identity.email)) return null;
      const [binding] = await this.users.query(`SELECT u.id FROM public.ovh_test_signup_bindings b
        JOIN public.users u ON u.id=b.user_id WHERE b.subject=$1 AND b.email=$2 AND u.neon_auth_id=$1
          AND u.email=$2 AND u."isActive"`, [identity.id, identity.email]);
      return Number.isSafeInteger(binding?.id) && binding.id > 0 ? { id: binding.id, email: identity.email, roles: [], [signupRestricted]: true } : null;
    }
    const user = await this.users.findOneBy({ neonAuthId: identity.id, isActive: true });
    if (!user) return null;
    const roles = await this.userRoles.find({ where: { userId: user.id }, relations: { role: true } });
    return { id: user.id, email: user.email, roles: roles.map((row) => row.role.code) };
  }
}
