import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { TuiButton } from '@taiga-ui/core';
import { PageLayoutComponent } from '../../shared/ui-components';
import { PlaceSelectComponent, PlaceSelection } from '../../shared/place-select/place-select.component';
import { PlacesApiService } from './places.api';
import { UnlinkedText } from './places.models';

const SOURCE_LABELS: Record<string, string> = {
  program_sequences: 'Programme',
  volunteer_missions: 'Missions',
  volunteer_shifts: 'Créneaux de mission',
  gathering_groups: 'Groupes de rassemblement',
};

/** « À rattacher » : textes de lieu libres existants. Rien n'est rattaché automatiquement. */
@Component({
  selector: 'app-place-unlinked-page',
  standalone: true,
  imports: [PageLayoutComponent, PlaceSelectComponent, RouterLink, TuiButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<app-page-layout title="Lieux à rattacher" description="Textes de lieu saisis librement avant le référentiel. Choisissez le lieu (et la salle) de chacun : rien n'est rattaché sans votre action.">
    <a tuiButton appearance="outline" size="s" routerLink="/lieux">Retour aux lieux</a>
    @if (message()) { <p class="msg" role="status">{{ message() }}</p> }
    @if (!items().length) { <p class="muted">Aucun texte libre à rattacher.</p> }
    @for (it of items(); track key(it)) {
    <section class="row">
      <div class="what">
        <strong>{{ it.text }}</strong>
        <span class="muted">{{ label(it.source) }} · {{ it.count }} objet(s)</span>
      </div>
      <app-place-select [placeId]="sel(it).placeId" [roomId]="sel(it).roomId" (selectionChange)="choose(it, $event)" />
      <button tuiButton size="m" type="button" [disabled]="!sel(it).placeId || busy()" (click)="attach(it)">Rattacher</button>
    </section>
    }
  </app-page-layout>`,
  styles: `
    .row { display: grid; gap: 0.6rem; grid-template-columns: minmax(0, 1fr); padding: 0.8rem 0; border-bottom: 1px solid var(--tui-border-normal); }
    .what { display: grid; gap: 0.15rem; min-width: 0; overflow-wrap: anywhere; }
    .muted { color: var(--tui-text-secondary); }
    .msg { margin: 0.6rem 0; }
    @media (min-width: 900px) { .row { grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr) auto; align-items: start; } }
  `,
})
export class PlaceUnlinkedPageComponent implements OnInit {
  private readonly api = inject(PlacesApiService);
  protected readonly items = signal<UnlinkedText[]>([]);
  protected readonly choices = signal<Record<string, PlaceSelection>>({});
  protected readonly busy = signal(false);
  protected readonly message = signal('');

  ngOnInit() { this.load(); }
  private load() { this.api.unlinked().subscribe({ next: (r) => this.items.set(r), error: () => this.items.set([]) }); }
  protected key(it: UnlinkedText) { return `${it.source}|${it.text}`; }
  protected label(s: string) { return SOURCE_LABELS[s] ?? s; }
  protected sel(it: UnlinkedText): PlaceSelection { return this.choices()[this.key(it)] ?? { placeId: null, roomId: null }; }
  protected choose(it: UnlinkedText, s: PlaceSelection) { this.choices.update((c) => ({ ...c, [this.key(it)]: s })); }
  protected attach(it: UnlinkedText) {
    const s = this.sel(it);
    if (!s.placeId) return;
    this.busy.set(true);
    this.api.attach(s.placeId, { source: it.source, text: it.text, roomId: s.roomId }).subscribe({
      next: (r) => { this.busy.set(false); this.message.set(`${r.updated} objet(s) rattaché(s).`); this.load(); },
      error: (e: HttpErrorResponse) => { this.busy.set(false); this.message.set(e.error?.message ?? 'Rattachement impossible.'); },
    });
  }
}
