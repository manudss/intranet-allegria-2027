import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { PlacesApiService } from '../../features/places/places.api';
import { PlaceOption } from '../../features/places/places.models';
import { PlaceCardComponent } from './place-card.component';
import { PLACE_KIND_LABELS, PLACE_TRACK_LABELS, PlaceKind, PlaceTrack } from '../../features/places/places.models';
import { SelectFieldComponent, SelectOption } from '../select-field.component';

export interface PlaceSelection {
  placeId: number | null;
  roomId: number | null;
}

/**
 * Sélecteur générique Lieu + Salle (facultative), réutilisable par tout écran qui rattache un objet
 * à un lieu du référentiel. Une salle n'est proposée qu'une fois un lieu choisi, et seulement
 * parmi les salles de ce lieu. Le lieu seul est valide.
 */
@Component({
  selector: 'app-place-select',
  imports: [SelectFieldComponent, PlaceCardComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<div class="ps">
    <div class="ps-filters">
      <app-select-field
        label="Type de lieu (filtre)"
        icon="@tui.filter"
        [options]="kindOptions"
        [value]="kind()"
        testId="place-select-kind"
        (valueChange)="kind.set($event)"
      />
      <app-select-field
        label="Branche (filtre)"
        icon="@tui.filter"
        [options]="trackOptions"
        [value]="track()"
        testId="place-select-track"
        (valueChange)="track.set($event)"
      />
    </div>
    <app-select-field
      [label]="label()"
      icon="@tui.map-pin"
      [searchable]="true"
      [options]="placeOptions()"
      [value]="placeId()"
      [disabled]="disabled()"
      testId="place-select-place"
      (valueChange)="pickPlace($event)"
    />
    @if (compactCard()) {
      @if (placeId()) {
        <details class="ps-card">
          <summary>Voir le lieu sur la carte</summary>
          <app-place-card [placeId]="placeId()" />
        </details>
      }
    } @else {
      <app-place-card [placeId]="placeId()" />
    }
    @if (showRoom() && rooms().length) {
    <app-select-field
      label="Salle (facultatif)"
      icon="@tui.door-open"
      [options]="roomOptions()"
      [value]="roomId() ?? 0"
      [disabled]="disabled()"
      testId="place-select-room"
      (valueChange)="pickRoom($event)"
    />
    }
  </div>`,
  styles: `
    :host { display: block; min-width: 0; }
    .ps { display: grid; gap: 0.6rem; grid-template-columns: minmax(0, 1fr); }
    .ps-filters { display: grid; gap: 0.6rem; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; }
    @media (max-width: 640px) { .ps-filters { grid-template-columns: minmax(0, 1fr); } }
    .ps-card summary {
      cursor: pointer;
      font-size: 0.85rem;
      font-weight: 600;
      color: var(--tui-text-action, #b3264b);
    }
    .ps-card[open] summary { margin-bottom: 0.5rem; }
  `,
})
export class PlaceSelectComponent {
  private readonly api = inject(PlacesApiService);
  readonly label = input('Lieu');
  readonly placeId = input<number | null>(null);
  readonly roomId = input<number | null>(null);
  readonly disabled = input(false);
  /** true : la carte du lieu est repliée (formulaires compacts). */
  readonly compactCard = input(false);
  /** false : pas de sélection de salle (écrans qui ne rattachent qu'un lieu, ex. trajets). */
  readonly showRoom = input(true);
  readonly selectionChange = output<PlaceSelection>();

  private readonly all = signal<PlaceOption[]>([]);
  protected readonly kind = signal<PlaceKind | null>(null);
  protected readonly track = signal<PlaceTrack | null>(null);
  protected readonly trackOptions: SelectOption<PlaceTrack | null>[] = [
    { value: null, label: 'Toutes les branches' },
    ...(Object.keys(PLACE_TRACK_LABELS) as PlaceTrack[]).map((t) => ({ value: t as PlaceTrack | null, label: PLACE_TRACK_LABELS[t] })),
  ];
  protected readonly kindOptions: SelectOption<PlaceKind | null>[] = [
    { value: null, label: 'Tous les types' },
    ...(Object.keys(PLACE_KIND_LABELS) as PlaceKind[]).map((k) => ({ value: k as PlaceKind | null, label: PLACE_KIND_LABELS[k] })),
  ];
  protected readonly placeOptions = computed<SelectOption<number | null>[]>(() => [
    { value: null, label: 'Aucun lieu du référentiel' },
    ...this.all().filter((p) => p.id === this.placeId() || ((!this.kind() || p.kind === this.kind()) && (!this.track() || p.track === this.track()))).map((p) => ({ value: p.id as number | null, label: `${p.name} · ${PLACE_KIND_LABELS[p.kind]}` })),
  ]);
  protected readonly rooms = computed(() => this.all().find((p) => p.id === this.placeId())?.rooms ?? []);
  protected readonly roomOptions = computed<SelectOption<number>[]>(() => [
    { value: 0, label: 'Sans salle' },
    ...this.rooms().map((r) => ({ value: r.id, label: r.name })),
  ]);

  constructor() {
    effect(() => {
      this.api.options().subscribe({ next: (o) => this.all.set(o), error: () => this.all.set([]) });
    });
  }

  protected pickPlace(id: number | null) {
    this.selectionChange.emit({ placeId: id, roomId: null });
  }
  protected pickRoom(id: number | null) {
    this.selectionChange.emit({ placeId: this.placeId(), roomId: id ? id : null });
  }
}
