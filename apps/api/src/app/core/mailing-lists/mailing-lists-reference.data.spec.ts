import { describe, expect, it } from 'vitest';
import { REFERENCE_MAILING_LISTS } from '../../../database/mailing-lists-reference.data';
import { managedListAddress } from './mailing-list-plan';

describe('Listes de diffusion de référence', () => {
  it('couvre chaque commission et chaque sous-commission, plus le COPIL', () => {
    const kinds = REFERENCE_MAILING_LISTS.map((list) => list.kind);
    expect(kinds.filter((kind) => kind === 'COPIL')).toHaveLength(1);
    expect(kinds.filter((kind) => kind === 'COMMISSION')).toHaveLength(7);
    expect(kinds.filter((kind) => kind === 'SUB_COMMISSION')).toHaveLength(11);
    expect(new Set(REFERENCE_MAILING_LISTS.map((list) => list.teamCode)).size).toBe(
      REFERENCE_MAILING_LISTS.length,
    );
    expect(new Set(REFERENCE_MAILING_LISTS.map((list) => list.localPart)).size).toBe(
      REFERENCE_MAILING_LISTS.length,
    );
  });

  it('garde chaque alias dans l’espace géré et sous la limite de longueur', () => {
    for (const list of REFERENCE_MAILING_LISTS) {
      expect(list.localPart.length).toBeLessThanOrEqual(48);
      expect(managedListAddress(`${list.localPart}@listes.example`)).toBe(
        `${list.localPart}@listes.example`,
      );
    }
  });

  it('écrit à toute la branche pour une commission et à tous les bénévoles pour le COPIL', () => {
    for (const list of REFERENCE_MAILING_LISTS) {
      expect(list.managerTeamCode).toBe(list.teamCode);
      if (list.kind === 'COPIL') {
        expect(list.policy).toBe('copil-broadcast');
        expect(list.audience).toBe('all-volunteers');
      } else {
        expect(list.policy).toBe('moderated-broadcast');
        expect(list.audience).toBe('team-and-descendants');
      }
    }
  });
});
