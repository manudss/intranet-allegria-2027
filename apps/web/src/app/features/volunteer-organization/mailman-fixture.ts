import { HttpClient } from '@angular/common/http';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EMPTY, catchError, exhaustMap, tap, timer } from 'rxjs';

const url = '/api/mailman-recette';
type State = 'ready' | 'running' | 'passed' | 'failed';

@Component({
  selector: 'app-mailman-fixture',
  template: `
    <h1>Recette fictive des listes bénévoles</h1>
    <p>Aucun courriel externe. Le scénario utilise une liste et des adresses fictives.</p>
    @if (state() === 'ready') {
      <button type="button" (click)="run()" [disabled]="sending()">Tester l’ajout et le retrait</button>
    }
    <div role="status">
      @switch (state()) {
        @case ('running') { <p>Vérifications en cours…</p> }
        @case ('passed') {
          <ul>
            <li>Le témoin de livraison a été capturé localement après l’ajout du destinataire fictif.</li>
            <li>Le destinataire retiré ne figure plus dans la liste ni dans la deuxième capture.</li>
            <li>La liste a été reconstruite à partir des données fictives après remplacement de Mailman.</li>
          </ul>
        }
        @case ('failed') { <p>Le scénario a échoué. Aucun résultat n’est validé.</p> }
        @case ('unavailable') { <p>La recette n’est pas disponible pour cette session.</p> }
      }
    </div>
  `,
})
export class MailmanFixture {
  private readonly http = inject(HttpClient);
  private readonly destroy = inject(DestroyRef);
  protected readonly state = signal<State | 'loading' | 'unavailable'>('loading');
  protected readonly sending = signal(false);

  constructor() {
    timer(0, 3000).pipe(
      exhaustMap(() => {
        if (this.state() !== 'loading' && this.state() !== 'running') return EMPTY;
        return this.http.get<{ state: State }>(url).pipe(
          tap(({ state }) => this.state.set(state)),
          catchError(() => { this.state.set('unavailable'); return EMPTY; }),
        );
      }),
      takeUntilDestroyed(this.destroy),
    ).subscribe();
  }

  protected run() {
    if (this.state() !== 'ready' || this.sending()) return;
    this.sending.set(true);
    this.http.post<{ state: State }>(url, null).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: ({ state }) => { this.state.set(state); this.sending.set(false); },
      error: () => { this.state.set('unavailable'); this.sending.set(false); },
    });
  }
}
