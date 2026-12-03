import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { FamilyRegistration1790600000000 } from '../../../database/migrations/1790600000000-FamilyRegistration';
import { RegistrationStaffWorkflow1791600000000 } from '../../../database/migrations/1791600000000-RegistrationStaffWorkflow';
import { FamilyRegistrationService, digest } from './family-registration.service';
import { RegistrationStaffService } from './registration-staff.service';
import { DEFAULT_FAMILY_RULES, DIOCESES, EMPTY_CONTACT } from '@mej-allegria/shared';

/** Base jetable PGlite, données fictives uniquement, aucun envoi de courriel. */
describe('Traitement staff des inscriptions', () => {
  let pg: PGlite, family: FamilyRegistrationService, staff: RegistrationStaffService;
  beforeEach(async () => {
    pg = new PGlite();
    const exec = { query: async (sql: string) => pg.exec(sql) } as never;
    await new FamilyRegistration1790600000000().up(exec);
    await new RegistrationStaffWorkflow1791600000000().up(exec);
    await pg.exec(
      "CREATE TABLE test_participants(id serial PRIMARY KEY,data jsonb NOT NULL); CREATE TABLE groups(id serial PRIMARY KEY, name varchar NOT NULL, diocese varchar); INSERT INTO groups(name, diocese) VALUES('Délégation fictive','Lyon')",
    );
    const query = async (sql: string, params: unknown[] = []) => (await pg.query(sql, params)).rows;
    const repo = {
      create: (v: unknown) => v,
      save: async (v: { id?: number }) => {
        const [r] = await query('INSERT INTO test_participants(data) VALUES($1) RETURNING id', [v]);
        return { ...v, id: (r as { id: number }).id };
      },
      update: async (id: number, v: unknown) =>
        query('UPDATE test_participants SET data=data||$1::jsonb WHERE id=$2', [v, id]),
    };
    const db = {
      query,
      transaction: async (fn: (m: unknown) => unknown) => {
        await pg.exec('BEGIN');
        try {
          const r = await fn({ query, getRepository: () => repo });
          await pg.exec('COMMIT');
          return r;
        } catch (e) {
          await pg.exec('ROLLBACK');
          throw e;
        }
      },
    };
    family = new FamilyRegistrationService(db as never, { get: () => undefined } as never);
    staff = new RegistrationStaffService(db as never, family);
    await family.configure({ ...DEFAULT_FAMILY_RULES, registrationOpen: true, ageReferenceDate: '2027-10-30' });
  });
  afterEach(async () => pg.close());

  /** Crée une famille fictive avec un jeune envoyé. */
  async function submitted(first: string, over: Record<string, string> = {}, mail = first.toLowerCase() + '@example.test') {
    const id = randomUUID();
    await pg.query('INSERT INTO registration_challenges(id,email,digest,"expiresAt") VALUES($1,$2,$3,now()+interval \'10 minutes\')', [id, mail, digest(id + '12345678')]);
    const a = await family.verify(id, '12345678');
    let s = await family.add(a.familyId, 0);
    const y = s.youths[0].id;
    s = await family.saveContact(a.familyId, s.revision, { ...EMPTY_CONTACT, name: 'Parent fictif', phone: '0600000000', emergencyName: 'Urgence fictive', emergencyPhone: '0600000001' });
    s = await family.saveYouth(a.familyId, y, s.revision, {
      identity: { firstName: first, lastName: 'FICTIF', dateOfBirth: '2012-05-01', sex: 'FEMALE', mejAgeGroup: 'TA', dioceseId: DIOCESES[0].id, legalCapacity: 'LEGAL', delegationId: '1', ...over },
      logistics: { presence: 'FULL' },
    });
    s = await family.submit(a.familyId, y, s.revision, true);
    return { familyId: a.familyId, youthId: y, revision: s.revision };
  }

  it('journalise une décision avec le statut avant et après, le motif et l’auteur', async () => {
    const d = await submitted('Camille');
    await family.review(d.familyId, d.youthId, d.revision, 'CORRECTION', 'Pièce illisible', 'marie@example.test');
    const h = await staff.history(d.familyId, d.youthId);
    expect(h[0]).toMatchObject({ action: 'STAFF_CORRECTION', actor: 'marie@example.test', fromState: 'SUBMITTED', toState: 'CORRECTION', detail: 'Pièce illisible' });
  });

  it('ajoute une note interne dans l’historique et refuse une note vide ou trop longue', async () => {
    const d = await submitted('Camille');
    const h = await staff.note(d.familyId, d.youthId, 'Famille jointe par téléphone', 'paul@example.test');
    expect(h[0]).toMatchObject({ action: 'STAFF_NOTE', actor: 'paul@example.test', detail: 'Famille jointe par téléphone' });
    await expect(staff.note(d.familyId, d.youthId, '  ', 'paul@example.test')).rejects.toThrow();
    await expect(staff.note(d.familyId, d.youthId, 'x'.repeat(501), 'paul@example.test')).rejects.toThrow();
  });

  it('garde le journal en lecture seule : une ligne existante ne peut pas être modifiée', async () => {
    const d = await submitted('Camille');
    await staff.note(d.familyId, d.youthId, 'Note', 'paul@example.test');
    await expect(pg.query("UPDATE registration_audit SET actor='autre@example.test'")).rejects.toThrow('lecture seule');
    expect((await staff.history(d.familyId, d.youthId))[0].actor).toBe('paul@example.test');
  });

  it('ne mélange pas les historiques de deux dossiers et refuse un jeune d’une autre famille', async () => {
    const a = await submitted('Camille'), b = await submitted('Alexis');
    await staff.note(a.familyId, a.youthId, 'Note A', 'paul@example.test');
    expect((await staff.history(b.familyId, b.youthId)).some((e) => e.detail === 'Note A')).toBe(false);
    await expect(staff.history(a.familyId, b.youthId)).rejects.toThrow();
  });
});
