import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, OnInit, computed, inject, signal, viewChild, afterNextRender } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import * as L from 'leaflet';
import { TuiButton, TuiInput } from '@taiga-ui/core';
import { PageLayoutComponent } from '../../shared/ui-components';
import { OSM_ATTRIBUTION, OSM_TILE_URL, PIN_ICON, SAINT_ETIENNE } from '../../shared/map-position/map-config';
import { TrajetsApiService } from './trajets.api';
import { LonLat, TRAJET_STATUSES, TRAJET_STATUS_LABELS, TrajetItem, TrajetPlaceChoice, TrajetStatus, TrajetVigilance } from './trajets.models';
import { estimate, formatDistance } from './trajet-math';

const POINT_ICON = L.divIcon({
  className: '',
  html: '<span style="display:block;width:14px;height:14px;border-radius:50%;background:#1c6ed9;border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.5)"></span>',
  iconSize: [14, 14],
  iconAnchor: [7, 7],
});
const VIGILANCE_ICON = L.divIcon({
  className: '',
  html: '<span style="display:grid;place-items:center;width:20px;height:20px;border-radius:4px;background:#f0a020;color:#000;font-weight:700;border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.5)">!</span>',
  iconSize: [20, 20],
  iconAnchor: [10, 10],
});

const r6 = (n: number) => Math.round(n * 1e6) / 1e6;

/**
 * Fiche trajet : tracé à la main sur la carte (clic = ajouter un point, glisser = déplacer),
 * durée calculée de la longueur, de l'allure et de la marge, étapes écrites, points de vigilance.
 * Le tracé n'est jamais recalculé tout seul. Le serveur recalcule la durée à l'enregistrement.
 */
