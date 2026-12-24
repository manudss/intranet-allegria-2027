import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { DataSource } from 'typeorm';

export type MailSurface = 'web' | 'mobile';
const cookieName = '__Host-allegria.magic-attempt';
const cookieAttrs = 'Path=/; HttpOnly; Secure; SameSite=Lax';
const valuePattern = /^[A-Za-z0-9_-]{43}$/;
const hash = (s: string) => createHash('sha256').update(s).digest('hex');

export const clearMagicAttempt = `${cookieName}=; ${cookieAttrs}; Max-Age=0`;

// The email receives only the attempt ID. The independent browser proof never leaves
// the initiating host's HttpOnly cookie. Neon, not this proof, still verifies the email link.
export function newMagicAttempt() {
  const id = randomBytes(32).toString('base64url');
  const secret = randomBytes(32).toString('base64url');
  return { id, secret, cookie: `${cookieName}=${secret}; ${cookieAttrs}; Max-Age=300` };
}

function cookieProof(header: string | undefined) {
  const matches = (header ?? '').split(';').map(v => v.trim())
    .filter(v => v.startsWith(`${cookieName}=`)).map(v => v.slice(cookieName.length + 1));
  return matches.length === 1 && valuePattern.test(matches[0]) ? matches[0] : null;
}

@Injectable()
export class MagicMailAttempt {
  constructor(private readonly db: DataSource) {}

  async remember(attempt: ReturnType<typeof newMagicAttempt>, subject: string, surface: MailSurface) {
    await this.db.query(`WITH expired AS (DELETE FROM neon_magic_mail_attempt WHERE expires_at <= CURRENT_TIMESTAMP)
      INSERT INTO neon_magic_mail_attempt (id_hash, browser_hash, subject, surface)
      VALUES ($1, $2, $3, $4)`, [hash(attempt.id), hash(attempt.secret), subject, surface]);
  }

  async take(id: unknown, cookie: string | undefined, surface: MailSurface) {
    const proof = cookieProof(cookie);
    if (typeof id !== 'string' || !valuePattern.test(id) || !proof) return null;
    // A single SQL statement consumes only the matching proof; wrong browsers do not
    // burn otherwise valid attempts. Select the rows explicitly for TypeORM/Postgres.
    const rows: { subject: string }[] = await this.db.query(`WITH consumed AS (
      DELETE FROM neon_magic_mail_attempt WHERE id_hash=$1 AND browser_hash=$2 AND surface=$3
        AND expires_at > CURRENT_TIMESTAMP RETURNING subject)
      SELECT subject FROM consumed`, [hash(id), hash(proof), surface]);
    return rows.length === 1 ? rows[0].subject : null;
  }
}
