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
    expect(component.shiftsForDay('2027-10-31').map((shift) => shift.id)).toEqual([1]);
    component.showOthers.set(true);
    expect(component.shiftsForDay('2027-10-31').map((shift) => shift.id)).toEqual([1, 2, 4]);
    expect(component.isDimmed(shifts[1])).toBe(true);
    expect(component.isDimmed(shifts[0])).toBe(false);
  });

  it('vue jour : une colonne par équipe sélectionnée ayant des créneaux ce jour', async () => {
    const fixture = await makeComponent({ mode: 'day', selectedTeamIds: [1, 2, 3] });
    const columns = fixture.componentInstance.dayColumns();
    expect(columns.map((column) => column.teamId)).toEqual([1, 2]);
  });

  it('vue jour : la colonne transversale suit le commutateur « autres équipes »', async () => {
    const fixture = await makeComponent({ mode: 'day', selectedTeamIds: [1] });
    expect(fixture.componentInstance.dayColumns().map((column) => column.key)).toEqual(['t1']);
    fixture.componentInstance.showOthers.set(true);
    fixture.detectChanges();
    // Les autres équipes et les transversales apparaissent, estompées.
    expect(fixture.componentInstance.dayColumns().map((column) => column.key)).toEqual([
      't1',
      't2',
      'transversal',
    ]);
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
