import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { EMPTY_HEALTH } from '@mej-allegria/shared';
import type { StructuredHealth } from '@mej-allegria/shared';
import { FamilyRegistration1790600000000 } from '../../../database/migrations/1790600000000-FamilyRegistration';
import { RegistrationStaffWorkflow1791600000000 } from '../../../database/migrations/1791600000000-RegistrationStaffWorkflow';
import { HealthReview1791800000000 } from '../../../database/migrations/1791800000000-HealthReview';
import { HealthReviewService } from './health-review.service';

/** Base jetable PGlite, données fictives uniquement. */
describe('Validation santé', () => {
  let pg: PGlite, svc: HealthReviewService;
  const familyId = randomUUID();
  const youth = (n: number) => '00000000-0000-4000-8000-00000000000' + n;
  const fiches = new Map<string, StructuredHealth>();
  const fiche = (over: Partial<StructuredHealth>): StructuredHealth => ({
    ...structuredClone(EMPTY_HEALTH),
    answers: { vaccinations: 'À jour' },
    signature: { name: 'Parent FICTIF', capacity: 'LEGAL', at: '2026-11-20T12:00:00Z', digest: 'x' },
    ...over,
  });
  beforeEach(async () => {
    pg = new PGlite();
    const exec = { query: async (sql: string) => pg.exec(sql) } as never;
    await new FamilyRegistration1790600000000().up(exec);
    await new RegistrationStaffWorkflow1791600000000().up(exec);
    await new HealthReview1791800000000().up(exec);
    await pg.exec(
      `CREATE TABLE users(id serial PRIMARY KEY,email varchar NOT NULL,"isActive" boolean NOT NULL DEFAULT true); INSERT INTO users(email) VALUES('a@example.test'),('b@example.test')`,
    );
    await pg.query('INSERT INTO registration_families(id,email,dossier) VALUES($1,$2,$3)', [familyId, 'famille@example.test', {}]);
    fiches.clear();
    fiches.set(youth(1), fiche({}));
    fiches.set(youth(2), fiche({ presence: { treatment: 'YES' } }));
    fiches.set(youth(3), fiche({ signature: null }));
    const db = { query: async (sql: string, params: unknown[] = []) => (await pg.query(sql, params)).rows } as never;
    const families = {
      get: async () => ({ youths: [1, 2, 3].map((n) => ({ id: youth(n), state: 'SUBMITTED' })) }),
      youth: (f: { youths: { id: string; state: string }[] }, id: string) => {
        const y = f.youths.find((x) => x.id === id);
        if (!y) throw new Error('inconnu');
        return y;
      },
    } as never;
    const health = { staffHealth: async (_f: string, y: string) => fiches.get(y) ?? null } as never;
    svc = new HealthReviewService(db, health, families);
  });
  afterEach(async () => pg.close());

  const row = (n: number) => ({ familyId, youthId: youth(n), attested: !!fiches.get(youth(n))?.signature });

  it('calcule les signaux et le lot sans signal, sans renvoyer de détail médical', async () => {
    const { rows } = await svc.enrich([row(1), row(2), row(3)], 'a@example.test');
    expect(rows[0]).toMatchObject({ status: 'TO_REVIEW', signals: [], bulkOk: true });
    expect(rows[1].signals).toEqual(['TREATMENT']);
    expect(rows[1].bulkOk).toBe(false);
    expect(rows[2].bulkOk).toBe(false);
    expect(JSON.stringify(rows)).not.toContain('bronchodilatateur');
  });

  it('valide en lot seulement les dossiers à examiner, attestés et sans signal', async () => {
    const r = await svc.bulkValidate([1, 2, 3].map((n) => ({ family: familyId, youth: youth(n) })), 'a@example.test');
    expect(r).toEqual({ validated: 1, skipped: 2 });
    const { rows } = await svc.enrich([row(1), row(2)], 'a@example.test');
    expect(rows[0].status).toBe('VALIDATED');
    expect(rows[1].status).toBe('TO_REVIEW');
    const log = await svc.journal(familyId, youth(1));
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ action: 'HEALTH_STATUS', toState: 'VALIDATED', actor: 'a@example.test' });
  });

  it('refuse la validation sans attestation', async () => {
    await expect(svc.setStatus(familyId, youth(3), 'VALIDATED', '', 'a@example.test')).rejects.toThrow(/Attestation/);
  });

  it('exige un second regard pour valider un dossier en suivi', async () => {
    await svc.setStatus(familyId, youth(2), 'FOLLOW_UP', 'Traitement à suivre', 'a@example.test');
    await expect(svc.setStatus(familyId, youth(2), 'VALIDATED', '', 'a@example.test')).rejects.toThrow(/Second regard/);
    await expect(svc.setStatus(familyId, youth(2), 'VALIDATED', 'Vu par le second', 'b@example.test')).resolves.toEqual({ status: 'VALIDATED' });
  });

  it('gère les groupes de suivi (prédéfinis et libres) avec journal', async () => {
    const groups = await svc.groups();
    expect(groups.filter((g) => g.preset)).toHaveLength(4);
    const custom = await svc.createGroup('Sortie piscine', 'a@example.test');
    await expect(svc.createGroup('sortie piscine', 'a@example.test')).rejects.toThrow(/existe/);
    await svc.setGroups(familyId, youth(2), [groups[0].id, custom.id], 'a@example.test');
    let { rows } = await svc.enrich([row(2)], 'a@example.test');
    expect(rows[0].groupIds.sort()).toEqual([groups[0].id, custom.id].sort());
    await svc.setGroups(familyId, youth(2), [custom.id], 'a@example.test');
    ({ rows } = await svc.enrich([row(2)], 'a@example.test'));
    expect(rows[0].groupIds).toEqual([custom.id]);
    await expect(svc.deleteGroup(groups[0].id)).rejects.toThrow(/prédéfini/);
    await expect(svc.deleteGroup(custom.id)).resolves.toEqual({ ok: true });
    const log = await svc.journal(familyId, youth(2));
    expect(log.map((l: { detail: string }) => l.detail)).toContain('Retiré du groupe : Traitement à gérer');
  });

  it('enregistre notes en clair, assignation et demande d’informations', async () => {
    await svc.addNote(familyId, youth(2), 'Voir l’ordonnance avec le responsable', 'a@example.test');
    expect(await svc.notes(familyId, youth(2))).toHaveLength(1);
    await expect(svc.addNote(familyId, youth(2), '   ', 'a@example.test')).rejects.toThrow();
    await svc.assign(familyId, youth(2), 'b@example.test', 'a@example.test');
    await expect(svc.assign(familyId, youth(2), 'inconnu@example.test', 'a@example.test')).rejects.toThrow(/compte actif/);
    await svc.requestInfo(familyId, youth(2), 'Pouvez-vous joindre l’ordonnance à jour ?', 'DOCUMENT', 'a@example.test');
    const { rows } = await svc.enrich([row(2)], 'a@example.test');
    expect(rows[0]).toMatchObject({ status: 'INFO_REQUESTED', assignee: 'b@example.test', notes: 1, openRequests: 1 });
  });
});
