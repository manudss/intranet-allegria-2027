import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  effect,
  input,
  viewChild,
} from '@angular/core';
import * as L from 'leaflet';
import { TrajetItem } from '../models/models';

/** Fond de carte OpenStreetMap (même politique que l'intranet : URL officielle, attribution visible). */
const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';
const SAINT_ETIENNE: [number, number] = [45.439695, 4.387178];
const PIN_ICON = L.divIcon({
  className: '',
  html: '<span style="display:block;width:22px;height:22px;border-radius:50%;background:#d31820;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)"></span>',
});

/**
 * Carte en lecture seule d'un trajet (appli mobile) : tracé, départ/arrivée, vigilances et postes.
 * Le zoom molette est désactivé pour ne pas piéger le défilement tactile.
 */
@Component({
  selector: 'app-trajet-map',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '<div #host class="trajet-map-host" role="img" [attr.aria-label]="label()"></div>',
  styles: ['.trajet-map-host { height: 14rem; border-radius: 12px; }'],
})
export class TrajetMapComponent implements AfterViewInit, OnDestroy {
  readonly trajet = input<TrajetItem | null>(null);
  readonly label = input('Carte du trajet');
  private readonly host = viewChild.required<ElementRef<HTMLElement>>('host');
  private map: L.Map | null = null;
  private layer: L.LayerGroup | null = null;

  constructor() {
    effect(() => {
      const trajet = this.trajet();
      if (this.map) this.render(trajet);
    });
  }

  ngAfterViewInit(): void {
    this.map = L.map(this.host().nativeElement, {
      center: SAINT_ETIENNE,
      zoom: 14,
      scrollWheelZoom: false,
    });
    L.tileLayer(OSM_TILE_URL, { maxZoom: 19, attribution: OSM_ATTRIBUTION }).addTo(this.map);
    this.layer = L.layerGroup().addTo(this.map);
    this.render(this.trajet());
  }

  ngOnDestroy(): void {
    this.map?.remove();
    this.map = null;
  }

  private render(trajet: TrajetItem | null): void {
    if (!this.map || !this.layer) return;
    this.layer.clearLayers();
    if (!trajet) return;
    const all: L.LatLng[] = [];
    const latlngs = (trajet.geometry?.coordinates ?? []).map(([lon, lat]) => L.latLng(lat, lon));
    if (latlngs.length >= 2) {
      L.polyline(latlngs, { color: '#1c6ed9', weight: 5, opacity: 0.85 }).addTo(this.layer);
      L.marker(latlngs[0], { icon: PIN_ICON, alt: 'Départ', interactive: false }).addTo(this.layer);
      L.marker(latlngs[latlngs.length - 1], {
        icon: PIN_ICON,
        alt: 'Arrivée',
        interactive: false,
      }).addTo(this.layer);
      all.push(...latlngs);
    }
    for (const v of trajet.vigilances) {
      const point = L.latLng(v.latitude, v.longitude);
      L.circleMarker(point, {
        radius: 7,
        color: '#b45309',
        fillColor: '#f59e0b',
        fillOpacity: 0.9,
      })
        .bindTooltip(v.label)
        .addTo(this.layer);
      all.push(point);
    }
    for (const p of trajet.posts) {
      const point = L.latLng(p.latitude, p.longitude);
      L.circleMarker(point, {
        radius: 7,
        color: '#1d4ed8',
        fillColor: '#3b82f6',
        fillOpacity: 0.9,
      })
        .bindTooltip(p.label)
        .addTo(this.layer);
      all.push(point);
    }
    if (all.length) {
      this.map.fitBounds(L.latLngBounds(all), { padding: [24, 24], maxZoom: 17 });
    }
  }
}
