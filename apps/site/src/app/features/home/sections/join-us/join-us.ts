import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { RevealOnScroll } from '../../../../shared/directives/reveal-on-scroll';
import { volunteerMissions } from '../../../../core/content/volunteer-missions.content';

const MISSION_TONES = ['raspberry', 'amber', 'ink', 'white'];

/** Appels à devenir famille d'accueil et bénévole. */
@Component({
  selector: 'app-join-us',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, RevealOnScroll],
  templateUrl: './join-us.html',
  styleUrl: './join-us.scss',
})
export class JoinUs {
  protected readonly familySteps = [
    'Je propose un accueil en ligne',
    'J’échange avec la coordination, qui valide ma proposition',
    'L’équipe affecte les jeunes et me transmet les informations',
    'Je prépare l’arrivée des jeunes',
  ];
  protected readonly missions = volunteerMissions.map((mission, i) => ({
    label: mission.label,
    tone: MISSION_TONES[i % MISSION_TONES.length],
  }));
}
