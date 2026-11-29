import { PlaceListItem } from './places.models';

export type PlaceTab = 'events' | 'shifts' | 'groups' | 'teams' | 'rooms';
export interface PlaceStat {
  tab: PlaceTab;
  text: string;
}

/** Statistiques d'une carte de lieu, chacune pointant vers l'onglet correspondant de la fiche. Seuls les compteurs visibles (droits du module) sont listés. */
export function placeStats(p: PlaceListItem): PlaceStat[] {
  const out: PlaceStat[] = [];
  if (p.counts?.events != null) out.push({ tab: 'events', text: `${p.counts.events} évén.` });
  if (p.counts?.shifts != null) out.push({ tab: 'shifts', text: `${p.counts.shifts} créneaux` });
  if (p.counts?.groups != null) out.push({ tab: 'groups', text: `${p.counts.groups} groupes` });
  if (p.rooms.length) out.push({ tab: 'rooms', text: `${p.rooms.length} salles` });
  return out;
}

/** Onglet demandé dans l'URL (?onglet=…), ou null s'il est inconnu. */
export function tabFromQuery(value: string | null): PlaceTab | null {
  return value === 'events' || value === 'shifts' || value === 'groups' || value === 'teams' || value === 'rooms' ? value : null;
}
