import { VolunteerShift } from '../../models/models';

export interface ShiftLane {
  shift: VolunteerShift;
  lane: number;
  lanes: number;
}

/**
 * Répartit les créneaux qui se chevauchent en colonnes côte à côte.
 * Les créneaux sont regroupés en grappes de chevauchement (transitives),
 * puis chaque grappe attribue la première colonne libre (glouton).
 */
export function clusterShiftLanes(shifts: readonly VolunteerShift[]): ShiftLane[][] {
  const flat = assignShiftLanes(shifts);
  const clusters: ShiftLane[][] = [];
  let current: ShiftLane[] = [];
  let currentEnd = -Infinity;
  for (const item of flat) {
    const start = new Date(item.shift.startAt).getTime();
    const end = new Date(item.shift.endAt).getTime();
    if (current.length && start >= currentEnd) {
      clusters.push(current);
      current = [];
      currentEnd = -Infinity;
    }
    current.push(item);
    currentEnd = Math.max(currentEnd, end);
  }
  if (current.length) clusters.push(current);
  return clusters;
}

export function assignShiftLanes(shifts: readonly VolunteerShift[]): ShiftLane[] {
  const sorted = [...shifts].sort(
    (a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime(),
  );

  const clusters: VolunteerShift[][] = [];
  let current: VolunteerShift[] = [];
  let currentEnd = -Infinity;

  for (const shift of sorted) {
    const start = new Date(shift.startAt).getTime();
    const end = new Date(shift.endAt).getTime();
    if (current.length && start >= currentEnd) {
      clusters.push(current);
      current = [];
      currentEnd = -Infinity;
    }
    current.push(shift);
    currentEnd = Math.max(currentEnd, end);
  }
  if (current.length) clusters.push(current);

  const result: ShiftLane[] = [];
  for (const cluster of clusters) {
    const laneEnds: number[] = [];
    const assigned: ShiftLane[] = cluster.map((shift) => {
      const start = new Date(shift.startAt).getTime();
      const end = new Date(shift.endAt).getTime();
      let lane = laneEnds.findIndex((laneEnd) => laneEnd <= start);
      if (lane === -1) {
        lane = laneEnds.length;
        laneEnds.push(end);
      } else {
        laneEnds[lane] = end;
      }
      return { shift, lane, lanes: 0 };
    });
    for (const item of assigned) item.lanes = laneEnds.length;
    result.push(...assigned);
  }
  return result;
}

/** Clé jour (YYYY-MM-DD) d'un instant ISO, en heure de Paris (fuseau du festival). */
export function dayKeyOf(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
}

/** Heure décimale (locale Paris) d'un instant ISO : positionnement vertical. */
export function decimalHourOf(iso: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Paris',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(iso));
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? 0);
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? 0);
  return hour + minute / 60;
}

/** Un créneau est visible dans une colonne jour s'il chevauche ce jour. */
export function shiftOverlapsDay(shift: VolunteerShift, day: string): boolean {
  return dayKeyOf(shift.startAt) <= day && dayKeyOf(shift.endAt) >= day;
}

/** Bornes horaires de la vue jour, marges d'une heure comprises, bornées à [0, 24]. */
export function dayHourBounds(shifts: readonly VolunteerShift[]): { start: number; end: number } {
  if (!shifts.length) return { start: 7, end: 20 };
  let min = 24;
  let max = 0;
  for (const shift of shifts) {
    min = Math.min(min, decimalHourOf(shift.startAt));
    max = Math.max(max, decimalHourOf(shift.endAt));
  }
  return {
    start: Math.max(0, Math.floor(min) - 1),
    end: Math.min(24, Math.ceil(max) + 1),
  };
}

/** Liste des jours YYYY-MM-DD entre deux bornes incluses (fuseau naïf, jours calendaires). */
export function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  const cursor = new Date(`${from}T12:00:00Z`);
  const last = new Date(`${to}T12:00:00Z`);
  while (cursor <= last) {
    days.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}
