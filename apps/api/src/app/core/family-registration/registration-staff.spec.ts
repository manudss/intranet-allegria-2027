import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { FamilyRegistration1790600000000 } from '../../../database/migrations/1790600000000-FamilyRegistration';
import { RegistrationStaffWorkflow1791600000000 } from '../../../database/migrations/1791600000000-RegistrationStaffWorkflow';
import { FamilyRegistrationService, digest } from './family-registration.service';
import { RegistrationStaffService, cleanItems } from './registration-staff.service';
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
      "CREATE TABLE users(id serial PRIMARY KEY,email varchar NOT NULL,\"isActive\" boolean NOT NULL DEFAULT true); INSERT INTO users(email,\"isActive\") VALUES('marie@example.test',true),('paul@example.test',true),('parti@example.test',false); CREATE TABLE test_participants(id serial PRIMARY KEY,data jsonb NOT NULL); CREATE TABLE groups(id serial PRIMARY KEY, name varchar NOT NULL, diocese varchar); INSERT INTO groups(name, diocese) VALUES('Délégation fictive','Lyon')",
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

  it('cache les lignes « santé » du journal sans accès à tous les groupes', async () => {
    const d = await submitted('Lou');
    await pg.query(`INSERT INTO registration_audit(family_id,"youthId",action,actor) VALUES($1,$2,'HEALTH_READ','medecin@example.test')`, [d.familyId, d.youthId]);
    expect((await staff.history(d.familyId, d.youthId)).map((e) => e.action)).not.toContain('HEALTH_READ');
    expect((await staff.history(d.familyId, d.youthId, 200, true)).map((e) => e.action)).toContain('HEALTH_READ');
    expect((await staff.note(d.familyId, d.youthId, 'ok', 'paul@example.test')).map((e) => e.action)).not.toContain('HEALTH_READ');
  });

  it('écarte les doublons et refuse une liste de dossiers mal formée', async () => {
    const d = await submitted('Noa');
    const it = { family: d.familyId, youth: d.youthId };
    expect(cleanItems([it, it, { ...it }])).toHaveLength(1);
    expect(() => cleanItems([{ family: 1, youth: 'x' }])).toThrow();
    expect(cleanItems('nope')).toEqual([]);
    const r = await staff.bulkReview([it, it], 'VALIDATED', '', 'marie@example.test');
    expect(r.done).toBe(1);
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

  it('assigne, réassigne et libère un dossier, avec une ligne de journal par changement', async () => {
    const d = await submitted('Camille');
    await staff.assign(d.familyId, d.youthId, 'marie@example.test', 'paul@example.test');
    await staff.assign(d.familyId, d.youthId, 'marie@example.test', 'paul@example.test');
    expect((await staff.assignments()).get(d.familyId + '/' + d.youthId)).toBe('marie@example.test');
    await staff.assign(d.familyId, d.youthId, 'paul@example.test', 'marie@example.test');
    await staff.assign(d.familyId, d.youthId, null, 'marie@example.test');
    expect((await staff.assignments()).size).toBe(0);
    const log = (await staff.history(d.familyId, d.youthId)).filter((e) => e.action === 'STAFF_ASSIGN').map((e) => e.detail).reverse();
    expect(log).toEqual(['non assigné → marie@example.test', 'marie@example.test → paul@example.test', 'paul@example.test → non assigné']);
  });

  it('refuse un assigné sans compte actif ou une adresse invalide', async () => {
    const d = await submitted('Camille');
    await expect(staff.assign(d.familyId, d.youthId, 'parti@example.test', 'marie@example.test')).rejects.toThrow('compte actif');
    await expect(staff.assign(d.familyId, d.youthId, 'inconnu@example.test', 'marie@example.test')).rejects.toThrow();
    await expect(staff.assign(d.familyId, d.youthId, 'pas-un-mail', 'marie@example.test')).rejects.toThrow();
    expect((await staff.assignments()).size).toBe(0);
  });

  it('assigne en masse (max 100) avec une ligne de journal par dossier', async () => {
    const a = await submitted('Camille'), b = await submitted('Alexis');
    await staff.assignMany([{ family: a.familyId, youth: a.youthId }, { family: b.familyId, youth: b.youthId }], 'paul@example.test', 'marie@example.test');
    expect((await staff.assignments()).size).toBe(2);
    expect((await staff.history(b.familyId, b.youthId))[0].action).toBe('STAFF_ASSIGN');
    await expect(staff.assignMany([], 'paul@example.test', 'marie@example.test')).rejects.toThrow();
    await expect(staff.assignMany(Array.from({ length: 101 }, (_, i) => ({ family: a.familyId, youth: 'y' + i })), 'paul@example.test', 'marie@example.test')).rejects.toThrow();
  });

  it('signale « ouvert par » aux autres, jamais à soi-même, et ne journalise l’ouverture qu’une fois par 30 minutes', async () => {
    const d = await submitted('Camille');
    await staff.touch(d.familyId, d.youthId, 'marie@example.test');
    await staff.touch(d.familyId, d.youthId, 'marie@example.test');
    expect((await staff.openedBy('paul@example.test')).get(d.familyId + '/' + d.youthId)).toBe('marie@example.test');
    expect((await staff.openedBy('marie@example.test')).size).toBe(0);
    expect((await staff.history(d.familyId, d.youthId)).filter((e) => e.action === 'STAFF_OPEN')).toHaveLength(1);
    await pg.query("UPDATE registration_presence SET \"seenAt\"=now()-interval '5 minutes'");
    expect((await staff.openedBy('paul@example.test')).size).toBe(0);
  });

  it('liste les comptes actifs assignables', async () => {
    expect(await staff.staffMembers()).toEqual(['marie@example.test', 'paul@example.test']);
  });

  describe('liste paginée, filtres, décisions groupées et export', () => {
    async function seed() {
      const a = await submitted('Camille', { city: 'Lyon' });
      const b = await submitted('Alexis', { mejAgeGroup: 'ES', city: 'Grenoble' });
      const c = await submitted('Éloïse', { city: 'Annecy' });
      await family.review(c.familyId, c.youthId, c.revision, 'VALIDATED', '', 'marie@example.test');
      return { a, b, c, all: await family.list() };
    }
    it('filtre sans tenir compte des accents ni de la casse, et compte par statut', async () => {
      const { all } = await seed();
      const r = await staff.page(all, { q: 'eloise' }, 'marie@example.test');
      expect(r.rows.map((x) => x.firstName)).toEqual(['Éloïse']);
      const s = await staff.page(all, {}, 'marie@example.test');
      expect(s.counts).toMatchObject({ ALL: 3, SUBMITTED: 2, VALIDATED: 1 });
      expect((await staff.page(all, { state: 'SUBMITTED' }, 'marie@example.test')).total).toBe(2);
      expect((await staff.page(all, { state: 'SUBMITTED' }, 'marie@example.test')).counts.VALIDATED).toBe(1);
      expect((await staff.page(all, { branch: 'ES' }, 'marie@example.test')).rows[0].firstName).toBe('Alexis');
    });
    it('pagine côté serveur, borne la taille de page et met à traiter avant validé par défaut', async () => {
      const { all } = await seed();
      const p1 = await staff.page(all, { pageSize: 5, page: 1 }, 'marie@example.test');
      expect(p1).toMatchObject({ pageSize: 5, pages: 1, total: 3 });
      expect(p1.rows.map((x) => x.state)).toEqual(['SUBMITTED', 'SUBMITTED', 'VALIDATED']);
      expect((await staff.page(all, { pageSize: 1000 }, 'marie@example.test')).pageSize).toBe(100);
      expect((await staff.page(all, { page: 99 }, 'marie@example.test')).page).toBe(1);
    });
    it('filtre par assignation : moi, non assignés, une personne', async () => {
      const { a, all } = await seed();
      await staff.assign(a.familyId, a.youthId, 'marie@example.test', 'paul@example.test');
      const me = await staff.page(all, { assignee: 'me' }, 'Marie@example.test');
      expect(me.rows.map((x) => x.firstName)).toEqual(['Camille']);
      expect(me.mine).toBe(1);
      expect((await staff.page(all, { assignee: 'none' }, 'marie@example.test')).total).toBe(2);
      expect((await staff.page(all, { assignee: 'paul@example.test' }, 'marie@example.test')).total).toBe(0);
    });
    it('retrouve un dossier par numéro de participant et renvoie la fiche détaillée', async () => {
      const { a, all } = await seed();
      const pid = (await staff.rows(all, 'x@example.test')).find((r) => r.youthId === a.youthId)!.participantId;
      expect(pid).not.toBeNull();
      const r = await staff.page(all, { participant: String(pid) }, 'x@example.test');
      expect(r.rows.map((x) => x.youthId)).toEqual([a.youthId]);
      const d = await staff.detail(a.familyId, a.youthId);
      expect(d.youth.identity.firstName).toBe('Camille');
      expect(d.revision).toBeGreaterThan(0);
      await expect(staff.detail(a.familyId, randomUUID())).rejects.toThrow();
    });
    it('ne renvoie aucune donnée de santé ni champ interne de la famille dans les lignes', async () => {
      const { all } = await seed();
      const json = JSON.stringify((await staff.page(all, {}, 'marie@example.test')).rows);
      expect(json).not.toMatch(/health|sanitaire|envelope|allerg/i);
    });
    it('décide en masse, journalise chaque dossier et liste les échecs sans bloquer les autres', async () => {
      const { a, b } = await seed();
      const draft = randomUUID();
      const r = await staff.bulkReview([{ family: a.familyId, youth: a.youthId }, { family: b.familyId, youth: b.youthId }, { family: a.familyId, youth: draft }], 'VALIDATED', '', 'marie@example.test');
      expect(r.done).toBe(2);
      expect(r.failed).toHaveLength(1);
      expect((await staff.history(b.familyId, b.youthId))[0]).toMatchObject({ action: 'STAFF_VALIDATED', toState: 'VALIDATED', fromState: 'SUBMITTED' });
      await expect(staff.bulkReview([], 'VALIDATED', '', 'x@example.test')).rejects.toThrow();
      await expect(staff.bulkReview([{ family: a.familyId, youth: a.youthId }], 'DRAFT', '', 'x@example.test')).rejects.toThrow();
      const bad = await staff.bulkReview([{ family: a.familyId, youth: a.youthId }], 'CORRECTION', '  ', 'x@example.test');
      expect(bad.failed).toHaveLength(1);
    });
    it('exporte en CSV protégé contre les formules, sans santé, avec une ligne de journal par dossier', async () => {
      const x = await submitted('Camille', { city: '=HYPERLINK("http://example.test")' });
      void x;
      const all = await family.list();
      const csv = await staff.exportCsv(all, { state: 'SUBMITTED' }, 'marie@example.test');
      expect(csv.startsWith('\ufeff"Prénom"')).toBe(true);
      expect(csv).toContain('"\'=HYPERLINK(""http://example.test"")"');
      expect(csv.trim().split('\r\n')).toHaveLength(2);
      expect((await staff.history(x.familyId, x.youthId))[0].action).toBe('STAFF_EXPORT');
    });
  });
});
