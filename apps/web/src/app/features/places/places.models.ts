export type PlaceKind = 'GATHERING' | 'SCHOOL' | 'RESTAURATION' | 'PARK' | 'MUSEUM' | 'PARISH' | 'LODGING' | 'OTHER';
export type PlaceTrack = 'TA' | 'ES' | 'COMMON';

export const PLACE_KIND_LABELS: Record<PlaceKind, string> = {
  GATHERING: 'Lieu du rassemblement',
  SCHOOL: 'Lycée / école',
  RESTAURATION: 'Restauration',
  PARK: 'Parc',
  MUSEUM: 'Musée',
  PARISH: 'Paroisse',
  LODGING: 'Hébergement',
  OTHER: 'Autre',
};
export const PLACE_KINDS = Object.keys(PLACE_KIND_LABELS) as PlaceKind[];
/** Une couleur par type de lieu (avatar, badge, repère de carte). Texte blanc lisible sur chacune. */
export const PLACE_KIND_COLORS: Record<PlaceKind, string> = {
  GATHERING: '#c2185b',
  SCHOOL: '#1565c0',
  RESTAURATION: '#bf5b00',
  PARK: '#2e7d32',
  MUSEUM: '#7b1fa2',
  PARISH: '#6d4c41',
  LODGING: '#00838f',
  OTHER: '#546e7a',
};
/** Logos de branche (assets de l'impression des badges, déjà utilisés par l'agenda) ; Commun porte les deux. */
export const PLACE_TRACK_LOGOS: Record<PlaceTrack, string[]> = {
  TA: ['/assets/branches/ta.jpg'],
  ES: ['/assets/branches/es.jpg'],
  COMMON: ['/assets/branches/ta.jpg', '/assets/branches/es.jpg'],
};
export const PLACE_TRACK_LABELS: Record<PlaceTrack, string> = { TA: 'TA', ES: 'ES', COMMON: 'Commun' };

export interface PlaceRoom {
  id: number;
  name: string;
  /** « Lieu · Salle » */
  displayName: string;
}

export interface PlaceListItem {
  id: number;
  name: string;
  kind: PlaceKind;
  track: PlaceTrack;
  address: string | null;
  postalCode: string | null;
  city: string | null;
  latitude: number | null;
  longitude: number | null;
  isActive: boolean;
  rooms: PlaceRoom[];
  /** Présents seulement pour les modules que la personne a le droit de voir. */
  counts?: { events?: number; shifts?: number; groups?: number };
}

export interface PlacePayload {
  name: string;
  kind?: PlaceKind;
  track?: PlaceTrack;
  address?: string | null;
  postalCode?: string | null;
  city?: string | null;
  country?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  description?: string | null;
  practicalInfo?: string | null;
  responsibleVolunteerId?: number | null;
  isActive?: boolean;
}

export { OSM_ATTRIBUTION, OSM_TILE_URL, SAINT_ETIENNE } from '../../shared/map-position/map-config';

export interface Relation<T> {
  visible: boolean;
  count?: number;
  items?: T[];
}
export interface PlaceFiche extends PlaceListItem {
  country: string | null;
  description: string | null;
  practicalInfo: string | null;
  /** Absent si la personne n'a pas le droit sur l'annuaire des bénévoles. */
  responsible?: { id: number; name: string } | null;
  relations: {
    events: Relation<{ id: number; title: string; eventDate: string; startTime: string; endTime: string; track: 'TA' | 'ES' | 'COMMON'; status: string; room: string | null }>;
    missions: Relation<{ id: number; title: string; room: string | null }>;
    shifts: Relation<{ id: number; missionId: number; missionTitle: string; startAt: string; endAt: string; status: string; capacity: number | null; isOptional: boolean; room: string | null }>;
    groups: Relation<{ id: number; name: string; category: 'TA' | 'ES' | 'MIXTE'; capacityPersons: number | null; repartitionName: string | null; room: string | null }>;
    teams: Relation<{ id: number; name: string; code: string }>;
  };
}

export interface PlaceOption {
  id: number;
  name: string;
  kind: PlaceKind;
  track?: PlaceTrack;
  rooms: PlaceRoom[];
}

export interface UnlinkedText {
  source: string;
  text: string;
  count: number;
}
