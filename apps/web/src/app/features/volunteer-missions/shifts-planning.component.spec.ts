import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import {
  VolunteerMission,
  VolunteerMissionStatus,
  VolunteerShift,
  VolunteerShiftStatus,
  VolunteerTeam,
} from '../../models/models';
import { ShiftsPlanningComponent } from './shifts-planning.component';

const team = (id: number, name: string, typeId: number | null = null, typeLabel: string | null = null): VolunteerTeam => ({
  id,
  name,
  code: name.toUpperCase(),
  description: null,
  typeId,
  type: typeId && typeLabel ? { id: typeId, code: typeLabel.toUpperCase(), label: typeLabel, description: null, sortOrder: 0, isActive: true } : null,
  isActive: true,
  createdAt: '2027-07-01T00:00:00.000Z',
  updatedAt: '2027-07-01T00:00:00.000Z',
});

const teams = [
  team(1, 'Accueil', 10, 'Accueil'),
  team(2, 'Bar', 20, 'Restauration'),
  team(3, 'Cuisine', 20, 'Restauration'),
];

const mkShift = (id: number, teamId: number | null, startAt: string, endAt: string): VolunteerShift => {
  const found = teams.find((item) => item.id === teamId) ?? null;
  const mission: VolunteerMission = {
    id: 100 + id,
    title: `Mission ${id}`,
    description: null,
    volunteerTeamId: teamId,
    volunteerTeam: found,
    location: null,
    responsibleVolunteerId: null,
    responsibleVolunteer: null,
    status: VolunteerMissionStatus.TODO,
    isOptional: false,
    createdAt: '2027-07-01T00:00:00.000Z',
    updatedAt: '2027-07-01T00:00:00.000Z',
  };
  return {
    id,
    missionId: mission.id,
    mission,
    startAt,
    endAt,
    location: null,
    capacity: 4,
    status: VolunteerShiftStatus.TODO,
    isOptional: false,
    notes: null,
    createdAt: '2027-07-01T00:00:00.000Z',
    updatedAt: '2027-07-01T00:00:00.000Z',
    assignments: [],
    activeAssignmentsCount: 0,
    confirmedAssignmentsCount: 0,
  };
};

const shifts = [
  mkShift(1, 1, '2027-10-31T06:30:00.000Z', '2027-10-31T09:30:00.000Z'),
  mkShift(2, 2, '2027-10-31T07:00:00.000Z', '2027-10-31T10:00:00.000Z'),
  mkShift(3, 3, '2027-11-01T07:00:00.000Z', '2027-11-01T10:00:00.000Z'),
  mkShift(4, null, '2027-10-31T08:00:00.000Z', '2027-10-31T09:00:00.000Z'),
];

// Fenêtre complète : 2 jours de prépa, rassemblement 31/10–03/11, 2 jours d'après.
const days = [
  '2027-10-29',
  '2027-10-30',
  '2027-10-31',
  '2027-11-01',
  '2027-11-02',
  '2027-11-03',
  '2027-11-04',
  '2027-11-05',
];

async function makeComponent(opts: {
  mode?: 'multi' | 'day';
  selectedTeamIds?: readonly number[] | null;
  shifts?: VolunteerShift[];
  day?: string;
}) {
  await TestBed.configureTestingModule({ imports: [ShiftsPlanningComponent] }).compileComponents();
  const fixture = TestBed.createComponent(ShiftsPlanningComponent);
  fixture.componentRef.setInput('shifts', opts.shifts ?? shifts);
  fixture.componentRef.setInput('teams', teams);
  fixture.componentRef.setInput('days', days);
  fixture.componentRef.setInput('mode', opts.mode ?? 'multi');
  fixture.componentRef.setInput('day', opts.day ?? '2027-10-31');
  fixture.componentRef.setInput('selectedTeamIds', opts.selectedTeamIds ?? null);
  fixture.detectChanges();
  return fixture;
}

