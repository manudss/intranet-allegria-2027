import { Component, computed, inject } from '@angular/core';
import { AppearanceService } from './appearance';

const ORDER = ['auto', 'light', 'dark'] as const;
const LABELS = { auto: 'Automatique', light: 'Clair', dark: 'Sombre' } as const;

/**
 * Bascule d'apparence partagée (web, mobile, site public) : un bouton discret
 * à une icône. Un clic passe au mode suivant (automatique → clair → sombre).
 * Aucune dépendance Taiga : icônes SVG en ligne, courant de couleur hérité.
 */
@Component({
  selector: 'app-appearance-toggle',
  standalone: true,
  template: `
    <button
      type="button"
      class="appearance-toggle"
      [attr.aria-label]="'Apparence : ' + label() + '. Passer au mode ' + nextLabel()"
      [title]="'Apparence : ' + label()"
      (click)="next()"
    >
      @if (mode() === 'auto') {
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="3" y="4" width="18" height="12" rx="2" />
          <path d="M9 20h6M12 16v4" />
        </svg>
      } @else if (mode() === 'light') {
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
      } @else {
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z" />
        </svg>
      }
    </button>
  `,
  styles: [
    `
      :host {
        display: inline-flex;
      }
      .appearance-toggle {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 2rem;
        height: 2rem;
        border: none;
        border-radius: 50%;
        padding: 0;
        background: transparent;
        color: inherit;
        cursor: pointer;
        opacity: 0.85;
      }
      .appearance-toggle:hover {
        opacity: 1;
        background: color-mix(in srgb, currentColor 12%, transparent);
      }
      .appearance-toggle:focus-visible {
        opacity: 1;
        outline: 2px solid currentColor;
        outline-offset: 1px;
      }
    `,
  ],
})
export class AppearanceToggle {
  private readonly appearance = inject(AppearanceService);
  readonly mode = computed(() => this.appearance.mode());
  readonly label = computed(() => LABELS[this.mode()]);
  readonly nextLabel = computed(() => LABELS[this.nextMode()]);

  private nextMode() {
    const i = ORDER.indexOf(this.mode());
    return ORDER[(i + 1) % ORDER.length];
  }

  next(): void {
    this.appearance.choose(this.nextMode());
  }
}
