import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, OnInit, computed, inject, signal, viewChild, afterNextRender } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import * as L from 'leaflet';
import { TuiButton, TuiInput } from '@taiga-ui/core';
import { PageLayoutComponent } from '../../shared/ui-components';
import { SelectFieldComponent, SelectOption } from '../../shared/select-field.component';
import { PlaceSelectComponent } from '../../shared/place-select/place-select.component';
import { MarkdownEditorComponent } from '../../shared/rich-text/markdown-editor.component';
import { OSM_ATTRIBUTION, OSM_TILE_URL, PIN_ICON, SAINT_ETIENNE } from '../../shared/map-position/map-config';
import { TrajetsApiService } from './trajets.api';
import { LonLat, SnappedLeg, TRAJET_STATUSES, TRAJET_STATUS_LABELS, TrajetItem, TrajetPlaceChoice, TrajetPost, TrajetStatus, TrajetVigilance } from './trajets.models';
import { bestInsertIndex, estimate, formatDistance } from './trajet-math';

const pin = (content: number | '×', size: number, bg: string, fg: string, selected: boolean, square = false) =>
  L.divIcon({
    className: '',
    html: `<span style="display:grid;place-items:center;width:${size}px;height:${size}px;border-radius:${square ? '4px' : '50%'};background:${bg};color:${fg};font-weight:700;font-size:${size >= 20 ? '12px' : '11px'};line-height:1;border:2px solid ${selected ? '#ffd60a' : '#fff'};box-shadow:${selected ? '0 0 0 3px #ffd60a,' : ''}0 1px 3px rgba(0,0,0,.5)">${content}</span>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
/** Point du tracé : numéroté (le numéro sert de repère commun avec les étapes auto), rouge × en mode suppression. */
const pointIcon = (n: number, removing: boolean, selected: boolean) => (removing ? pin('×', 20, '#d92c2c', '#fff', false) : pin(n, 20, '#1c6ed9', '#fff', selected));
const vigilanceIcon = (n: number, selected: boolean) => pin(n, 22, '#f0a020', '#000', selected, true);
const postIcon = (n: number, selected: boolean) => pin(n, 22, '#2a9d4a', '#fff', selected);

const r6 = (n: number) => Math.round(n * 1e6) / 1e6;

/**
 * Fiche trajet : tracé à la main sur la carte (clic = ajouter un point, glisser = déplacer),
 * durée calculée de la longueur, de l'allure et de la marge, étapes écrites, points de vigilance.
 * « Caler sur les rues » garde les points placés à la main comme seuls points éditables ; la ligne
 * affichée suit les rues entre eux (recalculée à chaque ajout, déplacement ou suppression).
 * Le tracé n'est jamais recalculé tout seul. Le serveur recalcule la durée à l'enregistrement.
 */
@Component({
  selector: 'app-trajet-editor-page',
  standalone: true,
  imports: [FormsModule, RouterLink, PageLayoutComponent, TuiButton, ...TuiInput, SelectFieldComponent, PlaceSelectComponent, MarkdownEditorComponent],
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
  readonly statusOptions: SelectOption<TrajetStatus>[] = TRAJET_STATUSES.map((s) => ({ value: s, label: TRAJET_STATUS_LABELS[s] }));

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
  /** Parallèle à steps : true = étape automatique (nom de rue), recalculée avec le tracé ; false = modifiée à la main.
   *  Flag de session seulement : après un rechargement, toutes les étapes enregistrées sont considérées manuelles. */
  readonly stepAuto = signal<boolean[]>([]);
  readonly vigilances = signal<TrajetVigilance[]>([]);
  readonly posts = signal<TrajetPost[]>([]);
  readonly snapping = signal(false);
  /** Tracé calé sur les rues : la ligne suit les rues entre les points, qui restent seuls éditables. */
  readonly snapped = signal(false);
  /** Géométrie sur les rues (affichage seul) ; null tant que le calcul n'a pas réussi. */
  readonly snappedCoords = signal<LonLat[] | null>(null);
  /** Tronçons calculés (un par couple de points) avec nom de rue : source des étapes automatiques et du surlignage. */
  readonly snappedLegs = signal<SnappedLeg[] | null>(null);
  /** Sélection partagée formulaire ↔ carte : la ligne et le repère sont mis en évidence ensemble. */
  readonly selected = signal<{ kind: 'step' | 'vigilance' | 'post'; index: number } | null>(null);
  readonly speed = signal(3);
  readonly margin = signal(10);
  readonly notes = signal('');
  readonly sequences = signal<TrajetItem['sequences']>([]);
  /** Prochain clic : 'trace' ajoute un point, 'vigilance' ou 'post' posent un repère, 'remove' supprime un point. */
  readonly mode = signal<'trace' | 'vigilance' | 'post' | 'remove'>('trace');

  /** Ligne affichée : la géométrie sur les rues si le tracé est calé, sinon les points à vol d'oiseau. */
  readonly displayPoints = computed(() => (this.snapped() && this.snappedCoords() !== null ? (this.snappedCoords() as LonLat[]) : this.points()));
  readonly metrics = computed(() => estimate(this.displayPoints(), this.speed(), this.margin()));
  readonly distanceText = computed(() => formatDistance(this.metrics().distanceM));
  readonly canSave = computed(
    () => this.name().trim().length >= 2 && this.fromPlaceId() != null && this.toPlaceId() != null && this.fromPlaceId() !== this.toPlaceId() && !this.saving(),
  );

  private readonly host = viewChild.required<ElementRef<HTMLDivElement>>('mapHost');
  private map: L.Map | null = null;
  private line: L.Polyline | null = null;
  private pointMarkers: L.Marker[] = [];
  private vigilanceMarkers: L.Marker[] = [];
  private postMarkers: L.Marker[] = [];
  private selLine: L.Polyline | null = null;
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
    const wps = t.waypoints ?? null;
    const geo = t.geometry?.coordinates ?? [];
    this.points.set(wps ?? geo);
    this.snapped.set(wps !== null && geo.length >= 2);
    this.snappedCoords.set(this.snapped() ? geo : null);
    this.steps.set(t.steps ?? []);
    this.stepAuto.set((t.steps ?? []).map(() => false));
    this.snappedLegs.set(null);
    this.selected.set(null);
    this.vigilances.set(t.vigilances ?? []);
    this.posts.set(t.posts ?? []);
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
    if (this.mode() === 'post') {
      this.posts.update((v) => [...v, { latitude: r6(lat), longitude: r6(lon), label: 'Poste', volunteersNeeded: 1, instruction: null }]);
      this.mode.set('trace');
      this.select('post', this.posts().length - 1, true);
    } else if (this.mode() === 'vigilance') {
      this.vigilances.update((v) => [...v, { latitude: r6(lat), longitude: r6(lon), label: 'Point de vigilance', note: null }]);
      this.mode.set('trace');
      this.select('vigilance', this.vigilances().length - 1, true);
    } else if (this.mode() === 'remove') {
      return;
    } else {
      const np: LonLat = [r6(lon), r6(lat)];
      if (this.snapped()) {
        // Tracé calé : le nouveau point s'insère sur le tronçon le plus proche (pas d'aller-retour en fin).
        const idx = bestInsertIndex(this.points(), np);
        this.points.update((p) => [...p.slice(0, idx), np, ...p.slice(idx)]);
      } else {
        this.points.update((p) => [...p, np]);
      }
      this.afterWaypointChange();
    }
    this.redraw(false);
  }

  /** Redessine le tracé, les points déplaçables et les vigilances. */
  private redraw(fit: boolean): void {
    const map = this.map;
    if (!this.mapReady || !map) return;
    this.line?.remove();
    this.selLine?.remove();
    this.selLine = null;
    this.pointMarkers.forEach((m) => m.remove());
    this.vigilanceMarkers.forEach((m) => m.remove());
    this.postMarkers.forEach((m) => m.remove());
    const latlngs = this.displayPoints().map((p): L.LatLngTuple => [p[1], p[0]]);
    this.line = L.polyline(latlngs, { color: '#1c6ed9', weight: 5, opacity: 0.85 }).addTo(map);
    const removing = this.mode() === 'remove';
    const sel = this.selected();
    this.pointMarkers = this.points().map((p, i) => {
      const selStep = sel?.kind === 'step' ? this.stepLeg(sel.index) : null;
      const m = L.marker([p[1], p[0]], { draggable: true, keyboard: true, icon: pointIcon(i + 1, removing, selStep === i), alt: `Point ${i + 1} du tracé` }).addTo(map);
      m.on('click', () => {
        if (this.mode() === 'remove') {
          this.removePoint(i);
        } else {
          const leg = i < this.points().length - 1 ? i : i - 1;
          const si = this.stepIndexForLeg(leg);
          if (si !== null) this.select('step', si, true);
        }
      });
      m.on('drag', () => this.line?.setLatLngs(this.pointMarkers.map((x) => x.getLatLng())));
      m.on('dragend', () => {
        const p2 = m.getLatLng();
        this.points.update((arr) => arr.map((x, j) => (j === i ? ([r6(p2.lng), r6(p2.lat)] as LonLat) : x)));
        this.afterWaypointChange();
      });
      return m;
    });
    this.vigilanceMarkers = this.vigilances().map((v, i) => {
      const m = L.marker([v.latitude, v.longitude], { draggable: true, keyboard: true, icon: vigilanceIcon(i + 1, sel?.kind === 'vigilance' && sel.index === i), alt: v.label }).addTo(map);
      m.on('click', () => {
        if (this.mode() === 'remove') this.removeVigilance(i);
        else this.select('vigilance', i, true);
      });
      m.on('dragend', () => {
        const p = m.getLatLng();
        this.vigilances.update((arr) => arr.map((x, j) => (j === i ? { ...x, latitude: r6(p.lat), longitude: r6(p.lng) } : x)));
      });
      return m;
    });
    this.postMarkers = this.posts().map((v, i) => {
      const m = L.marker([v.latitude, v.longitude], { draggable: true, keyboard: true, icon: postIcon(i + 1, sel?.kind === 'post' && sel.index === i), alt: `Poste : ${v.label}` }).addTo(map);
      m.on('click', () => {
        if (this.mode() === 'remove') this.removePost(i);
        else this.select('post', i, true);
      });
      m.on('dragend', () => {
        const p = m.getLatLng();
        this.posts.update((arr) => arr.map((x, j) => (j === i ? { ...x, latitude: r6(p.lat), longitude: r6(p.lng) } : x)));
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
    // Surlignage du tronçon de l'étape sélectionnée (sous la ligne bleue).
    if (sel?.kind === 'step') {
      const li = this.stepLeg(sel.index);
      const leg = li === null ? null : this.snappedLegs()?.[li];
      if (leg && leg.coordinates.length >= 2) {
        this.selLine = L.polyline(
          leg.coordinates.map((c): L.LatLngTuple => [c[1], c[0]]),
          { color: '#ffd60a', weight: 9, opacity: 0.55, interactive: false },
        ).addTo(map);
        this.selLine.bringToBack();
        this.line.bringToFront();
      }
    }
    if (fit) {
      const all = [...latlngs, ...this.postMarkers.map((m) => m.getLatLng()), ...this.vigilanceMarkers.map((m) => m.getLatLng())];
      if (all.length) map.fitBounds(L.latLngBounds(all), { padding: [30, 30], maxZoom: 17 });
    }
  }

  /** Après un ajout, déplacement ou suppression de point : recalcule la ligne sur les rues si le tracé est calé. */
  private afterWaypointChange(): void {
    if (!this.snapped()) return;
    if (this.points().length < 2) {
      this.snapped.set(false);
      this.snappedCoords.set(null);
      this.snappedLegs.set(null);
      this.stepAuto.update((a) => a.map(() => false));
      this.selected.set(null);
      this.redraw(false);
      return;
    }
    const pts = this.points();
    this.snapping.set(true);
    this.api.snap(pts).subscribe({
      next: (r) => {
        // Réponse arrivée en retard (actions enchaînées) : elle ne colle plus aux points actuels.
        if (this.points() !== pts) return;
        this.snapping.set(false);
        this.snappedCoords.set(r.coordinates);
        this.snappedLegs.set(r.legs);
        this.syncAutoSteps(r.legs.map((l) => l.name));
        this.selected.set(null);
        this.redraw(false);
      },
      error: () => {
        if (this.points() !== pts) return;
        this.snapping.set(false);
        this.snappedCoords.set(null);
        this.snappedLegs.set(null);
        this.fail('Calcul sur les rues indisponible : ligne à vol d\'oiseau affichée. Réessayez « Caler sur les rues ».');
        this.redraw(false);
      },
    });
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
    this.snapped.set(false);
    this.snappedCoords.set(null);
    this.message.set(null);
    this.redraw(true);
  }

  undo(): void {
    this.points.update((p) => p.slice(0, -1));
    this.selected.set(null);
    this.afterWaypointChange();
    this.redraw(false);
  }

  removePoint(i: number): void {
    this.points.update((p) => p.filter((_, j) => j !== i));
    this.selected.set(null);
    this.afterWaypointChange();
    this.redraw(false);
  }

  toggleRemoveMode(): void {
    this.mode.set(this.mode() === 'remove' ? 'trace' : 'remove');
    this.redraw(false);
  }

  clear(): void {
    this.points.set([]);
    this.snapped.set(false);
    this.snappedCoords.set(null);
    this.snappedLegs.set(null);
    this.stepAuto.update((a) => a.map(() => false));
    this.selected.set(null);
    this.redraw(false);
  }

  togglePostMode(): void {
    this.mode.set(this.mode() === 'post' ? 'trace' : 'post');
  }

  removePost(i: number): void {
    this.posts.update((v) => v.filter((_, j) => j !== i));
    this.selected.set(null);
    this.redraw(false);
  }

  patchPost(i: number, field: 'label' | 'instruction' | 'volunteersNeeded', value: string | number): void {
    this.posts.update((v) =>
      v.map((x, j) => {
        if (j !== i) return x;
        if (field === 'volunteersNeeded') return { ...x, volunteersNeeded: Math.min(50, Math.max(1, Math.round(Number(value)) || 1)) };
        if (field === 'instruction') return { ...x, instruction: String(value).trim() ? String(value) : null };
        return { ...x, label: String(value) };
      }),
    );
  }

  readonly totalVolunteers = computed(() => this.posts().reduce((n, p) => n + p.volunteersNeeded, 0));

  /**
   * Cale le tracé sur les rues piétonnes (un clic, calcul côté serveur). Les points placés à la main
   * deviennent les seuls points éditables : la ligne suit les rues entre eux et est recalculée à
   * chaque ajout, déplacement ou suppression. Rien n'est enregistré. En cas de panne, le tracé à la
   * main reste tel quel.
   */
  snapToStreets(): void {
    const pts = this.points();
    if (pts.length < 2 || this.snapping()) return;
    this.snapping.set(true);
    this.message.set(null);
    this.failed.set(false);
    this.api.snap(pts).subscribe({
      next: (r) => {
        this.snapped.set(true);
        this.snappedCoords.set(r.coordinates);
        this.snappedLegs.set(r.legs);
        this.syncAutoSteps(r.legs.map((l) => l.name));
        this.snapping.set(false);
        this.selected.set(null);
        this.message.set('Tracé calé sur les rues : seuls les points de passage restent modifiables, la ligne est recalculée à chaque changement. Les étapes « auto » prennent le nom de rue de chaque tronçon et suivent le tracé ; une étape modifiée à la main n\'est plus touchée. Chemin piéton le plus court, pas forcément le plus sûr : vérifiez-le à pied. Enregistrez pour le garder.');
        this.redraw(true);
      },
      error: () => {
        this.snapping.set(false);
        this.fail('Calcul sur les rues indisponible (ou trop de points : 25 au plus). Le tracé à la main est conservé.');
      },
    });
  }

  /** Revient à la ligne à vol d'oiseau entre les points, sans les perdre. Les étapes restent mais ne suivent plus le tracé. */
  revertSnap(): void {
    if (!this.snapped()) return;
    this.snapped.set(false);
    this.snappedCoords.set(null);
    this.snappedLegs.set(null);
    this.stepAuto.update((a) => a.map(() => false));
    this.selected.set(null);
    this.message.set('Tracé à la main : la ligne relie les points à vol d\'oiseau.');
    this.redraw(false);
  }

  toggleVigilanceMode(): void {
    this.mode.set(this.mode() === 'vigilance' ? 'trace' : 'vigilance');
  }

  removeVigilance(i: number): void {
    this.vigilances.update((v) => v.filter((_, j) => j !== i));
    this.selected.set(null);
    this.redraw(false);
  }

  patchVigilance(i: number, field: 'label' | 'note', value: string): void {
    this.vigilances.update((v) => v.map((x, j) => (j === i ? { ...x, [field]: field === 'note' && !value.trim() ? null : value } : x)));
  }

  addStep(): void {
    this.steps.update((s) => [...s, '']);
    this.stepAuto.update((a) => [...a, false]);
  }

  patchStep(i: number, value: string): void {
    this.steps.update((s) => s.map((x, j) => (j === i ? value : x)));
    this.stepAuto.update((a) => a.map((x, j) => (j === i ? false : x)));
  }

  removeStep(i: number): void {
    this.steps.update((s) => s.filter((_, j) => j !== i));
    this.stepAuto.update((a) => a.filter((_, j) => j !== i));
    this.selected.set(null);
  }

  /** Indice du tronçon (leg) d'une étape automatique : son rang parmi les étapes auto, null si elle est manuelle. */
  stepLeg(i: number): number | null {
    const auto = this.stepAuto();
    if (!auto[i]) return null;
    let k = 0;
    for (let j = 0; j < i; j++) if (auto[j]) k++;
    return k;
  }

  /** Inverse de stepLeg : l'indice de l'étape automatique d'un tronçon, null s'il n'y en a pas. */
  private stepIndexForLeg(leg: number): number | null {
    const auto = this.stepAuto();
    let k = 0;
    for (let j = 0; j < auto.length; j++) {
      if (auto[j]) {
        if (k === leg) return j;
        k++;
      }
    }
    return null;
  }

  /** Badge « Auto · n » d'une étape automatique : n = numéro du point de départ du tronçon sur la carte. */
  stepBadge(i: number): string | null {
    const leg = this.stepLeg(i);
    return leg === null ? null : `Auto · ${leg + 1}`;
  }

  readonly hasAutoSteps = computed(() => this.stepAuto().some((a) => a));

  /**
   * Étapes automatiques : une par tronçon, avec le nom de rue renvoyé par le calcul. Les étapes auto
   * sont remplacées dans l'ordre à chaque recalcul ; une étape modifiée à la main garde sa place et n'est
   * plus touchée. Supprimer un point retire les étapes auto en trop (celle du tronçon disparu).
   */
  private syncAutoSteps(names: string[]): void {
    const oldSteps = this.steps();
    const oldAuto = this.stepAuto();
    const steps: string[] = [];
    const auto: boolean[] = [];
    let k = 0;
    for (let i = 0; i < oldSteps.length; i++) {
      if (oldAuto[i]) {
        if (k < names.length) {
          steps.push(names[k]);
          auto.push(true);
          k++;
        }
        // sinon : tronçon disparu, l'étape automatique est retirée
      } else {
        steps.push(oldSteps[i]);
        auto.push(false);
      }
    }
    while (k < names.length) {
      steps.push(names[k]);
      auto.push(true);
      k++;
    }
    this.steps.set(steps);
    this.stepAuto.set(auto);
  }

  /** Sélection partagée : la ligne du formulaire et le repère de la carte sont mis en évidence ensemble. */
  select(kind: 'step' | 'vigilance' | 'post', index: number, fromMap: boolean): void {
    this.selected.set({ kind, index });
    this.redraw(false);
    const map = this.map;
    if (!map) return;
    if (fromMap) {
      document.getElementById(`${kind}-row-${index}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      return;
    }
    if (kind === 'vigilance') {
      const v = this.vigilances()[index];
      if (v) map.flyTo([v.latitude, v.longitude], Math.max(map.getZoom(), 16));
    } else if (kind === 'post') {
      const v = this.posts()[index];
      if (v) map.flyTo([v.latitude, v.longitude], Math.max(map.getZoom(), 16));
    } else {
      const li = this.stepLeg(index);
      const leg = li === null ? null : this.snappedLegs()?.[li];
      if (leg && leg.coordinates.length >= 2) {
        map.flyToBounds(L.latLngBounds(leg.coordinates.map((c): L.LatLngTuple => [c[1], c[0]])), { padding: [40, 40] });
      }
    }
  }

  save(): void {
    if (!this.canSave()) return;
    this.saving.set(true);
    this.message.set(null);
    this.failed.set(false);
    const display = this.displayPoints();
    const snappedOk = this.snapped() && (this.snappedCoords()?.length ?? 0) >= 2;
    const payload = {
      name: this.name().trim(),
      fromPlaceId: this.fromPlaceId() as number,
      toPlaceId: this.toPlaceId() as number,
      status: this.status(),
      coordinates: display.length >= 2 ? display : null,
      waypoints: snappedOk ? this.points() : null,
      steps: this.steps().map((s) => s.trim()).filter((s) => s),
      vigilances: this.vigilances().filter((v) => v.label.trim()),
      posts: this.posts().filter((v) => v.label.trim()),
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