describe('ShiftsPlanningComponent', () => {
  it('masque par défaut les équipes non sélectionnées, les estompe avec le commutateur', async () => {
    const fixture = await makeComponent({ selectedTeamIds: [1] });
    const component = fixture.componentInstance;
    // Le créneau transversal (4) reste visible : il concerne tout le monde.
    expect(component.shiftsForDay('2027-10-31').map((shift) => shift.id)).toEqual([1, 4]);
    component.showOthers.set(true);
    expect(component.shiftsForDay('2027-10-31').map((shift) => shift.id)).toEqual([1, 2, 4]);
    expect(component.isDimmed(shifts[1])).toBe(true);
    expect(component.isDimmed(shifts[0])).toBe(false);
    expect(component.isDimmed(shifts[3])).toBe(false);
  });

  it('phases : « Rassemblement » par défaut, prépa et après filtrés sur la fenêtre', async () => {
    const fixture = await makeComponent({});
    const component = fixture.componentInstance;
    expect(component.visibleDays()).toEqual(['2027-10-31', '2027-11-01', '2027-11-02', '2027-11-03']);
    component.setPhase('prepa');
    expect(component.visibleDays()).toEqual(['2027-10-29', '2027-10-30']);
    component.setPhase('apres');
    expect(component.visibleDays()).toEqual(['2027-11-04', '2027-11-05']);
  });

  it('jours choisis : la case à cocher restreint la grille, vide = tout', async () => {
    const fixture = await makeComponent({});
    const component = fixture.componentInstance;
    component.setPhase('custom');
    expect(component.visibleDays()).toEqual(days);
    component.toggleCustomDay('2027-11-01');
    component.toggleCustomDay('2027-11-02');
    expect(component.visibleDays()).toEqual(['2027-11-01', '2027-11-02']);
  });

  it('vue Jour : grille unique (une seule colonne), navigation et changement de phase', async () => {
    const fixture = await makeComponent({ mode: 'day' });
    const component = fixture.componentInstance;
    expect(component.gridDays()).toEqual(['2027-10-31']);
    const spy = vi.fn();
    component.dayChange.subscribe(spy);
    component.shiftDay(1);
    expect(spy).toHaveBeenCalledWith('2027-11-01');
    component.setPhase('apres');
    expect(spy).toHaveBeenLastCalledWith('2027-11-04');
  });

  it('vue multi : au-delà de 3 créneaux simultanés, pastille « +N autres » et pop-up unique', async () => {
    // 5 créneaux qui se chevauchent le même jour (8h-10h, heure de Paris).
    const dense = [1, 2, 3, 4, 5].map((n) =>
      mkShift(n, 1, `2027-10-31T0${5 + n}:30:00.000Z`, `2027-10-31T1${n}:00:00.000Z`),
    );
    dense[1] = mkShift(2, 1, '2027-10-31T06:00:00.000Z', '2027-10-31T12:00:00.000Z');
    dense[2] = mkShift(3, 1, '2027-10-31T06:15:00.000Z', '2027-10-31T12:00:00.000Z');
    dense[3] = mkShift(4, 1, '2027-10-31T06:30:00.000Z', '2027-10-31T12:00:00.000Z');
    dense[4] = mkShift(5, 1, '2027-10-31T06:45:00.000Z', '2027-10-31T12:00:00.000Z');
    const fixture = await makeComponent({ shifts: dense });
    const component = fixture.componentInstance;
    const layout = component.layoutFor('2027-10-31');
    expect(layout.cards.length).toBe(3); // seuil vue multi
    expect(layout.overflows.length).toBe(1);
    expect(layout.overflows[0].count).toBe(2);
    // Un seul pop-up à la fois.
    component.toggleOverflow('2027-10-31', 0);
    expect(component.overflowOpen()).toBe('2027-10-31:0');
    component.toggleOverflow('2027-10-31', 0);
    expect(component.overflowOpen()).toBeNull();
  });

  it('vue Jour : seuil de repli plus élevé (6)', async () => {
    const dense = [0, 1, 2, 3, 4, 5].map((n) =>
      mkShift(n + 1, 1, `2027-10-31T06:0${n}:00.000Z`, '2027-10-31T12:00:00.000Z'),
    );
    const fixture = await makeComponent({ mode: 'day', shifts: dense });
    const layout = fixture.componentInstance.layoutFor('2027-10-31');
    expect(layout.cards.length).toBe(6);
    expect(layout.overflows.length).toBe(0);
  });

  it('vue Jour : un créneau commencé la veille est borné au jour affiché', async () => {
    // 22:00 → 01:30 le lendemain (heure de Paris, UTC+2 fin octobre).
    const overnight = mkShift(9, 1, '2027-10-30T20:00:00.000Z', '2027-10-30T23:30:00.000Z');
    const fixture = await makeComponent({ mode: 'day', day: '2027-10-31', shifts: [overnight] });
    const layout = fixture.componentInstance.layoutFor('2027-10-31');
    expect(layout.cards.length).toBe(1);
    expect(layout.cards[0].startHour).toBe(0);
    expect(layout.cards[0].endHour).toBe(1.5);
    expect(fixture.componentInstance.bounds().start).toBe(0);
  });

  it('le pop-up « +N autres » émet le créneau choisi et se ferme', async () => {
    const dense = [0, 1, 2, 3].map((n) =>
      mkShift(n + 1, 1, `2027-10-31T06:0${n}:00.000Z`, '2027-10-31T12:00:00.000Z'),
    );
    const fixture = await makeComponent({ shifts: dense });
    const component = fixture.componentInstance;
    const hidden = component.layoutFor('2027-10-31').overflows[0].shifts[0];
    const spy = vi.fn();
    component.shiftSelected.subscribe(spy);
    component.toggleOverflow('2027-10-31', 0);
    component.pickOverflow(hidden);
    expect(spy).toHaveBeenCalledWith(hidden);
    expect(component.overflowOpen()).toBeNull();
  });

  it('émet le créneau choisi depuis une carte pour ouvrir sa fiche', async () => {
    const fixture = await makeComponent({});
    const spy = vi.fn();
    fixture.componentInstance.shiftSelected.subscribe(spy);
    const card = fixture.nativeElement.querySelector('.pl-card');
    card.click();
    expect(spy).toHaveBeenCalled();
  });

  it('recherche en direct : les créneaux non correspondants sont estompés, pas masqués', async () => {
    const fixture = await makeComponent({});
    const component = fixture.componentInstance;
    fixture.componentRef.setInput('search', 'bar');
    fixture.detectChanges();
    // Rien n'est masqué…
    expect(component.shiftsForDay('2027-10-31').map((shift) => shift.id)).toEqual([1, 2, 4]);
    // …mais seul le créneau de l'équipe Bar n'est pas estompé.
    expect(component.isSearchDimmed(shifts[0])).toBe(true); // Accueil
    expect(component.isSearchDimmed(shifts[1])).toBe(false); // Bar
    expect(component.isSearchDimmed(shifts[3])).toBe(true); // transversal
    fixture.componentRef.setInput('search', '');
    fixture.detectChanges();
    expect(component.isSearchDimmed(shifts[0])).toBe(false);
  });
});
