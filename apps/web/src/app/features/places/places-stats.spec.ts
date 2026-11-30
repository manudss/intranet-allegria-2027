// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { PLACE_KINDS, PLACE_KIND_COLORS, PLACE_TRACK_LOGOS, PlaceListItem } from './places.models';
import { placeStats, tabFromQuery } from './places-stats';

const base: PlaceListItem = { id: 7, name: 'Salle', kind: 'GATHERING', track: 'COMMON', address: null, postalCode: null, city: null, latitude: null, longitude: null, isActive: true, rooms: [] };

describe('lieux : statistiques cliquables, couleurs, logos', () => {
  it('chaque statistique visible pointe vers son onglet, salles comprises', () => {
    const s = placeStats({ ...base, counts: { events: 2, shifts: 5, groups: 1 }, rooms: [{ id: 1, name: 'A', displayName: 'Salle · A' }] });
    expect(s.map((x) => x.tab)).toEqual(['events', 'shifts', 'groups', 'rooms']);
    expect(s[1].text).toBe('5 créneaux');
  });
  it('un compteur absent (droit manquant) ne produit aucun lien', () => {
    expect(placeStats({ ...base, counts: { shifts: 3 } }).map((x) => x.tab)).toEqual(['shifts']);
    expect(placeStats(base)).toEqual([]);
  });
  it("l'onglet d'URL inconnu est ignoré", () => {
    expect(tabFromQuery('groups')).toBe('groups');
    expect(tabFromQuery('teams')).toBe('teams');
    expect(tabFromQuery('zzz')).toBeNull();
    expect(tabFromQuery(null)).toBeNull();
  });
  it('chaque type a une couleur propre et chaque branche des logos', () => {
    expect(new Set(PLACE_KINDS.map((k) => PLACE_KIND_COLORS[k])).size).toBe(PLACE_KINDS.length);
    expect(PLACE_TRACK_LOGOS.TA).toEqual(['/assets/branches/ta.jpg']);
    expect(PLACE_TRACK_LOGOS.COMMON.length).toBe(2);
  });
});
