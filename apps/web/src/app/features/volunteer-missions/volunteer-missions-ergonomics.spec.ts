import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { POLYMORPHEUS_CONTEXT } from '@taiga-ui/polymorpheus';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../core/auth.service';
import { ConfirmDialogService } from '../../shared/confirm-dialog.service';
import {
  VolunteerMission,
  VolunteerMissionStatus,
  VolunteerShift,
  VolunteerShiftAssignment,
  VolunteerShiftAssignmentStatus,
  VolunteerShiftStatus,
  VolunteerTeam,
} from '../../models/models';
import {
  MySpaceApiService,
  VolunteerMissionsApiService,
  VolunteerShiftAssignmentsApiService,
  VolunteerTeamsApiService,
} from '../../services/api.services';
import { AssignVolunteersDialogComponent } from './assign-volunteers-dialog.component';
import { ShiftFormDialogComponent } from './shift-form-dialog.component';
import { VolunteerMissionsPage } from './volunteer-missions';

const team: VolunteerTeam = {
  id: 1,
  name: 'Accueil',
  code: 'ACCUEIL',
  description: null,
  isActive: true,
  createdAt: '2027-07-01T00:00:00.000Z',
  updatedAt: '2027-07-01T00:00:00.000Z',
};

const mission: VolunteerMission = {
  id: 1,
  title: 'Accueil bus',
  description: null,
  volunteerTeamId: team.id,
  volunteerTeam: team,
  location: 'Porte Ouest',
  responsibleVolunteerId: null,
  responsibleVolunteer: null,
  status: VolunteerMissionStatus.TODO,
  isOptional: false,
  createdAt: '2027-07-01T00:00:00.000Z',
  updatedAt: '2027-07-01T00:00:00.000Z',
  shifts: [],
};

const volunteer = (id: number) => ({
  id,
  user: null,
  firstName: `Prénom${id}`,
  lastName: `Nom${id}`,
  phone: null,
  email: null,
  team: null,
  isGroupLeader: false,
  notes: null,
});

const assignment = (
  id: number,
  status: VolunteerShiftAssignmentStatus,
): VolunteerShiftAssignment => ({
  id,
  volunteerId: id,
  volunteer: volunteer(id),
  shiftId: 10,
  status,
  assignedByUserId: 1,
  assignedByUser: { id: 1, email: 'coord@example.org' } as never,
  notes: null,
  createdAt: '2027-07-01T00:00:00.000Z',
  updatedAt: '2027-07-01T00:00:00.000Z',
});

const shiftOn = (
  id: number,
  startAt: string,
  overrides: Partial<VolunteerShift> = {},
): VolunteerShift => ({
  id,
  missionId: 1,
  startAt,
  endAt: '2027-07-24T12:00:00.000Z',
  location: 'Porte Ouest',
  capacity: 4,
  status: VolunteerShiftStatus.TODO,
  isOptional: false,
  notes: null,
  createdAt: '2027-07-01T00:00:00.000Z',
  updatedAt: '2027-07-01T00:00:00.000Z',
  assignments: [],
  activeAssignmentsCount: 0,
  confirmedAssignmentsCount: 0,
  ...overrides,
});

async function makePage() {
  await TestBed.configureTestingModule({
    imports: [VolunteerMissionsPage],
    providers: [
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) } } },
      {
        provide: VolunteerMissionsApiService,
        useValue: { listFiltered: () => of([mission]), listShifts: () => of([]), listAllShifts: () => of([]) },
      },
      { provide: MySpaceApiService, useValue: { listMyTeamMemberships: () => of([]) } },
      { provide: VolunteerShiftAssignmentsApiService, useValue: {} },
      { provide: VolunteerTeamsApiService, useValue: { list: () => of([team]) } },
      { provide: AuthService, useValue: { hasAnyRole: () => true } },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(VolunteerMissionsPage);
  fixture.componentInstance.ngOnInit();
  await fixture.whenStable();
  return fixture.componentInstance;
}

