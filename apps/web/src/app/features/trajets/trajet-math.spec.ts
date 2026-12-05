import { describe, expect, it } from 'vitest';
import { bestInsertIndex, estimate, formatDistance, lengthM } from './trajet-math';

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
  it('insère un point du milieu sur le tronçon le plus proche, pas en fin', () => {
    const pts: [number, number][] = [[4, 45], [4.01, 45], [4.02, 45]];
    expect(bestInsertIndex(pts, [4.005, 45.001])).toBe(1);
    expect(bestInsertIndex(pts, [4.015, 45.001])).toBe(2);
  });
  it('insère en bout un point qui prolonge le tracé', () => {
    const pts: [number, number][] = [[4, 45], [4.01, 45]];
    expect(bestInsertIndex(pts, [4.02, 45])).toBe(2);
    expect(bestInsertIndex(pts, [3.99, 45])).toBe(0);
    expect(bestInsertIndex([[4, 45]], [4.01, 45])).toBe(1);
  });
});
