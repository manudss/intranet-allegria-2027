import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TuiButton, TuiInput } from '@taiga-ui/core';
import { TuiChip } from '@taiga-ui/kit';
import { FormsModule } from '@angular/forms';
import { PageLayoutComponent } from '../../shared/ui-components';
import { PlacesApiService } from './places.api';
import { PLACE_KINDS, PLACE_KIND_COLORS, PLACE_KIND_LABELS, PLACE_TRACK_LABELS, PLACE_TRACK_LOGOS, PlaceKind, PlaceListItem, PlaceTrack } from './places.models';
import { placeStats } from './places-stats';
import { PlacesMapComponent } from './places-map.component';

/** Lieux du rassemblement : cartes + plan de Saint-Étienne (maquette B), filtres par type. */
@Component({
  selector: 'app-places-page',
  standalone: true,
  imports: [RouterLink, PageLayoutComponent, PlacesMapComponent, TuiButton, TuiChip, FormsModule, ...TuiInput],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './places-page.html',
  styleUrls: ['./places-page.scss'],
})
export class PlacesPageComponent implements OnInit {
  private readonly api = inject(PlacesApiService);
  private readonly router = inject(Router);

  readonly kinds = PLACE_KINDS;
  readonly kindLabel = PLACE_KIND_LABELS;
  readonly kindColor = PLACE_KIND_COLORS;
  readonly trackLogos = PLACE_TRACK_LOGOS;
  readonly stats = placeStats;
  readonly trackLabel = PLACE_TRACK_LABELS;
  readonly loading = signal(true);
  readonly error = signal(false);
  readonly places = signal<PlaceListItem[]>([]);
  readonly kindFilter = signal<PlaceKind | null>(null);
  readonly trackFilter = signal<PlaceTrack | null>(null);
  readonly tracks = Object.keys(PLACE_TRACK_LABELS) as PlaceTrack[];
  readonly search = signal('');
  readonly selectedId = signal<number | null>(null);
  readonly mobileView = signal<'list' | 'map'>('list');

  readonly shown = computed(() => {
    const kind = this.kindFilter();
    const q = this.search().trim().toLowerCase();
    return this.places().filter(
      (p) =>
        (!kind || p.kind === kind) &&
        (!this.trackFilter() || p.track === this.trackFilter()) &&
        (!q || [p.name, p.address, p.city].some((v) => (v ?? '').toLowerCase().includes(q))),
    );
  });
  readonly selected = computed(() => this.places().find((p) => p.id === this.selectedId()) ?? null);
  readonly unlocated = computed(() => this.shown().filter((p) => p.latitude == null).length);

  ngOnInit(): void {
    this.api.list().subscribe({
      next: (rows) => {
        this.places.set(rows);
        this.loading.set(false);
      },
      error: () => {
        this.error.set(true);
        this.loading.set(false);
      },
    });
  }

  toggleKind(k: PlaceKind): void {
    this.kindFilter.set(this.kindFilter() === k ? null : k);
  }
  toggleTrack(t: PlaceTrack): void {
    this.trackFilter.set(this.trackFilter() === t ? null : t);
  }
  select(id: number): void {
    this.selectedId.set(id);
  }
  initials(name: string): string {
    return name
      .split(/\s+/)
      .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ''))
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join('');
  }
  /** Texte de repli quand la carte n'a aucune statistique visible. */
  fallback(p: PlaceListItem): string {
    return p.city ?? 'Aucun rattachement';
  }
  openId(id: number): void {
    void this.router.navigate(['/lieux', id]);
  }
  open(p: PlaceListItem): void {
    void this.router.navigate(['/lieux', p.id]);
  }
}