describe('VolunteerMissionsPage (ergonomie)', () => {
  it('regroupe les créneaux par jour, triés chronologiquement', async () => {
    const page = await makePage();
    page.shifts.set([
      shiftOn(2, '2027-07-25T08:00:00.000Z'),
      shiftOn(1, '2027-07-24T08:00:00.000Z'),
      shiftOn(3, '2027-07-24T18:00:00.000Z'),
    ]);
    const days = page.shiftDays();
    expect(days.map((d) => d.key)).toEqual(['2027-07-24', '2027-07-25']);
    expect(days[0].shifts.map((s) => s.id)).toEqual([1, 3]);
  });

  it('résumé : cumul des places pourvues et confirmées sur les créneaux (annulées déjà exclues côté compteurs)', async () => {
    const page = await makePage();
    page.shifts.set([
      shiftOn(1, '2027-07-24T08:00:00.000Z', {
        capacity: 10,
        activeAssignmentsCount: 2,
        confirmedAssignmentsCount: 1,
      }),
      shiftOn(2, '2027-07-24T14:00:00.000Z', {
        capacity: 8,
        activeAssignmentsCount: 8,
        confirmedAssignmentsCount: 5,
      }),
      shiftOn(3, '2027-07-25T08:00:00.000Z', {
        capacity: 6,
        activeAssignmentsCount: 0,
        confirmedAssignmentsCount: 0,
      }),
    ]);
    expect(page.summary()).toEqual({ active: 10, confirmed: 6, capacity: 24 });
  });

  it('affectations annulées masquées par défaut, visibles après bascule', async () => {
    const page = await makePage();
    const shift = shiftOn(10, '2027-07-24T08:00:00.000Z', {
      assignments: [
        assignment(1, VolunteerShiftAssignmentStatus.CONFIRMED),
        assignment(2, VolunteerShiftAssignmentStatus.CANCELLED),
      ],
    });
    expect(page.visibleAssignmentsForShift(shift).map((a) => a.id)).toEqual([1]);
    expect(page.activeAssignmentsForShift(shift).map((a) => a.id)).toEqual([1]);
    expect(page.cancelledAssignmentsCount(shift)).toBe(1);
    page.toggleCancelledAssignments(shift.id);
    expect(page.visibleAssignmentsForShift(shift).map((a) => a.id)).toEqual([1, 2]);
    page.toggleCancelledAssignments(shift.id);
    expect(page.visibleAssignmentsForShift(shift).map((a) => a.id)).toEqual([1]);
  });

  it('initials des personnes à partir du nom et du prénom', async () => {
    const page = await makePage();
    expect(page.volunteerInitials(volunteer(5))).toBe('NP');
  });

  it('annulation de la mission : confirmation exigée avant le PATCH (statut terminal)', async () => {
    const changeStatus = vi.fn(() => of({ ...mission, status: VolunteerMissionStatus.CANCELLED }));
    const ask = vi.fn(() => of(false));
    await TestBed.configureTestingModule({
      imports: [VolunteerMissionsPage],
      providers: [
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) } } },
        {
          provide: VolunteerMissionsApiService,
          useValue: { listFiltered: () => of([mission]), listShifts: () => of([]), listAllShifts: () => of([]), changeStatus },
        },
        { provide: MySpaceApiService, useValue: { listMyTeamMemberships: () => of([]) } },
        { provide: VolunteerShiftAssignmentsApiService, useValue: {} },
        { provide: VolunteerTeamsApiService, useValue: { list: () => of([team]) } },
        { provide: AuthService, useValue: { hasAnyRole: () => true } },
        { provide: ConfirmDialogService, useValue: { ask } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(VolunteerMissionsPage);
    const page = fixture.componentInstance;
    page.ngOnInit();
    await fixture.whenStable();
    page.selectedMission.set(mission);
    // refus : aucun PATCH
    page.changeMissionStatus(VolunteerMissionStatus.CANCELLED);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(changeStatus).not.toHaveBeenCalled();
    // acceptation : un seul PATCH
    ask.mockReturnValue(of(true));
    page.changeMissionStatus(VolunteerMissionStatus.CANCELLED);
    expect(changeStatus).toHaveBeenCalledTimes(1);
    expect(changeStatus).toHaveBeenCalledWith(mission.id, { status: VolunteerMissionStatus.CANCELLED });
    // autre statut : pas de confirmation
    ask.mockClear();
    page.changeMissionStatus(VolunteerMissionStatus.IN_PROGRESS);
    expect(ask).not.toHaveBeenCalled();
    expect(changeStatus).toHaveBeenCalledTimes(2);
  });
});

const dialogContext = <T>(data: T) => ({
  data,
  completeWith: vi.fn(),
  $implicit: { next: vi.fn(), error: vi.fn(), complete: vi.fn() },
});

