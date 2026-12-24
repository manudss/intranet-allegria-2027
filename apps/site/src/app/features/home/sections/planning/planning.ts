import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RevealOnScroll } from '../../../../shared/directives/reveal-on-scroll';
import { planningAudiences, planningDays } from '../../../../core/content/rassemblement.content';

/** Planning des quatre jours, présenté comme des pages de carnet. */
@Component({
  selector: 'app-planning',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RevealOnScroll],
  templateUrl: './planning.html',
  styleUrl: './planning.scss',
})
export class Planning {
  protected readonly audiences = planningAudiences;
  protected readonly days = planningDays;
  protected readonly tilts = ['-1.2deg', '0.8deg', '-0.6deg', '1.2deg'];
}
