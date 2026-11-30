import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, afterNextRender, effect, inject, input, output, viewChild } from '@angular/core';
import * as L from 'leaflet';
import { OSM_ATTRIBUTION, OSM_TILE_URL, PLACE_KIND_COLORS, PLACE_KIND_LABELS, PlaceListItem, SAINT_ETIENNE } from './places.models';

/** Carte des lieux (liste B) : un repère par lieu localisé, clic = sélection. Les lieux sans point GPS n'y figurent pas. */
@Component({
  selector: 'app-places-map',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<div #host class="places-map" role="application" aria-label="Carte des lieux"></div>`,
  styles: [
    `
      :host { display: block; }
      .places-map { height: 100%; min-height: 16rem; border-radius: 0.8rem; border: 1px solid var(--tui-border-normal); z-index: 0; }
      :host ::ng-deep .place-popup { display: grid; gap: 0.35rem; font-size: 0.9rem; }
      :host ::ng-deep .place-popup-kind { justify-self: start; color: #fff; font-size: 0.75rem; padding: 0.1rem 0.55rem; border-radius: 99px; }
      :host ::ng-deep .place-popup-addr { color: #555; }
      :host ::ng-deep .place-popup-open { margin-top: 0.2rem; padding: 0.45rem 0.8rem; min-height: 2.25rem; border: 0; border-radius: 0.5rem; background: #c2185b; color: #fff; font: inherit; font-weight: 600; cursor: pointer; }
    `,
  ],
})
export class PlacesMapComponent implements OnDestroy {
  readonly places = input.required<PlaceListItem[]>();
  readonly selectedId = input<number | null>(null);
  readonly selected = output<number>();
  /** Bouton « Ouvrir la fiche » de la bulle d'un repère. */
  readonly openFiche = output<number>();

  private readonly host = viewChild.required<ElementRef<HTMLDivElement>>('host');
  private map: L.Map | null = null;
  private layer = L.layerGroup();
  private markers = new Map<number, L.CircleMarker>();
  private fitted = false;
  private readonly el = inject(ElementRef);

  constructor() {
    afterNextRender(() => {
      const map = L.map(this.host().nativeElement, { center: SAINT_ETIENNE, zoom: 12 });
      L.tileLayer(OSM_TILE_URL, { maxZoom: 19, attribution: OSM_ATTRIBUTION }).addTo(map);
      this.layer.addTo(map);
      this.map = map;
      // Carte affichée après coup (bascule Liste/Carte en mobile) : recalculer sa taille.
      new ResizeObserver(() => map.invalidateSize({ animate: false })).observe(this.host().nativeElement);
      requestAnimationFrame(() => {
        map.invalidateSize({ animate: false });
        this.redraw();
      });
    });
    effect(() => {
      this.places();
      this.selectedId();
      this.redraw();
    });
  }

  private redraw(): void {
    if (!this.map) return;
    this.layer.clearLayers();
    this.markers.clear();
    const selected = this.selectedId();
    const points: L.LatLngTuple[] = [];
    for (const p of this.places()) {
      if (p.latitude == null || p.longitude == null) continue;
      const pt: L.LatLngTuple = [p.latitude, p.longitude];
      points.push(pt);
      const on = p.id === selected;
      const m = L.circleMarker(pt, {
        radius: on ? 11 : 8,
        color: on ? '#1b1b1b' : '#fff',
        weight: on ? 3 : 2,
        fillColor: PLACE_KIND_COLORS[p.kind] ?? '#546e7a',
        fillOpacity: 1,
      });
      m.bindTooltip(p.name);
      // Bulle au clic : nom, type, adresse et bouton vers la fiche (le détail sous la carte se voit mal).
      m.bindPopup(() => this.popupFor(p), { minWidth: 180, autoPanPaddingTopLeft: L.point(64, 24), autoPanPaddingBottomRight: L.point(16, 24) });
      m.on('click', () => this.selected.emit(p.id));
      m.addTo(this.layer);
      this.markers.set(p.id, m);
      if (on && this.places().length > 1) setTimeout(() => m.openPopup());
    }
    if (!this.fitted && points.length) {
      this.map.fitBounds(L.latLngBounds(points), { padding: [30, 30], maxZoom: 15 });
      this.fitted = true;
    }
  }

  private popupFor(p: PlaceListItem): HTMLElement {
    const box = document.createElement('div');
    box.className = 'place-popup';
    const title = document.createElement('b');
    title.textContent = p.name;
    const kind = document.createElement('span');
    kind.className = 'place-popup-kind';
    kind.style.background = PLACE_KIND_COLORS[p.kind] ?? '#546e7a';
    kind.textContent = PLACE_KIND_LABELS[p.kind] ?? '';
    const addr = document.createElement('span');
    addr.className = 'place-popup-addr';
    addr.textContent = [p.address, p.city].filter(Boolean).join(', ') || 'Adresse non renseignée';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'place-popup-open';
    btn.textContent = 'Ouvrir la fiche';
    btn.addEventListener('click', () => this.openFiche.emit(p.id));
    box.append(title, kind, addr, btn);
    return box;
  }

  ngOnDestroy(): void {
    this.map?.remove();
    this.map = null;
    void this.el;
  }
}
