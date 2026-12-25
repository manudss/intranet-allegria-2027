import { HttpClient } from '@angular/common/http';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TuiButton, TuiNotification } from '@taiga-ui/core';
import { PageLayoutComponent } from '../../shared/ui-components';
import { EMPTY, catchError, exhaustMap, tap, timer } from 'rxjs';

const url = '/api/mailman-recette';
type State = 'ready' | 'running' | 'passed' | 'failed';

@Component({
  selector: 'app-mailman-fixture',
  imports: [PageLayoutComponent, TuiButton, TuiNotification],
  template: `
    <app-page-layout
      title="Recette fictive des listes bénévoles"
      description="Vérifier l’ajout et le retrait d’un membre fictif. Aucun courriel externe n’est envoyé."
    >
      @if (state() === 'ready') {
        <button actions tuiButton type="button" (click)="run()" [disabled]="sending()">
          Tester l’ajout et le retrait
        </button>
      }
      <div role="status" aria-live="polite">
        @switch (state()) {
          @case ('loading') { <p>Chargement de la recette…</p> }
          @case ('running') { <div tuiNotification>Vérifications en cours…</div> }
          @case ('passed') {
            <div tuiNotification appearance="positive" class="result">
              <h2>Recette réussie</h2>
              <ul>
                <li>Le témoin de livraison a été capturé localement après l’ajout du destinataire fictif.</li>
                <li>Le destinataire retiré ne figure plus dans la liste ni dans la deuxième capture.</li>
                <li>La liste a été reconstruite à partir des données fictives après remplacement de Mailman.</li>
              </ul>
            </div>
          }
          @case ('failed') {
            <div tuiNotification appearance="negative">Le scénario a échoué. Aucun résultat n’est validé.</div>
          }
          @case ('unavailable') {
            <div tuiNotification>La recette n’est pas disponible pour cette session.</div>
          }
        }
      </div>
    </app-page-layout>
  `,
  styles: [`
    .result { display: block; }
    .result h2 { font: var(--tui-font-heading-6); margin: 0 0 0.5rem; }
    .result ul { margin-block: 0; padding-inline-start: 1.25rem; }
    .result li + li { margin-block-start: 0.3rem; }
  `],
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
