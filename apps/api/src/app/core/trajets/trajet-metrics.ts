import type { TrajetGeometry } from '../entities';

const EARTH_RADIUS_M = 6371000;

function rad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/** Distance à vol d'oiseau entre deux points (haversine), en mètres. */
export function haversineM(a: [number, number], b: [number, number]): number {
  const [lon1, lat1] = a;
  const [lon2, lat2] = b;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Longueur d'un tracé, en mètres entiers. */
export function lengthM(geometry: TrajetGeometry | null): number {
  const c = geometry?.coordinates ?? [];
  let total = 0;
  for (let i = 1; i < c.length; i++) total += haversineM(c[i - 1], c[i]);
  return Math.round(total);
}

export interface TrajetMetrics {
  distanceM: number | null;
  walkMinutes: number | null;
  durationMinutes: number | null;
}

/** Durée = marche (longueur / allure, arrondie au-dessus) + marge. Sans tracé : rien n'est calculé. */
export function computeMetrics(geometry: TrajetGeometry | null, speedKmh: number, marginMinutes: number): TrajetMetrics {
  if (!geometry || geometry.coordinates.length < 2) return { distanceM: null, walkMinutes: null, durationMinutes: null };
  const distanceM = lengthM(geometry);
  const walkMinutes = Math.ceil(distanceM / ((speedKmh * 1000) / 60));
  return { distanceM, walkMinutes, durationMinutes: walkMinutes + marginMinutes };
}
