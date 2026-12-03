import { describe, expect, it } from 'vitest';
import { autoColor, autoColorFromIndex, NEUTRAL_COLOR } from './auto-color';

describe('autoColor', () => {
  it('retourne toujours la même couleur pour une même valeur', () => {
    expect(autoColor('À faire')).toEqual(autoColor('À faire'));
  });

  it('distingue les statuts entre eux', () => {
    const bases = new Set(
      ['Brouillon', 'À faire', 'En cours', 'Terminée', 'Annulée', 'Non réalisée'].map(
        (status) => autoColor(status).base,
      ),
    );
    expect(bases.size).toBe(6);
  });

  it('retourne la couleur neutre pour un index invalide', () => {
    expect(autoColorFromIndex(-1)).toBe(NEUTRAL_COLOR);
  });
});
