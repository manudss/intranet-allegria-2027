import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { TuiButton } from '@taiga-ui/core';
import { PageLayoutComponent } from '../../shared/ui-components';
import { PlaceSelectComponent, PlaceSelection } from '../../shared/place-select/place-select.component';
import { PlacesApiService } from './places.api';
import { UnlinkedText } from './places.models';

/** [singulier, pluriel] du type concerné, pour dire clairement ce qui sera rattaché. */
const SOURCE_LABELS: Record<string, [string, string]> = {
  program_sequences: ['séquence du programme', 'séquences du programme'],
  volunteer_missions: ['mission', 'missions'],
  volunteer_shifts: ['créneau de mission', 'créneaux de mission'],
  gathering_groups: ['groupe de rassemblement', 'groupes de rassemblement'],
};

/** « À rattacher » : textes de lieu libres existants. Rien n'est rattaché automatiquement. */
@Component({
  selector: 'app-place-unlinked-page',
  standalone: true,
  imports: [PageLayoutComponent, PlaceSelectComponent, RouterLink, TuiButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<app-page-layout title="Lieux à rattacher" description="Textes de lieu saisis librement avant le référentiel. Choisissez le lieu (et la salle facultative) de chacun, puis confirmez : toutes les entrées portant exactement ce texte seront rattachées ensemble. Rien n'est rattaché sans votre action.">
    <a tuiButton appearance="outline" size="s" routerLink="/lieux">Retour aux lieux</a>
    @if (message()) { <p class="msg" role="status">{{ message() }}</p> }
    @if (!items().length) { <p class="muted">Aucun texte libre à rattacher.</p> }
    @for (it of items(); track key(it)) {
    <section class="row">
      <div class="what">
        <strong>{{ it.text }}</strong>
        <span class="muted">{{ count(it) }}</span>
      </div>
      <app-place-select [placeId]="sel(it).placeId" [roomId]="sel(it).roomId" (selectionChange)="choose(it, $event)" />
      @if (confirming() === key(it)) {
        <div class="confirm" role="alert">
          <p>Rattacher <strong>{{ count(it) }}</strong> dont le lieu est « {{ it.text }} » ? Les autres textes de lieu ne changent pas.</p>
          <div class="actions">
            <button tuiButton size="m" type="button" [disabled]="busy()" (click)="attach(it)">Confirmer</button>
            <button tuiButton size="m" appearance="outline" type="button" (click)="confirming.set(null)">Annuler</button>
          </div>
        </div>
      } @else {
        <button tuiButton size="m" type="button" [disabled]="!sel(it).placeId || busy()" (click)="confirming.set(key(it))">Rattacher les {{ it.count }}</button>
      }
    </section>
    }
  </app-page-layout>`,
  styles: `
    .row { display: grid; gap: 0.6rem; grid-template-columns: minmax(0, 1fr); padding: 0.8rem 0; border-bottom: 1px solid var(--tui-border-normal); }
    .what { display: grid; gap: 0.15rem; min-width: 0; overflow-wrap: anywhere; }
    .muted { color: var(--tui-text-secondary); }
    .msg { margin: 0.6rem 0; padding: 0.6rem 0.8rem; border-radius: 0.6rem; background: var(--tui-status-positive-pale, #e6f6ea); }
    .confirm p { margin: 0 0 0.5rem; }
    .actions { display: flex; gap: 0.6rem; flex-wrap: wrap; }
    @media (min-width: 900px) { .row { grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr) auto; align-items: start; } }
  `,
})
export class PlaceUnlinkedPageComponent implements OnInit {
  private readonly api = inject(PlacesApiService);
  protected readonly items = signal<UnlinkedText[]>([]);
  protected readonly choices = signal<Record<string, PlaceSelection>>({});
  protected readonly busy = signal(false);
  protected readonly confirming = signal<string | null>(null);
  protected readonly message = signal('');

  ngOnInit() { this.load(); }
  private load() { this.api.unlinked().subscribe({ next: (r) => this.items.set(r), error: () => this.items.set([]) }); }
  protected key(it: UnlinkedText) { return `${it.source}|${it.text}`; }
  protected count(it: UnlinkedText) {
    const l = SOURCE_LABELS[it.source] ?? [it.source, it.source];
    return `${it.count} ${it.count > 1 ? l[1] : l[0]}`;
  }
  protected sel(it: UnlinkedText): PlaceSelection { return this.choices()[this.key(it)] ?? { placeId: null, roomId: null }; }
  protected choose(it: UnlinkedText, s: PlaceSelection) { this.choices.update((c) => ({ ...c, [this.key(it)]: s })); }
  protected attach(it: UnlinkedText) {
    const s = this.sel(it);
    if (!s.placeId) return;
    this.busy.set(true);
    this.api.attach(s.placeId, { source: it.source, text: it.text, roomId: s.roomId }).subscribe({
      next: (r) => { this.busy.set(false); this.confirming.set(null); this.message.set(`Fait : ${r.updated} élément(s) rattaché(s) à ce lieu. La liste est à jour.`); this.load(); },
      error: (e: HttpErrorResponse) => { this.busy.set(false); this.confirming.set(null); this.message.set(`Rien n'a été modifié. ${e.error?.message ?? 'Rattachement impossible.'}`); },
    });
  }
}
