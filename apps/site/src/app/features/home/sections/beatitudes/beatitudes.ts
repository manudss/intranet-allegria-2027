import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RevealOnScroll } from '../../../../shared/directives/reveal-on-scroll';
import { beatitudeDays } from '../../../../core/content/rassemblement.content';

/** Le projet du rassemblement : Matthieu 5, puis une béatitude pour chacune des quatre journées. */
@Component({
  selector: 'app-beatitudes',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RevealOnScroll],
  templateUrl: './beatitudes.html',
  styleUrl: './beatitudes.scss',
})
export class Beatitudes {
  protected readonly days = beatitudeDays;
}
