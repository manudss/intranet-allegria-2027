import { computeMetrics, haversineM, lengthM } from './trajet-metrics';

describe('trajet-metrics', () => {
  it('mesure environ 111 km pour un degré de latitude', () => {
    expect(Math.round(haversineM([4, 45], [4, 46]) / 1000)).toBe(111);
  });

  it('donne 0 pour un tracé trop court', () => {
    expect(lengthM({ type: 'LineString', coordinates: [[4, 45]] })).toBe(0);
    expect(lengthM(null)).toBe(0);
  });

  it('calcule marche et durée avec marge', () => {
    // ~1 km vers le nord, à 3 km/h : 20 min de marche, + 10 min de marge.
    const g = { type: 'LineString' as const, coordinates: [[4, 45], [4, 45.009]] as [number, number][] };
    const m = computeMetrics(g, 3, 10);
    expect(m.distanceM).toBeGreaterThan(990);
    expect(m.distanceM).toBeLessThan(1010);
    expect(m.walkMinutes).toBe(21);
    expect(m.durationMinutes).toBe(31);
  });

  it('ne calcule rien sans tracé', () => {
    expect(computeMetrics(null, 3, 10)).toEqual({ distanceM: null, walkMinutes: null, durationMinutes: null });
  });
});
