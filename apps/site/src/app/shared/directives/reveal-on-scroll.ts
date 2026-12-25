import {
  DestroyRef,
  Directive,
  ElementRef,
  afterNextRender,
  inject,
  input,
  signal,
} from '@angular/core';

/**
 * Fait apparaître et jouer les animations d'un bloc lorsqu'il entre dans l'écran.
 *
 * - Côté serveur et sans JavaScript, aucune classe n'est posée : le contenu reste visible tel quel.
 * - Dans le navigateur, la classe `reveal-pending` est posée au premier rendu, puis `is-visible`
 *   quand le bloc devient visible. Les styles déclenchent les animations sous `.is-visible`.
 * - Si l'utilisateur préfère réduire les animations, ou si `IntersectionObserver` n'existe pas,
 *   le bloc est révélé immédiatement.
 */
@Directive({
  selector: '[appReveal]',
  host: {
    '[class.reveal-pending]': 'pending()',
    '[class.is-visible]': 'visible()',
  },
})
export class RevealOnScroll {
  /** Part de la surface du bloc qui doit être visible pour le révéler (0 à 1). */
  readonly revealThreshold = input(0.15);

  protected readonly pending = signal(false);
  protected readonly visible = signal(false);

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private observer?: IntersectionObserver;

  constructor() {
    afterNextRender(() => this.observe());
    inject(DestroyRef).onDestroy(() => this.observer?.disconnect());
  }

  private observe(): void {
    const reduceMotion =
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion || typeof IntersectionObserver === 'undefined') {
      this.visible.set(true);
      return;
    }

    this.pending.set(true);
    this.observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          this.visible.set(true);
          this.observer?.disconnect();
        }
      },
      { threshold: this.revealThreshold(), rootMargin: '0px 0px -8% 0px' },
    );
    this.observer.observe(this.host.nativeElement);
  }
}
