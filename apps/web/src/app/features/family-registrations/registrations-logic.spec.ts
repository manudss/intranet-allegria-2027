import { describe, expect, it } from 'vitest';
import type { RegistrationStaffRow } from '../../models/models';
import {
  EMPTY_FILTERS,
  activeFilterCount,
  afterDecision,
  canDecide,
  decisionsFor,
  displayName,
  initials,
  neighbour,
  shortcutDecision,
  toQuery,
  readSavedViews,
  withSavedView,
  withoutSavedView,
} from './registrations-logic';

const row = (n: string, state = 'SUBMITTED', over: Partial<RegistrationStaffRow> = {}): RegistrationStaffRow => ({
  familyId: 'f' + n, youthId: 'y' + n, revision: 1, firstName: n, lastName: 'FICTIF', email: n + '@example.test', contactName: 'Parent', state,
  dioceseId: 'x', dioceseLabel: 'Lyon', mejAgeGroup: 'TA', city: '', submittedAt: null, updatedAt: '', signed: 3, required: 3, simulation: 'NOT_TESTED',
  correction: '', participantId: null, assignee: null, openedBy: null, ...over,
});

describe('logique de la page Inscriptions des familles', () => {
  it('construit la requête sans champ vide et garde le tri', () => {
    expect(toQuery(EMPTY_FILTERS)).toEqual({ sort: 'priority', q: undefined, state: undefined, assignee: undefined, diocese: undefined, branch: undefined, incomplete: undefined });
    const q = toQuery({ ...EMPTY_FILTERS, q: ' camille ', assignee: 'me', incomplete: true }, { page: 2, pageSize: 25 });
    expect(q).toMatchObject({ q: 'camille', assignee: 'me', incomplete: '1', page: 2, pageSize: 25 });
    expect(activeFilterCount({ ...EMPTY_FILTERS, q: 'a', branch: 'TA' })).toBe(2);
  });
  it('calcule des initiales et un nom lisibles depuis l’adresse', () => {
    expect(initials('marie.durand@example.test')).toBe('MD');
    expect(initials('marie@example.test')).toBe('MA');
    expect(initials(null)).toBe('–');
    expect(displayName('marie.durand@example.test')).toBe('Marie Durand');
    expect(displayName(null)).toBe('Non assigné');
  });
  it('n’autorise une décision que sur un dossier envoyé et jamais vers son statut actuel', () => {
    expect(canDecide(row('a', 'DRAFT'))).toBe(false);
    expect(decisionsFor(row('a', 'DRAFT'))).toEqual([]);
    expect(decisionsFor(row('a', 'VALIDATED'))).not.toContain('VALIDATED');
    expect(decisionsFor(row('a', 'SUBMITTED'))).toEqual(['VALIDATED', 'CONFIRMED', 'CORRECTION', 'REFUSED']);
  });
  it('navigue dans la file et avance après une décision', () => {
    const rows = [row('a'), row('b'), row('c')];
    expect(neighbour(rows, 'fa/ya', 1)?.firstName).toBe('b');
    expect(neighbour(rows, 'fc/yc', 1)?.firstName).toBe('c');
    expect(neighbour(rows, 'fa/ya', -1)?.firstName).toBe('a');
    expect(neighbour(rows, null, 1)?.firstName).toBe('a');
    expect(neighbour([], null, 1)).toBeNull();
    expect(afterDecision(rows, 'fa/ya')?.firstName).toBe('b');
    expect(afterDecision(rows, 'fc/yc')?.firstName).toBe('b');
    expect(afterDecision([row('a')], 'fa/ya')).toBeNull();
  });
  it('ne déclenche les raccourcis V, C, R que hors champ de saisie', () => {
    expect(shortcutDecision({ key: 'v', target: { tagName: 'BODY' } })).toBe('VALIDATED');
    expect(shortcutDecision({ key: 'C', target: { tagName: 'DIV' } })).toBe('CORRECTION');
    expect(shortcutDecision({ key: 'r' })).toBe('REFUSED');
    expect(shortcutDecision({ key: 'v', target: { tagName: 'TEXTAREA' } })).toBeNull();
    expect(shortcutDecision({ key: 'v', ctrlKey: true })).toBeNull();
    expect(shortcutDecision({ key: 'x' })).toBeNull();
  });
});

describe('vues enregistrées', () => {
  it('ajoute, remplace par nom, borne à 12 et supprime', () => {
    let l = withSavedView([], ' Mes dossiers ', { ...EMPTY_FILTERS, assignee: 'me' });
    expect(l).toHaveLength(1);
    l = withSavedView(l, 'mes dossiers', { ...EMPTY_FILTERS, diocese: 'x' });
    expect(l).toHaveLength(1);
    expect(l[0].filters.diocese).toBe('x');
    expect(withSavedView(l, '  ', EMPTY_FILTERS)).toBe(l);
    for (let i = 0; i < 20; i++) l = withSavedView(l, 'v' + i, EMPTY_FILTERS);
    expect(l).toHaveLength(12);
    expect(withoutSavedView(l, 'v19')).toHaveLength(11);
  });
  it('relit un stockage abîmé sans planter et complète les filtres manquants', () => {
    expect(readSavedViews({ getItem: () => '{oups' })).toEqual([]);
    expect(readSavedViews({ getItem: () => '{"a":1}' })).toEqual([]);
    const v = readSavedViews({ getItem: () => JSON.stringify([{ name: 'X', filters: { q: 'a' } }, { nom: 'bad' }]) });
    expect(v).toHaveLength(1);
    expect(v[0].filters).toEqual({ ...EMPTY_FILTERS, q: 'a' });
  });
});
