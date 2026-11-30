import { HttpErrorResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ConfirmDialogService } from '../../shared/confirm-dialog.service';
import { withLocationConfirm } from '../../shared/location-confirm';

const conflict = () =>
  new HttpErrorResponse({ status: 409, error: { code: 'LOCATION_REPLACE', from: 'Porte Ouest', to: 'Gymnase' } });

const confirmDialog = (ask: (o: unknown) => unknown) =>
  ({ ask }) as unknown as ConfirmDialogService;

describe('changement de lieu avec confirmation 409 (mission / créneau)', () => {
  it('409 LOCATION_REPLACE : demande confirmation nommant l\'ancien texte, puis renvoie avec confirmReplaceLocation', () => {
    const ask = vi.fn((_o: unknown) => of(true));
    const send = vi.fn((c: boolean) => (c ? of('ok') : throwError(() => conflict())));
    const done = vi.fn();
    withLocationConfirm(confirmDialog(ask), send, done);
    expect((ask.mock.calls[0]?.[0] as { message: string }).message).toContain('Porte Ouest');
    expect(send.mock.calls.map((c) => c[0])).toEqual([false, true]);
    expect(done).toHaveBeenCalledWith('ok');
  });
  it('refus de la confirmation : rien n\'est renvoyé, le texte libre reste', () => {
    const send = vi.fn((c: boolean) => (c ? of('ok') : throwError(() => conflict())));
    const done = vi.fn();
    withLocationConfirm(confirmDialog(vi.fn(() => of(false))), send, done);
    expect(send).toHaveBeenCalledTimes(1);
    expect(done).not.toHaveBeenCalled();
  });
  it('sans conflit : un seul envoi, sans confirmation', () => {
    const ask = vi.fn();
    const send = vi.fn(() => of('ok'));
    withLocationConfirm(confirmDialog(ask), send, vi.fn());
    expect(send).toHaveBeenCalledTimes(1);
    expect(ask).not.toHaveBeenCalled();
  });
});
