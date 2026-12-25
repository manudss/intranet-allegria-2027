import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { RevealOnScroll } from '../../../../shared/directives/reveal-on-scroll';
import { faqCategories } from '../../../../core/content/faq.content';
import { daysUntilGathering } from '../../../../core/content/rassemblement.content';
import { FaqItem } from '../../../../core/models/content.models';

/** Questions de la FAQ reprises sur l'accueil, dans cet ordre. */
export const HOME_FAQ_IDS = [
  'comment-inscrire',
  'ouverture-inscriptions',
  'decouverte-mej',
  'affectation-jeunes',
  'qui-encadre',
];

/** Sélectionne les questions de l'accueil dans la FAQ complète. */
export function pickHomeFaq(ids: string[] = HOME_FAQ_IDS): FaqItem[] {
  const all = faqCategories.flatMap((category) => category.items);
  return ids
    .map((id) => all.find((item) => item.id === id))
    .filter((item): item is FaqItem => item !== undefined);
}

/** Questions fréquentes puis compte à rebours et dernier appel à s'inscrire. */
@Component({
  selector: 'app-final-call',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, RevealOnScroll],
  templateUrl: './final-call.html',
  styleUrl: './final-call.scss',
})
export class FinalCall {
  protected readonly faq = pickHomeFaq();
  protected readonly daysLeft = daysUntilGathering();
  protected readonly rays = Array.from({ length: 24 }, (_, i) => i * 15);
}
