import { ChangeDetectionStrategy, Component, OnInit, inject } from '@angular/core';
import { SeoService } from '../../core/seo/seo.service';
import { JoyHero } from './sections/joy-hero/joy-hero';
import { Beatitudes } from './sections/beatitudes/beatitudes';
import { Planning } from './sections/planning/planning';
import { WordCloud } from './sections/word-cloud/word-cloud';
import { Roles } from './sections/roles/roles';
import { RouteMap } from './sections/route-map/route-map';
import { JoinUs } from './sections/join-us/join-us';
import { FinalCall } from './sections/final-call/final-call';

/**
 * Page d'accueil construite autour du thème du rassemblement :
 * « Heureux ceux qui choisissent la joie ».
 */
@Component({
  selector: 'app-home',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [JoyHero, Beatitudes, Planning, WordCloud, Roles, RouteMap, JoinUs, FinalCall],
  templateUrl: './home.html',
})
export class Home implements OnInit {
  private readonly seo = inject(SeoService);

  ngOnInit(): void {
    this.seo.apply({
      title: 'Accueil',
      description:
        'Alegria 2027, « Heureux ceux qui choisissent la joie » : le rassemblement national du MEJ du 31/10/2027 au 03/11/2027 au Centre de Congrès de Saint-Étienne. Béatitudes, planning, inscriptions des jeunes, familles d’accueil et bénévoles.',
      canonicalPath: '/',
    });
  }
}
