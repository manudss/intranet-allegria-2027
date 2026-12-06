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
import { OSM_ATTRIBUTION, OSM_TILE_URL, PIN_ICON, SAINT_ETIENNE } from '../map-position/map-config';
import { TrajetItem } from '../../features/trajets/trajets.models';

/**
 * Carte en lecture seule d'un trajet : tracé, départ/arrivée, vigilances et postes de bénévoles.
 * Sans tracé, seuls les repères connus (vigilances, postes) s'affichent.
 */
@Component({
  selector: 'app-trajet-map',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '<div #host class="trajet-map-host" role="img" [attr.aria-label]="label()"></div>',
  styles: ['.trajet-map-host { height: 16rem; border-radius: 0.6rem; }'],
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
    const coords = trajet.geometry?.coordinates ?? [];
    const latlngs = coords.map(([lon, lat]) => L.latLng(lat, lon));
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
        weight: 2,
      })
        .bindTooltip(`Vigilance : ${v.label}`)
        .addTo(this.layer);
      all.push(point);
    }
    for (const post of trajet.posts) {
      const point = L.latLng(post.latitude, post.longitude);
      L.circleMarker(point, {
        radius: 7,
        color: '#1d4ed8',
        fillColor: '#3b82f6',
        fillOpacity: 0.9,
        weight: 2,
      })
        .bindTooltip(`Poste : ${post.label}`)
        .addTo(this.layer);
      all.push(point);
    }
    if (all.length) {
      this.map.fitBounds(L.latLngBounds(all), { padding: [30, 30], maxZoom: 17 });
    }
  }
}
