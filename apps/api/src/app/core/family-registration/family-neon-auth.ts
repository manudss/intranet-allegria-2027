import { Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { EMPTY_CONTACT, type FamilySpace } from '@mej-allegria/shared';
import { randomUUID } from 'node:crypto';
import { NeonAuth, neonConfig, neonCookie, type NeonIdentity } from '../auth/neon-auth';

export const familyApiPath = '/api/public/family-space';
export const familyMagicCallback = `${familyApiPath}/magic/callback`;
export const familyPage = '/familles/espace-famille';
const familySession = '__Secure-alegria.family_session';
const upstreamSession = '__Secure-neon-auth.session_token';
const syntheticEmail = /^[a-z0-9][a-z0-9._+-]{0,95}@test\.alegria2027\.fr$/;

export function familyMagicConfigured(env = process.env) {
  // This is deliberately not a production switch. Keep separate providers and no paid/shared deployment.
  return env.FAMILY_AUTH_MODE === 'neon-preview';
}

export function familyNeonConfig(env = process.env) {
  const shared = neonConfig(env);
  const family = neonConfig({ ...env, NEON_AUTH_BASE_URL: env.NEON_AUTH_FAMILY_BASE_URL });
  if (!familyMagicConfigured(env) || env.PREVIEW_DEPLOYMENT !== 'true' || env.NEON_AUTH_EMAIL_LINKS_MODE !== 'capture' ||
      !/^https:\/\/al-(?:na-[1-9][0-9]{0,23}|pr[1-9][0-9]*(?:-neon)?)-api(?:-[a-z0-9]+)?\.onrender\.com$/.test(family.origin) ||
      new URL(family.base).pathname !== '/allegria_family_auth_preview/auth' ||
      new URL(family.base).origin === new URL(shared.base).origin) {
    throw new ServiceUnavailableException('Connexion famille isolée non configurée.');
  }
  return family;
}

export const familyMagicAllowed = (email: string) => syntheticEmail.test(email);

export function familyUpstreamCookie(header = '') {
  const values = header.split(';').map((v) => v.trim()).filter((v) => v.startsWith(`${familySession}=`));
  if (values.length !== 1) return '';
  return neonCookie(`${upstreamSession}=${values[0].slice(familySession.length + 1)}`);
}

export function familyBrowserCookie(cookie: string) {
  const session = neonCookie(cookie);
  if (!session) throw new UnauthorizedException('Connexion famille invalide.');
  return `${familySession}=${session.slice(upstreamSession.length + 1)}; Path=${familyApiPath}; HttpOnly; Secure; SameSite=Strict`;
}

export const clearFamilySession = `${familySession}=; Path=${familyApiPath}; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;

@Injectable()
export class FamilyNeon extends NeonAuth {
  protected override configuration() { return familyNeonConfig(); }
  protected override get challengePath() { return familyMagicCallback; }
}

@Injectable()
export class FamilyNeonAccess {
  constructor(private readonly db: DataSource, private readonly neon: FamilyNeon) {}

  async send(email: string) {
    const { origin } = familyNeonConfig();
    if (!familyMagicAllowed(email)) return [];
    // Provider creates the identity only on verified first use of the link. No role or admin session involved.
    return this.neon.requestMagicLink(email, `${origin}${familyMagicCallback}`, `${origin}${familyPage}?connexion=lien-invalide`);
  }

  async firstVerifiedFamily(identity: NeonIdentity) {
    const { base } = familyNeonConfig();
    const email = identity.email.toLowerCase();
    if (identity.emailVerified !== true || !familyMagicAllowed(email)) throw new UnauthorizedException();
    return this.db.transaction(async (m) => {
      const [linked] = await m.query(`SELECT id, email, family_auth_disabled AS disabled FROM registration_families
          WHERE family_auth_instance=$1 AND family_auth_subject=$2`, [base, identity.id]);
      if (linked) {
        if (linked.disabled || linked.email !== email) throw new UnauthorizedException();
        return linked.id as string;
      }
      const id = randomUUID();
      const dossier: FamilySpace = { id, email, contact: { ...EMPTY_CONTACT }, youths: [], revision: 0, updatedAt: new Date().toISOString() };
      // The old verified-mailbox rule may be carried over once for synthetic preview rows only.
      // Lock the UUID row and never replace a prior identity or reopen a disabled membership.
      await m.query(`INSERT INTO registration_families(id,email,dossier) VALUES($1,$2,$3) ON CONFLICT(email) DO NOTHING`, [id, email, dossier]);
      const [family] = await m.query(`SELECT id, family_auth_instance, family_auth_subject, family_auth_disabled
          FROM registration_families WHERE email=$1 FOR UPDATE`, [email]);
      if (!family || family.family_auth_disabled || (family.family_auth_subject &&
          (family.family_auth_subject !== identity.id || family.family_auth_instance !== base))) throw new UnauthorizedException();
      if (!family.family_auth_subject) {
        await m.query(`UPDATE registration_families SET family_auth_instance=$1,family_auth_subject=$2 WHERE id=$3`, [base, identity.id, family.id]);
      }
      return family.id as string;
    });
  }

  async complete(verifier: string, header?: string) {
    const session = await this.neon.finishMagicLink(verifier, header);
    if (!session) throw new UnauthorizedException();
    try {
      await this.firstVerifiedFamily(session.user);
      return familyBrowserCookie(session.cookie);
    } catch (err) {
      await this.neon.signOut(session.cookie).catch(() => undefined);
      throw err;
    }
  }

  async owner(header?: string) {
    const { base } = familyNeonConfig();
    const user = await this.neon.getSession(familyUpstreamCookie(header));
    if (user?.emailVerified !== true || !familyMagicAllowed(user.email.toLowerCase())) throw new UnauthorizedException();
    const [row] = await this.db.query(`SELECT id FROM registration_families WHERE family_auth_instance=$1 AND
      family_auth_subject=$2 AND email=$3 AND family_auth_disabled=false`, [base, user.id, user.email.toLowerCase()]);
    if (!row) throw new UnauthorizedException();
    return row.id as string;
  }

  async logout(header?: string) {
    await this.neon.signOut(familyUpstreamCookie(header));
  }
}