describe('ShiftFormDialogComponent', () => {
  it('enregistre un nouveau créneau puis ferme la boîte (succès)', async () => {
    const createShift = vi.fn((_missionId: number, _body: unknown) => of({}));
    const context = dialogContext({ mission, shift: null });
    await TestBed.configureTestingModule({
      imports: [ShiftFormDialogComponent],
      providers: [
        { provide: POLYMORPHEUS_CONTEXT, useValue: context },
        { provide: VolunteerMissionsApiService, useValue: { createShift, updateShift: vi.fn() } },
        { provide: ConfirmDialogService, useValue: { ask: vi.fn() } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(ShiftFormDialogComponent);
    const c = fixture.componentInstance as unknown as {
      model: { set: (v: unknown) => void };
      save: () => Promise<void>;
    };
    c.model.set({
      startAt: '2027-07-24T08:00',
      endAt: '2027-07-24T12:00',
      location: 'Gymnase',
      capacity: 6,
      status: VolunteerShiftStatus.TODO,
      isOptional: false,
      notes: '',
    });
    await c.save();
    expect(createShift).toHaveBeenCalledTimes(1);
    expect(createShift.mock.calls[0]?.[0]).toBe(mission.id);
    expect(context.completeWith).toHaveBeenCalledWith(true);
  });

  it('409 LOCATION_REPLACE : redemande confirmation puis renvoie avant de fermer', async () => {
    const createShift = vi
      .fn((_missionId: number, _body: unknown) => of({}))
      .mockReturnValueOnce(
        throwError(
          () =>
            new HttpErrorResponse({
              status: 409,
              error: { code: 'LOCATION_REPLACE', from: 'A', to: 'B' },
            }),
        ),
      )
      .mockReturnValueOnce(of({}));
    const ask = vi.fn(() => of(true));
    const context = dialogContext({ mission, shift: null });
    await TestBed.configureTestingModule({
      imports: [ShiftFormDialogComponent],
      providers: [
        { provide: POLYMORPHEUS_CONTEXT, useValue: context },
        { provide: VolunteerMissionsApiService, useValue: { createShift, updateShift: vi.fn() } },
        { provide: ConfirmDialogService, useValue: { ask } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(ShiftFormDialogComponent);
    const c = fixture.componentInstance as unknown as {
      model: { set: (v: unknown) => void };
      save: () => Promise<void>;
    };
    c.model.set({
      startAt: '2027-07-24T08:00',
      endAt: '2027-07-24T12:00',
      location: 'B',
      capacity: null,
      status: VolunteerShiftStatus.TODO,
      isOptional: false,
      notes: '',
    });
    await c.save();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(createShift).toHaveBeenCalledTimes(2);
    expect(createShift.mock.calls[1]?.[1]).toMatchObject({ confirmReplaceLocation: true });
    // La boîte ne se ferme qu'après le succès confirmé.
    expect(context.completeWith).toHaveBeenCalledWith(true);
  });
});

describe('AssignVolunteersDialogComponent', () => {
  it('409 chevauchement : propose de forcer, puis renvoie avec force', () => {
    const create = vi
      .fn((_missionId: number, _shiftId: number, _body: unknown) => of({}))
      .mockReturnValueOnce(
        throwError(() => new HttpErrorResponse({ status: 409, error: { canForce: true } })),
      )
      .mockReturnValueOnce(of({}));
    const ask = vi.fn(() => of(true));
    const onChange = vi.fn();
    const shift = shiftOn(10, '2027-07-24T08:00:00.000Z');
    const context = dialogContext({ mission, shift, onChange });
    TestBed.configureTestingModule({
      imports: [AssignVolunteersDialogComponent],
      providers: [
        { provide: POLYMORPHEUS_CONTEXT, useValue: context },
        { provide: VolunteerShiftAssignmentsApiService, useValue: { create } },
        { provide: ConfirmDialogService, useValue: { ask } },
      ],
    });
    const c = TestBed.createComponent(AssignVolunteersDialogComponent).componentInstance;
    c.assign(42, VolunteerShiftAssignmentStatus.PROVISIONAL);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[0]?.[2]).toMatchObject({ volunteerId: 42, force: false });
    expect(create.mock.calls[1]?.[2]).toMatchObject({ volunteerId: 42, force: true });
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
