import { HttpErrorResponse } from '@angular/common/http';
import { type Observable } from 'rxjs';
import { ConfirmDialogService } from './confirm-dialog.service';

/**
 * Le serveur refuse (409 LOCATION_REPLACE) de remplacer un texte de lieu existant différent sans
 * confirmation : on demande à la personne, puis on renvoie avec `confirmReplaceLocation`. Le texte libre
 * n'est donc jamais perdu en silence, et le lieu reste modifiable depuis cet écran.
 * `done` n'est appelé qu'en cas de succès (le formulaire ou la boîte restent ouverts sinon).
 */
export function withLocationConfirm<T>(
  confirmDialog: ConfirmDialogService,
  send: (confirm: boolean) => Observable<T>,
  done: (r: T) => void,
): void {
  send(false).subscribe({
    next: done,
    error: (error: HttpErrorResponse) => {
      const body = error?.error as { code?: string; from?: string; to?: string } | undefined;
      if (error?.status !== 409 || body?.code !== 'LOCATION_REPLACE') {
        throw error;
      }
      confirmDialog
        .ask({
          title: 'Remplacer le lieu ?',
          message: `Le texte actuel « ${body.from ?? ''} » sera remplacé par « ${body.to ?? ''} ».`,
          yes: 'Remplacer',
        })
        .subscribe((ok) => {
          if (ok) send(true).subscribe(done);
        });
    },
  });
}
