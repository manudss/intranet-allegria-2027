import { LonLat } from './trajets.models';

const R = 6371000;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversineM(a: LonLat, b: LonLat): number {
  const dLat = rad(b[1] - a[1]);
  const dLon = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function lengthM(points: LonLat[]): number {
  let t = 0;
  for (let i = 1; i < points.length; i++) t += haversineM(points[i - 1], points[i]);
  return Math.round(t);
}

/** Même calcul que le serveur (aperçu seulement : le serveur recalcule à l'enregistrement). */
export function estimate(points: LonLat[], speedKmh: number, marginMinutes: number) {
  if (points.length < 2 || !(speedKmh > 0)) return { distanceM: null, walkMinutes: null, durationMinutes: null };
  const distanceM = lengthM(points);
  const walkMinutes = Math.ceil(distanceM / ((speedKmh * 1000) / 60));
  return { distanceM, walkMinutes, durationMinutes: walkMinutes + marginMinutes };
}

export function formatDistance(m: number | null): string {
  if (m == null) return 'pas de tracé';
  return m >= 1000 ? `${(m / 1000).toFixed(2).replace('.', ',')} km` : `${m} m`;
}
