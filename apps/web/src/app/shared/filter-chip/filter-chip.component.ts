import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { autoColor } from '../auto-color';

/**
 * Puce de filtre partagée, à états : sélectionnée = teinte + coche,
 * désélectionnée = neutre estompée. Toutes les couleurs viennent des jetons de
 * thème (clair/sombre, libs/appearance) ; la teinte de l'état sélectionné est
 * dérivée automatiquement de la valeur (colorKey) ou fournie (color).
 *
 * Usage :
 *   <app-filter-chip [selected]="actif" colorKey="En cours" (toggle)="...">En cours</app-filter-chip>
 */
@Component({
  selector: 'app-filter-chip',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button
      type="button"
      class="filter-chip"
      [class.off]="!selected()"
      [style.--chip-color]="resolvedColor()"
      [attr.aria-pressed]="selected()"
      (click)="toggled.emit()"
    >
      <ng-content />
    </button>
  `,
  styles: [
    `
      /* color-mix sur les jetons de thème : contraste assuré en clair comme en sombre. */
      .filter-chip {
        display: inline-flex;
        align-items: center;
        gap: 0.3rem;
        border: 1px solid
          color-mix(in srgb, var(--chip-color, var(--tui-border-normal, #9b8395)) 55%, transparent);
        background: color-mix(
          in srgb,
          var(--chip-color, var(--tui-background-neutral-1, transparent)) 15%,
          var(--tui-background-base, #fff)
        );
        border-radius: 999px;
        padding: 0.25rem 0.8rem;
        font: inherit;
        font-size: 0.85rem;
        font-weight: 600;
        cursor: pointer;
        color: color-mix(
          in srgb,
          var(--chip-color, var(--tui-text-primary, currentcolor)) 50%,
          var(--tui-text-primary, currentcolor)
        );
      }

      .filter-chip::before {
        content: '✓';
        font-size: 0.8em;
        font-weight: 800;
      }

      .filter-chip.off {
        background: var(--tui-background-base, #fff);
        border-color: var(--tui-border-normal, rgba(0, 0, 0, 0.12));
        color: var(--tui-text-tertiary, #9a8fa0);
        font-weight: 400;
        opacity: 0.8;
      }

      .filter-chip.off::before {
        content: none;
      }
    `,
  ],
})
export class FilterChipComponent {
  /** État sélectionné (puce active). */
  readonly selected = input(true);
  /** Teinte explicite de l'état sélectionné (prioritaire sur colorKey). */
  readonly color = input<string | null>(null);
  /** Valeur dont la teinte est dérivée automatiquement (statut, commission...). */
  readonly colorKey = input<string | number | null>(null);
  readonly toggled = output<void>();

  protected readonly resolvedColor = computed(() => {
    const explicit = this.color();
    if (explicit) return explicit;
    const key = this.colorKey();
    return key === null || key === undefined ? null : autoColor(String(key)).base;
  });
}
