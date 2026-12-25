import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RevealOnScroll } from '../../../../shared/directives/reveal-on-scroll';
import { eventConfig } from '../../../../core/config/event.config';
import { mapCities, mapDestination } from '../../../../core/content/rassemblement.content';

/** Carte de France : des chemins partent des grandes villes et convergent vers Saint-Étienne. */
@Component({
  selector: 'app-route-map',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RevealOnScroll],
  templateUrl: './route-map.html',
  styleUrl: './route-map.scss',
})
export class RouteMap {
  protected readonly location = eventConfig.location;
  protected readonly destination = mapDestination;
  protected readonly routes = mapCities.map((city, i) => {
    // Point de contrôle de la courbe : à mi-chemin, décalé perpendiculairement.
    const midX = (city.x + mapDestination.x) / 2;
    const midY = (city.y + mapDestination.y) / 2;
    const bend = i % 2 === 0 ? 0.18 : -0.18;
    const cx = Math.round(midX - (mapDestination.y - city.y) * bend);
    const cy = Math.round(midY + (mapDestination.x - city.x) * bend);
    return {
      ...city,
      path: `M${city.x} ${city.y} Q${cx} ${cy} ${mapDestination.x} ${mapDestination.y}`,
      color: i % 2 === 0 ? '#E3314D' : '#EDA300',
      delay: `${0.2 + i * 0.2}s`,
    };
  });
  protected readonly mapLabel =
    'Carte de France : des chemins partent de ' +
    mapCities.map((c) => c.name).join(', ') +
    ' et convergent vers Saint-Étienne';
}
