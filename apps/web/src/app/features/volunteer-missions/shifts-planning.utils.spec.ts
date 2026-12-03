import { describe, expect, it } from 'vitest';
import { VolunteerShift, VolunteerShiftStatus } from '../../models/models';
import {
  assignShiftLanes,
  dayHourBounds,
  daysBetween,
  dayKeyOf,
  shiftOverlapsDay,
} from './shifts-planning.utils';

const mkShift = (id: number, startAt: string, endAt: string): VolunteerShift => ({
  id,
  missionId: 1,
  startAt,
  endAt,
  location: null,
  capacity: 2,
  status: VolunteerShiftStatus.TODO,
  isOptional: false,
  notes: null,
  createdAt: '2027-07-01T00:00:00.000Z',
  updatedAt: '2027-07-01T00:00:00.000Z',
  assignments: [],
  activeAssignmentsCount: 0,
  confirmedAssignmentsCount: 0,
});

describe('assignShiftLanes', () => {
  it('place côte à côte les créneaux qui se chevauchent', () => {
    const lanes = assignShiftLanes([
      mkShift(1, '2027-10-31T06:30:00.000Z', '2027-10-31T09:30:00.000Z'),
      mkShift(2, '2027-10-31T07:00:00.000Z', '2027-10-31T10:00:00.000Z'),
      mkShift(3, '2027-10-31T11:00:00.000Z', '2027-10-31T12:00:00.000Z'),
    ]);
    const byId = new Map(lanes.map((lane) => [lane.shift.id, lane]));
    expect(byId.get(1)?.lanes).toBe(2);
    expect(byId.get(2)?.lanes).toBe(2);
    expect(byId.get(1)?.lane).not.toBe(byId.get(2)?.lane);
    expect(byId.get(3)?.lanes).toBe(1);
    expect(byId.get(3)?.lane).toBe(0);
  });

  it('gère les grappes transitives (A∩B, B∩C ⇒ 3 colonnes si A∩C)', () => {
    const lanes = assignShiftLanes([
      mkShift(1, '2027-10-31T06:00:00.000Z', '2027-10-31T08:00:00.000Z'),
      mkShift(2, '2027-10-31T07:00:00.000Z', '2027-10-31T09:00:00.000Z'),
      mkShift(3, '2027-10-31T08:30:00.000Z', '2027-10-31T10:00:00.000Z'),
    ]);
    expect(lanes.find((lane) => lane.shift.id === 3)?.lanes).toBe(2);
  });
});

describe('helpers jour', () => {
  it('dayKeyOf utilise le fuseau de Paris (UTC+2 fin octobre)', () => {
    // 21:30 UTC = 23:30 à Paris (heure d'été) : encore le 30.
    expect(dayKeyOf('2027-10-30T21:30:00.000Z')).toBe('2027-10-30');
    // 22:30 UTC = 00:30 à Paris : déjà le 31.
    expect(dayKeyOf('2027-10-30T22:30:00.000Z')).toBe('2027-10-31');
  });

  it('shiftOverlapsDay inclut les créneaux à cheval sur deux jours', () => {
    // 20:00 UTC = 22:00 à Paris ; 23:30 UTC = 01:30 à Paris le lendemain.
    const shift = mkShift(1, '2027-10-30T20:00:00.000Z', '2027-10-30T23:30:00.000Z');
    expect(shiftOverlapsDay(shift, '2027-10-30')).toBe(true);
    expect(shiftOverlapsDay(shift, '2027-10-31')).toBe(true);
    expect(shiftOverlapsDay(shift, '2027-11-01')).toBe(false);
  });

  it('dayHourBounds ajoute une marge d\'une heure, bornée à [0, 24]', () => {
    // En novembre, Paris est à UTC+1 : 06:30 UTC = 07:30 local, 09:30 UTC = 10:30 local.
    const bounds = dayHourBounds([
      mkShift(1, '2027-11-02T06:30:00.000Z', '2027-11-02T09:30:00.000Z'),
    ]);
    expect(bounds.start).toBe(6);
    expect(bounds.end).toBe(12);
    expect(dayHourBounds([])).toEqual({ start: 7, end: 20 });
  });

  it('daysBetween liste les jours inclusifs', () => {
    expect(daysBetween('2027-10-30', '2027-11-02')).toEqual([
      '2027-10-30',
      '2027-10-31',
      '2027-11-01',
      '2027-11-02',
    ]);
  });
});
