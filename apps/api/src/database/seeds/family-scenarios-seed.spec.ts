import { describe, expect, it } from 'vitest';
import { buildFamilyScenarios } from './family-scenarios-seed';
import { DEMO_JPEG_BASE64, DEMO_PNG_BASE64 } from './demo-pieces.data';

describe('Cas fictifs supplémentaires des inscriptions', () => {
  const { families, cases } = buildFamilyScenarios();
  const youths = families.flatMap((f) => f.youths);
  it('couvre les sept statuts, des dossiers incomplets, retirés, plusieurs jeunes et un volume pour la pagination', () => {
    expect(new Set(youths.map((y) => y.state))).toEqual(new Set(['DRAFT', 'SUBMITTED', 'CORRECTION', 'VALIDATED', 'CONFIRMED', 'REFUSED', 'CANCELLED']));
    expect(youths.length).toBeGreaterThan(50);
    expect(families.some((f) => f.youths.length === 2)).toBe(true);
    expect(youths.some((y) => y.signatures.some((s) => s.withdrawnAt))).toBe(true);
    expect(youths.some((y) => y.state === 'SUBMITTED' && !y.signatures.length)).toBe(true);
    expect(youths.some((y) => y.logistics.presence === 'PARTIAL')).toBe(true);
    expect(new Set(youths.map((y) => y.identity.dioceseId)).size).toBeGreaterThan(2);
  });
  it('couvre les trois types de pièces et les trois statuts de pièce, avec motif pour une correction', () => {
    const pieces = cases.flatMap((c) => c.pieces);
    expect(new Set(pieces.map((p) => p.kind))).toEqual(new Set(['pdf', 'png', 'jpeg']));
    expect(new Set(pieces.map((p) => p.status))).toEqual(new Set(['RECEIVED', 'ACCEPTED', 'CORRECTION']));
    expect(pieces.filter((p) => p.status === 'CORRECTION').every((p) => p.reason)).toBe(true);
  });
  it('ne contient que des adresses d’exemple, aucune donnée de santé, et des images valides', () => {
    expect(families.every((f) => f.email.endsWith('@example.test'))).toBe(true);
    expect(JSON.stringify(families)).not.toMatch(/allerg|médic|sanitaire/i);
    expect(Buffer.from(DEMO_PNG_BASE64, 'base64').subarray(1, 4).toString()).toBe('PNG');
    expect(Buffer.from(DEMO_JPEG_BASE64, 'base64')[0]).toBe(255);
  });
  it('attache assignations et historique à des dossiers existants', () => {
    const ids = new Set(youths.map((y) => y.id));
    expect(cases.every((c) => ids.has(c.youthId))).toBe(true);
    expect(cases.some((c) => c.assignee)).toBe(true);
    expect(cases.some((c) => c.audit.some((e) => e.action === 'STAFF_NOTE'))).toBe(true);
  });
});

describe('écriture en base des cas fictifs', () => {
  it('insère familles, pièces, assignations et historique, lisibles par le journal', async () => {
    const { PGlite } = await import('@electric-sql/pglite');
    const { FamilyRegistration1790600000000 } = await import('../migrations/1790600000000-FamilyRegistration');
    const { RegistrationStaffWorkflow1791600000000 } = await import('../migrations/1791600000000-RegistrationStaffWorkflow');
    const { seedFamilyScenarios } = await import('./family-scenarios-seed');
    const pg = new PGlite();
    const exec = { query: async (sql: string) => pg.exec(sql) } as never;
    await new FamilyRegistration1790600000000().up(exec);
    await new RegistrationStaffWorkflow1791600000000().up(exec);
    const r = await seedFamilyScenarios({ query: async (sql, params) => (await pg.query(sql, params as never[])).rows });
    expect(r.families).toBeGreaterThan(40);
    const docs = (await pg.query('SELECT mime, count(*)::int AS n FROM registration_documents GROUP BY mime')).rows as { mime: string; n: number }[];
    expect(docs.map((d) => d.mime).sort()).toEqual(['application/pdf', 'image/jpeg', 'image/png']);
    expect(((await pg.query('SELECT count(*)::int AS n FROM registration_assignments')).rows[0] as { n: number }).n).toBeGreaterThan(5);
    expect(((await pg.query("SELECT count(*)::int AS n FROM registration_audit WHERE action='STAFF_NOTE'")).rows[0] as { n: number }).n).toBeGreaterThan(0);
    await pg.close();
  });
});
