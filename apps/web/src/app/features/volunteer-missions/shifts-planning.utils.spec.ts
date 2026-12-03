import { describe, expect, it } from 'vitest';
import { VolunteerShift, VolunteerShiftStatus } from '../../models/models';
import {
  assignShiftLanes,
  clampedDayHours,
  dayHourBounds,
  daysBetween,
  dayKeyOf,
  layoutDayGrid,
  shiftOverlapsDay,
  textMatchesSearch,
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

describe('clampedDayHours', () => {
  it('borne au jour affiché un créneau commencé la veille ou fini le lendemain', () => {
    // 22:00 → 01:30 le lendemain, heure de Paris (UTC+2 fin octobre).
    const overnight = mkShift(1, '2027-10-30T20:00:00.000Z', '2027-10-30T23:30:00.000Z');
    expect(clampedDayHours(overnight, '2027-10-31')).toEqual({ start: 0, end: 1.5 });
    expect(clampedDayHours(overnight, '2027-10-30')).toEqual({ start: 22, end: 24 });
  });

  it('garde les heures réelles pour un créneau dans le jour', () => {
    // Le 31/10/2027 à 6:30 UTC, Paris est déjà passé à l'heure d'hiver (UTC+1) : 7:30.
    const shift = mkShift(1, '2027-10-31T06:30:00.000Z', '2027-10-31T09:30:00.000Z');
    expect(clampedDayHours(shift, '2027-10-31')).toEqual({ start: 7.5, end: 10.5 });
  });
});

describe('layoutDayGrid', () => {
  it('place côte à côte les créneaux qui se chevauchent, sous le seuil', () => {
    const layout = layoutDayGrid(
      [
        mkShift(1, '2027-10-31T06:30:00.000Z', '2027-10-31T09:30:00.000Z'),
        mkShift(2, '2027-10-31T07:00:00.000Z', '2027-10-31T10:00:00.000Z'),
        mkShift(3, '2027-10-31T11:00:00.000Z', '2027-10-31T12:00:00.000Z'),
      ],
      '2027-10-31',
      3,
    );
    expect(layout.cards).toHaveLength(3);
    expect(layout.overflows).toHaveLength(0);
    const first = layout.cards.filter((card) => card.lanes === 2);
    expect(first).toHaveLength(2);
    expect(first[0].lane).not.toBe(first[1].lane);
  });

  it('au-delà du seuil, regroupe les créneaux cachés dans un débordement « +N autres »', () => {
    const dense = [0, 1, 2, 3, 4].map((n) =>
      mkShift(n + 1, `2027-10-31T06:0${n}:00.000Z`, '2027-10-31T12:00:00.000Z'),
    );
    const layout = layoutDayGrid(dense, '2027-10-31', 3);
    expect(layout.cards).toHaveLength(3);
    expect(layout.overflows).toHaveLength(1);
    expect(layout.overflows[0].count).toBe(2);
    expect(layout.overflows[0].shifts.map((shift) => shift.id)).toEqual([4, 5]);
    expect(layout.overflows[0].fromHour).toBeCloseTo(7.05, 1);
  });

  it('deux grappes indépendantes ont chacune leur débordement', () => {
    const morning = [0, 1, 2, 3].map((n) =>
      mkShift(n + 1, `2027-10-31T06:0${n}:00.000Z`, '2027-10-31T10:00:00.000Z'),
    );
    const evening = [4, 5, 6, 7].map((n) =>
      mkShift(n + 1, `2027-10-31T16:0${n - 4}:00.000Z`, '2027-10-31T20:00:00.000Z'),
    );
    const layout = layoutDayGrid([...morning, ...evening], '2027-10-31', 2);
    expect(layout.cards).toHaveLength(4);
    expect(layout.overflows).toHaveLength(2);
    expect(layout.overflows[0].fromHour).toBeLessThan(12);
    expect(layout.overflows[1].fromHour).toBeGreaterThan(12);
  });

  it('ignore les créneaux hors du jour affiché', () => {
    const layout = layoutDayGrid(
      [mkShift(1, '2027-10-30T06:00:00.000Z', '2027-10-30T10:00:00.000Z')],
      '2027-10-31',
      3,
    );
    expect(layout.cards).toHaveLength(0);
    expect(layout.overflows).toHaveLength(0);
  });
});

describe('textMatchesSearch', () => {
  it('ignore casse et accents ; requête vide = tout correspond', () => {
    expect(textMatchesSearch('', 'n importe quoi')).toBe(true);
    expect(textMatchesSearch('   ', null, undefined)).toBe(true);
    expect(textMatchesSearch('bâr', 'Bar du village')).toBe(true);
    expect(textMatchesSearch('CHAPELLE', 'Sonorisation', null, 'chapelle nord')).toBe(true);
    expect(textMatchesSearch('cuisine', 'Accueil bus', 'Accueil')).toBe(false);
  });
});