@Component({
  selector: 'app-trajet-editor-page',
  standalone: true,
  imports: [FormsModule, RouterLink, PageLayoutComponent, TuiButton, ...TuiInput],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './trajet-editor-page.html',
  styleUrls: ['./trajet-editor-page.scss'],
})
export class TrajetEditorPageComponent implements OnInit, OnDestroy {
  private readonly api = inject(TrajetsApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly statuses = TRAJET_STATUSES;
  readonly statusLabel = TRAJET_STATUS_LABELS;

  readonly id = signal<number | null>(null);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly message = signal<string | null>(null);
  readonly failed = signal(false);

  readonly places = signal<TrajetPlaceChoice[]>([]);
  readonly name = signal('');
  readonly fromPlaceId = signal<number | null>(null);
  readonly toPlaceId = signal<number | null>(null);
  readonly status = signal<TrajetStatus>('DRAFT');
  readonly points = signal<LonLat[]>([]);
  readonly steps = signal<string[]>([]);
  readonly vigilances = signal<TrajetVigilance[]>([]);
  readonly speed = signal(3);
  readonly margin = signal(10);
  readonly notes = signal('');
  readonly sequences = signal<TrajetItem['sequences']>([]);
  /** Prochain clic sur la carte : 'trace' ajoute un point, 'vigilance' pose un point de vigilance. */
  readonly mode = signal<'trace' | 'vigilance'>('trace');

  readonly metrics = computed(() => estimate(this.points(), this.speed(), this.margin()));
  readonly distanceText = computed(() => formatDistance(this.metrics().distanceM));
  readonly canSave = computed(
    () => this.name().trim().length >= 2 && this.fromPlaceId() != null && this.toPlaceId() != null && this.fromPlaceId() !== this.toPlaceId() && !this.saving(),
  );

  private readonly host = viewChild.required<ElementRef<HTMLDivElement>>('mapHost');
  private map: L.Map | null = null;
  private line: L.Polyline | null = null;
  private pointMarkers: L.Marker[] = [];
  private vigilanceMarkers: L.Marker[] = [];
  private mapReady = false;

  constructor() {
    afterNextRender(() => {
      const map = L.map(this.host().nativeElement, { center: SAINT_ETIENNE, zoom: 14 });
      L.tileLayer(OSM_TILE_URL, { maxZoom: 19, attribution: OSM_ATTRIBUTION }).addTo(map);
      map.on('click', (e: L.LeafletMouseEvent) => this.onMapClick(e.latlng.lat, e.latlng.lng));
      this.map = map;
      this.mapReady = true;
      requestAnimationFrame(() => {
        map.invalidateSize({ animate: false });
        this.redraw(true);
      });
    });
  }

  ngOnInit(): void {
    this.api.places().subscribe({
      next: (rows) => this.places.set(rows),
      error: () => this.fail('Impossible de charger les lieux.'),
    });
    const param = this.route.snapshot.paramMap.get('id');
    if (param && param !== 'nouveau' && Number.isInteger(Number(param))) {
      const id = Number(param);
      this.id.set(id);
      this.api.get(id).subscribe({
        next: (t) => {
          this.load(t);
          this.loading.set(false);
        },
        error: () => {
          this.fail('Trajet introuvable.');
          this.loading.set(false);
        },
      });
    } else {
      this.loading.set(false);
    }
  }

  private load(t: TrajetItem): void {
    this.name.set(t.name);
    this.fromPlaceId.set(t.fromPlaceId);
    this.toPlaceId.set(t.toPlaceId);
    this.status.set(t.status);
    this.points.set(t.geometry?.coordinates ?? []);
    this.steps.set(t.steps ?? []);
    this.vigilances.set(t.vigilances ?? []);
    this.speed.set(t.walkSpeedKmh);
    this.margin.set(t.marginMinutes);
    this.notes.set(t.notes ?? '');
    this.sequences.set(t.sequences ?? []);
    this.redraw(true);
  }

  private fail(text: string): void {
    this.failed.set(true);
    this.message.set(text);
  }

  private onMapClick(lat: number, lon: number): void {
    if (this.mode() === 'vigilance') {
      this.vigilances.update((v) => [...v, { latitude: r6(lat), longitude: r6(lon), label: 'Point de vigilance', note: null }]);
      this.mode.set('trace');
    } else {
      this.points.update((p) => [...p, [r6(lon), r6(lat)]]);
    }
    this.redraw(false);
  }

  /** Redessine le tracé, les points déplaçables et les vigilances. */
  private redraw(fit: boolean): void {
    const map = this.map;
    if (!this.mapReady || !map) return;
    this.line?.remove();
    this.pointMarkers.forEach((m) => m.remove());
    this.vigilanceMarkers.forEach((m) => m.remove());
    const pts = this.points();
    const latlngs = pts.map((p): L.LatLngTuple => [p[1], p[0]]);
    this.line = L.polyline(latlngs, { color: '#1c6ed9', weight: 5, opacity: 0.85 }).addTo(map);
    this.pointMarkers = latlngs.map((ll, i) => {
      const m = L.marker(ll, { draggable: true, keyboard: true, icon: POINT_ICON, alt: `Point ${i + 1} du tracé` }).addTo(map);
      m.on('drag', () => this.line?.setLatLngs(this.pointMarkers.map((x) => x.getLatLng())));
      m.on('dragend', () => {
        const p = m.getLatLng();
        this.points.update((arr) => arr.map((x, j) => (j === i ? ([r6(p.lng), r6(p.lat)] as LonLat) : x)));
      });
      return m;
    });
    this.vigilanceMarkers = this.vigilances().map((v, i) => {
      const m = L.marker([v.latitude, v.longitude], { draggable: true, keyboard: true, icon: VIGILANCE_ICON, alt: v.label }).addTo(map);
      m.on('dragend', () => {
        const p = m.getLatLng();
        this.vigilances.update((arr) => arr.map((x, j) => (j === i ? { ...x, latitude: r6(p.lat), longitude: r6(p.lng) } : x)));
      });
      return m;
    });
    for (const id of [this.fromPlaceId(), this.toPlaceId()]) {
      const pl = this.places().find((p) => p.id === id);
      if (pl && pl.latitude != null && pl.longitude != null) {
        const m = L.marker([pl.latitude, pl.longitude], { icon: PIN_ICON, alt: pl.name, interactive: false }).addTo(map);
        this.vigilanceMarkers.push(m);
      }
    }
    if (fit) {
      const all = [...latlngs, ...this.vigilanceMarkers.map((m) => m.getLatLng())];
      if (all.length) map.fitBounds(L.latLngBounds(all), { padding: [30, 30], maxZoom: 17 });
    }
  }

  onPlaceChange(): void {
    this.redraw(this.points().length === 0);
  }

  /** Démarre le tracé du lieu de départ au lieu d'arrivée (deux points à ajuster ensuite). */
  startFromPlaces(): void {
    const a = this.places().find((p) => p.id === this.fromPlaceId());
    const b = this.places().find((p) => p.id === this.toPlaceId());
    if (!a || !b || a.latitude == null || a.longitude == null || b.latitude == null || b.longitude == null) {
      this.message.set('Le départ et l\'arrivée doivent avoir un point GPS.');
      this.failed.set(true);
      return;
    }
    this.points.set([[a.longitude, a.latitude], [b.longitude, b.latitude]]);
    this.message.set(null);
    this.redraw(true);
  }

  undo(): void {
    this.points.update((p) => p.slice(0, -1));
    this.redraw(false);
  }

  clear(): void {
    this.points.set([]);
    this.redraw(false);
  }

  toggleVigilanceMode(): void {
    this.mode.set(this.mode() === 'vigilance' ? 'trace' : 'vigilance');
  }

  removeVigilance(i: number): void {
    this.vigilances.update((v) => v.filter((_, j) => j !== i));
    this.redraw(false);
  }

  patchVigilance(i: number, field: 'label' | 'note', value: string): void {
    this.vigilances.update((v) => v.map((x, j) => (j === i ? { ...x, [field]: field === 'note' && !value.trim() ? null : value } : x)));
  }

  addStep(): void {
    this.steps.update((s) => [...s, '']);
  }

  patchStep(i: number, value: string): void {
    this.steps.update((s) => s.map((x, j) => (j === i ? value : x)));
  }

  removeStep(i: number): void {
    this.steps.update((s) => s.filter((_, j) => j !== i));
  }

  save(): void {
    if (!this.canSave()) return;
    this.saving.set(true);
    this.message.set(null);
    this.failed.set(false);
    const pts = this.points();
    const payload = {
      name: this.name().trim(),
      fromPlaceId: this.fromPlaceId() as number,
      toPlaceId: this.toPlaceId() as number,
      status: this.status(),
      coordinates: pts.length >= 2 ? pts : null,
      steps: this.steps().filter((s) => s.trim()),
      vigilances: this.vigilances().filter((v) => v.label.trim()),
      walkSpeedKmh: this.speed(),
      marginMinutes: this.margin(),
      notes: this.notes().trim() || null,
    };
    const id = this.id();
    const call = id == null ? this.api.create(payload) : this.api.update(id, payload);
    call.subscribe({
      next: (t) => {
        this.saving.set(false);
        this.message.set('Trajet enregistré.');
        if (id == null) void this.router.navigate(['/trajets', t.id], { replaceUrl: true });
        else this.load(t);
      },
      error: () => {
        this.saving.set(false);
        this.fail('Enregistrement impossible. Vérifiez les champs (départ et arrivée différents, tracé de deux points au moins).');
      },
    });
  }

  ngOnDestroy(): void {
    this.map?.remove();
    this.map = null;
    this.mapReady = false;
  }
}
