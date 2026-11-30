import { ChangeDetectionStrategy, Component, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TuiIcon } from '@taiga-ui/core';
import { PlacesApiService } from '../../features/places/places.api';
import { PLACE_KIND_LABELS, PlaceListItem } from '../../features/places/places.models';
import { PlacesMapComponent } from '../../features/places/places-map.component';

/**
 * Petite carte d'un lieu (nom, type, adresse, mini-carte) avec accès à sa fiche, à afficher partout
 * où un objet est rattaché à un lieu. Les détails (adresse, GPS) exigent le droit « Lieux » : sans lui
 * (réponse refusée), seul le nom reçu de l'écran appelant est montré, sans lien (échec fermé).
 */
@Component({
  selector: 'app-place-card',
  imports: [RouterLink, TuiIcon, PlacesMapComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@if (placeId()) {
    <div class="pc">
      <div class="pc-head">
        <tui-icon icon="@tui.map-pin" />
        <strong>{{ place()?.name ?? fallbackName() }}</strong>
        @if (place(); as p) { <span class="muted">{{ kind(p) }}</span> }
      </div>
      @if (place(); as p) {
        @if (address(p)) { <span class="muted">{{ address(p) }}</span> }
        @if (p.latitude !== null && p.longitude !== null) {
          <div class="pc-map"><app-places-map [places]="[p]" /></div>
        }
        <a [routerLink]="['/lieux', p.id]">Ouvrir la fiche du lieu</a>
      }
    </div>
  }`,
  styles: `
    :host { display: block; min-width: 0; }
    .pc { display: grid; gap: 0.35rem; padding: 0.7rem 0.8rem; border: 1px solid var(--tui-border-normal); border-radius: 0.8rem; min-width: 0; overflow-wrap: anywhere; }
    .pc-head { display: flex; gap: 0.4rem; align-items: center; flex-wrap: wrap; }
    .muted { color: var(--tui-text-secondary); font-size: 0.85rem; }
    .pc-map { height: 9rem; border-radius: 0.6rem; overflow: hidden; }
  `,
})
export class PlaceCardComponent {
  private readonly api = inject(PlacesApiService);
  readonly placeId = input<number | null>(null);
  readonly fallbackName = input('');
  protected readonly place = signal<PlaceListItem | null>(null);

  constructor() {
    effect(() => {
      const id = this.placeId();
      this.place.set(null);
      if (id) this.api.fiche(id).subscribe({ next: (f) => this.place.set(f), error: () => this.place.set(null) });
    });
  }
  protected kind(p: PlaceListItem) { return PLACE_KIND_LABELS[p.kind]; }
  protected address(p: PlaceListItem) { return [p.address, [p.postalCode, p.city].filter(Boolean).join(' ')].filter(Boolean).join(', '); }
}
