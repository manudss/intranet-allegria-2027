import { describe, expect, it } from 'vitest';
import { PLACES_DEMO_SEED, PLACE_REFS, loadPlaceIndex } from './places-demo-seed';

describe('référentiel de lieux de démonstration', () => {
  it('chaque texte de lieu des seeds pointe vers un lieu (et une salle) qui existe dans le référentiel', () => {
    const byName = new Map(PLACES_DEMO_SEED.map((p) => [p.name, p]));
    for (const [ref, target] of Object.entries(PLACE_REFS)) {
      const place = byName.get(target.place);
      expect(place, `${ref} -> lieu ${target.place}`).toBeDefined();
      if (target.room) expect(place?.rooms, `${ref} -> salle ${target.room}`).toContain(target.room);
    }
  });

  it('noms de lieux et de salles uniques (insensible à la casse)', () => {
    const names = PLACES_DEMO_SEED.map((p) => p.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
    for (const p of PLACES_DEMO_SEED) {
      const rooms = p.rooms.map((r) => r.toLowerCase());
      expect(new Set(rooms).size).toBe(rooms.length);
    }
  });

  it('le point GPS va par paire et reste en France métropolitaine (données fictives)', () => {
    for (const p of PLACES_DEMO_SEED) {
      expect(p.latitude === null).toBe(p.longitude === null);
      if (p.latitude !== null) {
        expect(p.latitude).toBeGreaterThan(41);
        expect(p.latitude).toBeLessThan(52);
      }
    }
  });

  it('l\'index résout « Lieu · Salle » et renvoie null pour un texte inconnu (le seed garde alors le texte libre)', async () => {
    const places = [{ id: 5, name: 'Restaurant scolaire (exemple)' }];
    const rooms = [{ id: 9, placeId: 5, name: 'Réfectoire A' }];
    const index = await loadPlaceIndex({
      getRepository: ((entity: { name: string }) => ({ find: async () => (entity.name === 'Place' ? places : rooms) })) as never,
    });
    expect(index.resolve('Refectoire A')).toEqual({ placeId: 5, roomId: 9, label: 'Restaurant scolaire (exemple) · Réfectoire A' });
    expect(index.resolve('Texte inconnu')).toBeNull();
  });
});
