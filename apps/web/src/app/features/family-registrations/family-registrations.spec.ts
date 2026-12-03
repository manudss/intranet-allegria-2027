import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { NEVER, of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../core/auth.service';
import { FamilyRegistrationsApiService } from '../../services/api.services';
import type { RegistrationStaffPage, RegistrationStaffRow } from '../../models/models';
import { SAVED_KEY, VIEW_KEY } from './registrations-logic';
import { FamilyRegistrationsPage } from './family-registrations';

const row = (n: string, state = 'SUBMITTED', over: Partial<RegistrationStaffRow> = {}): RegistrationStaffRow => ({
  familyId: 'f' + n, youthId: 'y' + n, revision: 1, firstName: n, lastName: 'FICTIF', email: n + '@example.test', contactName: 'Parent', state,
  dioceseId: 'x', dioceseLabel: 'Lyon', mejAgeGroup: 'TA', city: '', submittedAt: null, updatedAt: '', signed: 3, required: 3, simulation: 'NOT_TESTED',
  correction: '', participantId: null, assignee: null, openedBy: null, ...over,
});
const pageOf = (rows: RegistrationStaffRow[]): RegistrationStaffPage => ({ rows, total: rows.length, page: 1, pageSize: 25, pages: 1, counts: {}, mine: 0, unassigned: rows.length });

async function setup(rows = [row('A'), row('B'), row('C')]) {
  const api = {
    page: vi.fn(() => of(pageOf(rows))),
    staffMembers: vi.fn(() => of(['a@example.test'])),
    review: vi.fn(() => of({})),
    assignMany: vi.fn(() => of({ done: 1, failed: [] })),
    detail: vi.fn(() => throwError(() => new Error('x'))),
    history: vi.fn(() => throwError(() => new Error('x'))),
  };
  TestBed.configureTestingModule({
    imports: [FamilyRegistrationsPage],
    providers: [
      provideRouter([]),
      { provide: FamilyRegistrationsApiService, useValue: new Proxy(api, { get: (t, k) => (t as never)[k] ?? vi.fn(() => NEVER) }) },
      { provide: AuthService, useValue: { currentUser: () => ({ email: 'a@example.test', role: 'ADMIN' }), isAdmin: () => true, hasRole: () => true } },
    ],
  });
  const fixture = TestBed.createComponent(FamilyRegistrationsPage);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  return { fixture, api, cmp: fixture.componentInstance as unknown as Record<string, any> };
}

describe('page Inscriptions des familles', () => {
  beforeEach(() => localStorage.clear());

  it('affiche la liste par défaut', async () => {
    const { fixture, cmp } = await setup();
    expect(cmp['view']()).toBe('list');
    expect(fixture.nativeElement.querySelector('table')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.board')).toBeNull();
  });

  it('retient la vue choisie et garde les filtres en changeant de vue', async () => {
    const { cmp } = await setup();
    cmp['setFilter']({ diocese: 'x' });
    cmp['setView']('kanban');
    expect(localStorage.getItem(VIEW_KEY)).toBe('kanban');
    expect(cmp['filters']().diocese).toBe('x');
    cmp['setView']('list');
    expect(cmp['filters']().diocese).toBe('x');
  });

  it('la file de traitement ouvre le premier dossier à traiter', async () => {
    const { cmp } = await setup();
    cmp['setView']('queue');
    await new Promise((r) => setTimeout(r, 0));
    expect(cmp['filters']().state).toBeTruthy();
    expect(cmp['selectedRow']()?.familyId).toBe('fA');
  });

  it('demande confirmation avant toute décision', async () => {
    const { api, cmp } = await setup();
    cmp['askOne'](row('A'), 'VALIDATED');
    expect(cmp['pending']()).toBeTruthy();
    expect(api.review).not.toHaveBeenCalled();
    cmp['cancelPending']();
    expect(cmp['pending']()).toBeNull();
    expect(api.review).not.toHaveBeenCalled();
    cmp['askOne'](row('A'), 'VALIDATED');
    await cmp['confirm']();
    expect(api.review).toHaveBeenCalledTimes(1);
  });

  it('enregistre une vue, la réapplique et Échap ferme la confirmation', async () => {
    const { cmp } = await setup();
    cmp['setFilter']({ diocese: 'x' });
    cmp['saveView']('Lyon');
    expect(JSON.parse(localStorage.getItem(SAVED_KEY) ?? '[]')[0].name).toBe('Lyon');
    cmp['resetFilters']();
    expect(cmp['filters']().diocese).toBe('');
    cmp['applySaved']('Lyon');
    expect(cmp['filters']().diocese).toBe('x');
    cmp['askOne'](row('A'), 'VALIDATED');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(cmp['pending']()).toBeNull();
  });

  it('la fiche se ferme avec la croix et au clic en dehors', async () => {
    const { fixture, cmp } = await setup();
    const q = (id: string) => fixture.nativeElement.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
    expect(cmp['selectedRow']()).toBeTruthy();
    q('drawer-close')?.click();
    fixture.detectChanges();
    expect(cmp['selectedRow']()).toBeNull();
    expect(q('drawer-backdrop')).toBeNull();
    cmp['open'](row('B'));
    fixture.detectChanges();
    q('drawer-backdrop')?.click();
    fixture.detectChanges();
    expect(cmp['selectedRow']()).toBeNull();
  });

  it('un brouillon ne peut pas être déplacé dans le kanban', async () => {
    const { api, cmp } = await setup([row('D', 'DRAFT')]);
    cmp['dragging'].set(row('D', 'DRAFT'));
    cmp['dropOn']('VALIDATED');
    expect(cmp['pending']()).toBeNull();
    expect(api.review).not.toHaveBeenCalled();
  });
});
