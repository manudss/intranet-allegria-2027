import { describe, expect, it } from 'vitest';
import { placeInitials } from './place-initials';

describe('placeInitials (liste et fiche partagent la même règle)', () => {
  it('mêmes initiales pour les lieux vus en liste et en fiche', () => {
    expect(placeInitials('Grande salle (exemple)')).toBe('GS');
    expect(placeInitials('Gare routière (exemple)')).toBe('GR');
    expect(placeInitials('Parc · Nord')).toBe('PN');
    expect(placeInitials('  ')).toBe('');
  });
});
