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

const team = (id: number, name: string): VolunteerTeam => ({
  id,
  name,
  code: name.toUpperCase(),
  description: null,
  isActive: true,
  createdAt: '2027-07-01T00:00:00.000Z',
  updatedAt: '2027-07-01T00:00:00.000Z',
});

const teams = [team(1, 'Accueil'), team(2, 'Bar'), team(3, 'Cuisine')];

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

const days = ['2027-10-31', '2027-11-01'];

async function makeComponent(opts: {
  mode?: 'multi' | 'day';
  selectedTeamIds?: readonly number[] | null;
}) {
  await TestBed.configureTestingModule({ imports: [ShiftsPlanningComponent] }).compileComponents();
  const fixture = TestBed.createComponent(ShiftsPlanningComponent);
  fixture.componentRef.setInput('shifts', shifts);
  fixture.componentRef.setInput('teams', teams);
  fixture.componentRef.setInput('days', days);
  fixture.componentRef.setInput('mode', opts.mode ?? 'multi');
  fixture.componentRef.setInput('day', '2027-10-31');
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

  it('vue jour : une colonne par équipe sélectionnée ayant des créneaux ce jour, + transversales', async () => {
    const fixture = await makeComponent({ mode: 'day', selectedTeamIds: [1, 2, 3] });
    const columns = fixture.componentInstance.dayColumns();
    expect(columns.map((column) => column.teamId)).toEqual([1, 2, null]);
  });

  it('vue jour : la colonne transversale est toujours visible, les autres équipes suivent le commutateur', async () => {
    const fixture = await makeComponent({ mode: 'day', selectedTeamIds: [1] });
    expect(fixture.componentInstance.dayColumns().map((column) => column.key)).toEqual([
      't1',
      'transversal',
    ]);
    fixture.componentInstance.showOthers.set(true);
    fixture.detectChanges();
    // Les autres équipes apparaissent, estompées.
    expect(fixture.componentInstance.dayColumns().map((column) => column.key)).toEqual([
      't1',
      't2',
      'transversal',
    ]);
    expect(fixture.componentInstance.dayColumns()[1].dimmed).toBe(true);
    expect(fixture.componentInstance.dayColumns()[2].dimmed).toBe(false);
  });

  it('vue jour : un créneau commencé la veille est borné au jour affiché', async () => {
    await TestBed.resetTestingModule();
    await TestBed.configureTestingModule({ imports: [ShiftsPlanningComponent] }).compileComponents();
    const fixture = TestBed.createComponent(ShiftsPlanningComponent);
    // 22:00 → 01:30 le lendemain (heure de Paris, UTC+2 fin octobre).
    const overnight = mkShift(9, 1, '2027-10-30T20:00:00.000Z', '2027-10-30T23:30:00.000Z');
    fixture.componentRef.setInput('shifts', [overnight]);
    fixture.componentRef.setInput('teams', teams);
    fixture.componentRef.setInput('days', days);
    fixture.componentRef.setInput('mode', 'day');
    fixture.componentRef.setInput('day', '2027-10-31');
    fixture.componentRef.setInput('selectedTeamIds', null);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    expect(component.bounds().start).toBe(0);
    expect(component.cardTop(overnight)).toBe(0);
    // 1,5 h affichées (0h → 1h30), pas une carte négative ou écrasée.
    expect(component.cardHeight(overnight)).toBe(Math.max(28, 1.5 * 44 - 3));
  });

  it('navigation jour précédent / suivant', async () => {
    const fixture = await makeComponent({ mode: 'day' });
    const spy = vi.fn();
    fixture.componentInstance.dayChange.subscribe(spy);
    fixture.componentInstance.shiftDay(1);
    expect(spy).toHaveBeenCalledWith('2027-11-01');
    fixture.componentInstance.shiftDay(-1);
    expect(spy).toHaveBeenLastCalledWith('2027-10-30');
  });

  it('émet le créneau choisi pour ouvrir sa fiche', async () => {
    const fixture = await makeComponent({});
    const spy = vi.fn();
    fixture.componentInstance.shiftSelected.subscribe(spy);
    const card = fixture.nativeElement.querySelector('.pl-card');
    card.click();
    expect(spy).toHaveBeenCalled();
  });
});
