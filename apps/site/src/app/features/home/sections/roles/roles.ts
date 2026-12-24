import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { RevealOnScroll } from '../../../../shared/directives/reveal-on-scroll';
import { participationProfiles } from '../../../../core/content/participation.content';

/** Formes et couleurs des pastilles, dans l'ordre des profils. */
const BLOBS = [
  { tone: 'raspberry', shape: '50%' },
  { tone: 'amber', shape: '46% 54% 50% 50% / 55% 45% 55% 45%' },
  { tone: 'ink', shape: '50%' },
  { tone: 'white', shape: '54% 46% 45% 55% / 48% 55% 45% 52%' },
  { tone: 'pink', shape: '50%' },
  { tone: 'amber', shape: '45% 55% 52% 48% / 52% 45% 55% 48%' },
];

/** Les différentes façons de vivre Alegria, chaque pastille menant au bon parcours. */
@Component({
  selector: 'app-roles',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, RevealOnScroll],
  templateUrl: './roles.html',
  styleUrl: './roles.scss',
})
export class Roles {
  protected readonly roles = participationProfiles.map((profile, i) => ({
    ...profile,
    ...BLOBS[i % BLOBS.length],
  }));
}
