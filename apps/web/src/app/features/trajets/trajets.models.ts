export type TrajetStatus = 'DRAFT' | 'TO_SCOUT' | 'VALIDATED';

export const TRAJET_STATUS_LABELS: Record<TrajetStatus, string> = {
  DRAFT: 'Brouillon',
  TO_SCOUT: 'À reconnaître',
  VALIDATED: 'Validé',
};

export const TRAJET_STATUSES: TrajetStatus[] = ['DRAFT', 'TO_SCOUT', 'VALIDATED'];

/** Point du tracé : [longitude, latitude] (GeoJSON). */
export type LonLat = [number, number];

export interface TrajetVigilance {
  latitude: number;
  longitude: number;
  label: string;
  note: string | null;
}

export interface TrajetPost {
  latitude: number;
  longitude: number;
  label: string;
  volunteersNeeded: number;
  instruction: string | null;
}

export interface SnappedLeg {
  /** Nom de rue principal du tronçon (étape OSRM la plus longue nommée), sinon « Chemin sans nom ». */
  name: string;
  coordinates: LonLat[];
}

export interface SnappedRoute {
  coordinates: LonLat[];
  distanceM: number;
  /** Un tronçon par couple de points de passage, avec son nom de rue : sert aux étapes automatiques. */
  legs: SnappedLeg[];
}

export interface TrajetLinkedSequence {
  id: number;
  title: string;
  eventDate: string;
  startTime: string;
  durationMinutes: number;
}

export interface TrajetItem {
  id: number;
  name: string;
  status: TrajetStatus;
  fromPlaceId: number;
  fromPlaceName: string | null;
  toPlaceId: number;
  toPlaceName: string | null;
  geometry: { type: 'LineString'; coordinates: LonLat[] } | null;
  /** Points de passage éditables quand le tracé est calé sur les rues ; null = tracé à la main. */
  waypoints: LonLat[] | null;
  steps: string[];
  vigilances: TrajetVigilance[];
  posts: TrajetPost[];
  walkSpeedKmh: number;
  marginMinutes: number;
  distanceM: number | null;
  walkMinutes: number | null;
  durationMinutes: number | null;
  notes: string | null;
  sequenceCount?: number;
  sequences?: TrajetLinkedSequence[];
}

export interface TrajetPlaceChoice {
  id: number;
  name: string;
  latitude: number | null;
  longitude: number | null;
}

export interface TrajetPayload {
  name: string;
  fromPlaceId: number;
  toPlaceId: number;
  status: TrajetStatus;
  coordinates: LonLat[] | null;
  waypoints: LonLat[] | null;
  steps: string[];
  vigilances: TrajetVigilance[];
  posts: TrajetPost[];
  walkSpeedKmh: number;
  marginMinutes: number;
  notes: string | null;
}
