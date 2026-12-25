import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { RevealOnScroll } from '../../../../shared/directives/reveal-on-scroll';
import { joyTranslations } from '../../../../core/content/rassemblement.content';
import { eventConfig } from '../../../../core/config/event.config';

interface Confetti {
  dx: string;
  dy: string;
  rot: string;
  color: string;
  delay: string;
}

const CONFETTI_COLORS = ['#E3314D', '#FFFFFF', '#1F1420', '#FFF4E2'];

/** Génère les confettis répartis en cercle autour du bouton « Je choisis la joie ». */
export function buildConfetti(count = 36): Confetti[] {
  return Array.from({ length: count }, (_, i) => {
    const angle = (i / count) * Math.PI * 2;
    const distance = 120 + ((i * 37) % 140);
    return {
      dx: `${Math.round(Math.cos(angle) * distance)}px`,
      dy: `${Math.round(Math.sin(angle) * distance - 60)}px`,
      rot: `${(i * 53) % 720}deg`,
      color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
      delay: `${((i % 6) * 0.03).toFixed(2)}s`,
    };
  });
}

/**
 * Ouverture de la page d'accueil : « Alegria, ça veut dire joie » dans plusieurs langues,
 * puis l'animation du thème « Heureux ceux qui choisissent la joie ».
 */
@Component({
  selector: 'app-joy-hero',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, RevealOnScroll],
  templateUrl: './joy-hero.html',
  styleUrl: './joy-hero.scss',
})
export class JoyHero {
  protected readonly event = eventConfig;
  /** La première traduction est répétée en fin de liste pour boucler sans saut. */
  protected readonly translations = [...joyTranslations, joyTranslations[0]];
  protected readonly rays = Array.from({ length: 24 }, (_, i) => i * 15);
  protected readonly confetti = buildConfetti();

  /** Faux pendant un instant pour remonter le titre et rejouer son animation. */
  protected readonly showTitle = signal(true);
  protected readonly chosen = signal(false);

  private chooseTimer?: ReturnType<typeof setTimeout>;
  private replayTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.chooseTimer);
      clearTimeout(this.replayTimer);
    });
  }

  choose(): void {
    clearTimeout(this.chooseTimer);
    this.chosen.set(false);
    this.chooseTimer = setTimeout(() => {
      this.chosen.set(true);
      this.chooseTimer = setTimeout(() => this.chosen.set(false), 2600);
    }, 20);
  }

  replay(): void {
    clearTimeout(this.replayTimer);
    this.showTitle.set(false);
    this.replayTimer = setTimeout(() => this.showTitle.set(true), 40);
  }
}
