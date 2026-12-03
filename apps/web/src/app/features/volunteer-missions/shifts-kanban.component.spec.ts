import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { VolunteerShift, VolunteerShiftStatus } from '../../models/models';
import {
  kanbanColumnOf,
  kanbanStatusFor,
  ShiftsKanbanComponent,
} from './shifts-kanban.component';

const mkShift = (
  id: number,
  status: VolunteerShiftStatus,
  active = 0,
  capacity = 4,
): VolunteerShift => ({
  id,
  missionId: 1,
  startAt: '2027-10-31T06:30:00.000Z',
  endAt: '2027-10-31T09:30:00.000Z',
  location: null,
  capacity,
  status,
  isOptional: false,
  notes: null,
  createdAt: '2027-07-01T00:00:00.000Z',
  updatedAt: '2027-07-01T00:00:00.000Z',
  assignments: [],
  activeAssignmentsCount: active,
  confirmedAssignmentsCount: 0,
});

describe('kanbanColumnOf', () => {
  it('répartit les statuts dans les 4 colonnes', () => {
    expect(kanbanColumnOf(mkShift(1, VolunteerShiftStatus.TODO, 1, 4))).toBe('apourvoir');
    expect(kanbanColumnOf(mkShift(2, VolunteerShiftStatus.TODO, 4, 4))).toBe('afaire');
    expect(kanbanColumnOf(mkShift(3, VolunteerShiftStatus.ASSIGNED))).toBe('afaire');
    expect(kanbanColumnOf(mkShift(4, VolunteerShiftStatus.IN_PROGRESS))).toBe('encours');
    expect(kanbanColumnOf(mkShift(5, VolunteerShiftStatus.DONE))).toBe('complet');
    expect(kanbanColumnOf(mkShift(6, VolunteerShiftStatus.NOT_DONE))).toBe('complet');
    expect(kanbanColumnOf(mkShift(7, VolunteerShiftStatus.CANCELLED))).toBeNull();
  });

  it('kanbanStatusFor est l\'inverse de kanbanColumnOf pour les colonnes cibles', () => {
    expect(kanbanStatusFor('apourvoir')).toBe(VolunteerShiftStatus.TODO);
    expect(kanbanStatusFor('afaire')).toBe(VolunteerShiftStatus.ASSIGNED);
    expect(kanbanStatusFor('encours')).toBe(VolunteerShiftStatus.IN_PROGRESS);
    expect(kanbanStatusFor('complet')).toBe(VolunteerShiftStatus.DONE);
  });
});

describe('ShiftsKanbanComponent', () => {
  it('groupe les créneaux par colonne et ignore les annulés', async () => {
    await TestBed.configureTestingModule({ imports: [ShiftsKanbanComponent] }).compileComponents();
    const fixture = TestBed.createComponent(ShiftsKanbanComponent);
    fixture.componentRef.setInput('shifts', [
      mkShift(1, VolunteerShiftStatus.TODO, 0, 4),
      mkShift(2, VolunteerShiftStatus.IN_PROGRESS),
      mkShift(3, VolunteerShiftStatus.CANCELLED),
    ]);
    fixture.detectChanges();
    const groups = fixture.componentInstance.byColumn();
    expect(groups['apourvoir'].map((shift) => shift.id)).toEqual([1]);
    expect(groups['encours'].map((shift) => shift.id)).toEqual([2]);
    expect(groups['complet']).toEqual([]);
    expect(groups['afaire']).toEqual([]);
  });
});

describe('ShiftsKanbanComponent (droits)', () => {
  it('sans droits d écriture, un dépôt ne change rien', async () => {
    await TestBed.configureTestingModule({ imports: [ShiftsKanbanComponent] }).compileComponents();
    const fixture = TestBed.createComponent(ShiftsKanbanComponent);
    fixture.componentRef.setInput('shifts', [mkShift(1, VolunteerShiftStatus.TODO, 0, 4)]);
    fixture.componentRef.setInput('canWrite', false);
    fixture.detectChanges();
    const spy = vi.fn();
    fixture.componentInstance.statusChange.subscribe(spy);
    fixture.componentInstance.drop({
      previousContainer: { data: 'apourvoir' },
      container: { data: 'encours' },
      item: { data: mkShift(1, VolunteerShiftStatus.TODO, 0, 4) },
    } as never);
    expect(spy).not.toHaveBeenCalled();
  });
});
