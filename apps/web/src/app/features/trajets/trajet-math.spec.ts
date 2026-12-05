import { describe, expect, it } from 'vitest';
import { estimate, formatDistance, lengthM } from './trajet-math';

describe('trajet-math', () => {
  it('calcule la durée comme le serveur', () => {
    const e = estimate([[4, 45], [4, 45.009]], 3, 10);
    expect(e.walkMinutes).toBe(21);
    expect(e.durationMinutes).toBe(31);
  });
  it('ne calcule rien avec moins de deux points', () => {
    expect(estimate([[4, 45]], 3, 10).durationMinutes).toBeNull();
    expect(lengthM([])).toBe(0);
  });
  it('affiche la distance', () => {
    expect(formatDistance(null)).toBe('pas de tracé');
    expect(formatDistance(850)).toBe('850 m');
    expect(formatDistance(1500)).toBe('1,50 km');
  });
});
