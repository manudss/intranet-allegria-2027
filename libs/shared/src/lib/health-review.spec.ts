import { describe, expect, it } from 'vitest';
import { EMPTY_HEALTH } from './registration-health';
import type { StructuredHealth } from './registration-health';
import { canBulkValidate, healthSignals, transitionError } from './health-review';

const base = (over: Partial<StructuredHealth> = {}): StructuredHealth => ({
  ...structuredClone(EMPTY_HEALTH),
  answers: { vaccinations: 'À jour' },
  ...over,
});

describe('healthSignals', () => {
  it('ne crée aucun signal pour une fiche sans choix « Oui » et avec justificatif de vaccins', () => {
    expect(healthSignals(base())).toEqual([]);
  });
  it('traite le vide comme une absence de signal, sauf pour les vaccins', () => {
    expect(healthSignals(base({ answers: {} }))).toEqual(['VACCINES']);
  });
  it('détecte traitement, allergie, adaptation et vigilance', () => {
    const s = healthSignals(
      base({ presence: { treatment: 'YES', asthma: 'YES', motor: 'YES', pollenAllergy: 'YES' }, foodAllergens: [] }),
    );
    expect(s).toEqual(['TREATMENT', 'ALLERGY', 'ADAPTATION', 'VIGILANCE']);
  });
  it('une catégorie alimentaire suffit pour le signal allergie', () => {
    expect(healthSignals(base({ foodAllergens: ['PEANUTS'] }))).toEqual(['ALLERGY']);
  });
});

describe('transitionError', () => {
  const ctx = { attested: true, signals: 0, followUpBy: 'a@x.test', actor: 'b@x.test' };
  it('refuse la validation sans attestation', () => {
    expect(transitionError('TO_REVIEW', 'VALIDATED', { ...ctx, attested: false })).toMatch(/Attestation/);
  });
  it('exige un second regard pour un dossier en suivi', () => {
    expect(transitionError('FOLLOW_UP', 'VALIDATED', { ...ctx, actor: 'A@x.test' })).toMatch(/Second regard/);
    expect(transitionError('FOLLOW_UP', 'VALIDATED', ctx)).toBeNull();
  });
  it('permet les autres changements', () => {
    expect(transitionError('TO_REVIEW', 'FOLLOW_UP', ctx)).toBeNull();
    expect(transitionError('VALIDATED', 'TO_REVIEW', ctx)).toBeNull();
  });
});

describe('canBulkValidate', () => {
  it('seulement à examiner, attesté, sans signal', () => {
    expect(canBulkValidate({ status: 'TO_REVIEW', attested: true, signals: [] })).toBe(true);
    expect(canBulkValidate({ status: 'TO_REVIEW', attested: false, signals: [] })).toBe(false);
    expect(canBulkValidate({ status: 'TO_REVIEW', attested: true, signals: ['ALLERGY'] })).toBe(false);
    expect(canBulkValidate({ status: 'FOLLOW_UP', attested: true, signals: [] })).toBe(false);
  });
});
