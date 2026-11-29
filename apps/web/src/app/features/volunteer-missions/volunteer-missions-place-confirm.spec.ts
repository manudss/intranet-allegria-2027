import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../core/auth.service';
import { ConfirmDialogService } from '../../shared/confirm-dialog.service';
import {
  VolunteerMissionsApiService,
  VolunteerShiftAssignmentsApiService,
  VolunteerTeamsApiService,
} from '../../services/api.services';
import { VolunteerMissionsPage } from './volunteer-missions';

const conflict = () =>
  new HttpErrorResponse({ status: 409, error: { code: 'LOCATION_REPLACE', from: 'Porte Ouest', to: 'Gymnase' } });

async function page(ask: (o: any) => unknown) {
  await TestBed.configureTestingModule({
    imports: [VolunteerMissionsPage],
    providers: [
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) } } },
      { provide: VolunteerMissionsApiService, useValue: { listFiltered: () => of([]), listShifts: () => of([]) } },
      { provide: VolunteerShiftAssignmentsApiService, useValue: {} },
      { provide: VolunteerTeamsApiService, useValue: { list: () => of([]) } },
      { provide: AuthService, useValue: { hasAnyRole: () => true } },
      { provide: ConfirmDialogService, useValue: { ask } },
    ],
  }).compileComponents();
  return TestBed.createComponent(VolunteerMissionsPage).componentInstance as unknown as {
    withLocationConfirm: (send: (c: boolean) => unknown, done: (r: unknown) => void) => void;
  };
}

describe('changement de lieu depuis l\'écran propriétaire (mission / créneau)', () => {
  it('409 LOCATION_REPLACE : demande confirmation nommant l\'ancien texte, puis renvoie avec confirmReplaceLocation', async () => {
    const ask = vi.fn((_o: { message: string }) => of(true));
    const p = await page(ask);
    const send = vi.fn((c: boolean) => (c ? of('ok') : throwError(() => conflict())));
    const done = vi.fn();
    p.withLocationConfirm(send, done);
    expect(ask.mock.calls[0]?.[0].message).toContain('Porte Ouest');
    expect(send.mock.calls.map((c) => c[0])).toEqual([false, true]);
    expect(done).toHaveBeenCalledWith('ok');
  });
  it('refus de la confirmation : rien n\'est renvoyé, le texte libre reste', async () => {
    const p = await page(vi.fn((_o: unknown) => of(false)));
    const send = vi.fn((c: boolean) => (c ? of('ok') : throwError(() => conflict())));
    const done = vi.fn();
    p.withLocationConfirm(send, done);
    expect(send).toHaveBeenCalledTimes(1);
    expect(done).not.toHaveBeenCalled();
  });
  it('sans conflit : un seul envoi, sans confirmation', async () => {
    const ask = vi.fn();
    const p = await page(ask);
    const send = vi.fn(() => of('ok'));
    p.withLocationConfirm(send, vi.fn());
    expect(send).toHaveBeenCalledTimes(1);
    expect(ask).not.toHaveBeenCalled();
  });
});
