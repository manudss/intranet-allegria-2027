import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** Logos officiels des branches (assets de l'impression des badges) : TA, ES, et les deux accolés pour commun / mixte. */
export const BRANCH_LOGOS: Record<string, string[]> = {
  TA: ['/assets/branches/ta.jpg'],
  ES: ['/assets/branches/es.jpg'],
  COMMON: ['/assets/branches/ta.jpg', '/assets/branches/es.jpg'],
  MIXTE: ['/assets/branches/ta.jpg', '/assets/branches/es.jpg'],
};

/** Logo(s) d'une branche. Une valeur sans branche (ex. « Toutes ») n'affiche aucun logo. */
@Component({
  selector: 'app-branch-logos',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@for (logo of logos(); track logo) {<img class="branch-logo" [src]="logo" alt="" />}`,
  styles: `
    :host { display: inline-flex; gap: 0.15rem; align-items: center; vertical-align: middle; }
    .branch-logo { inline-size: 1.1rem; block-size: 1.1rem; border-radius: 50%; object-fit: cover; }
  `,
})
export class BranchLogosComponent {
  readonly track = input<string | null | undefined>(null);
  protected readonly logos = computed(() => BRANCH_LOGOS[this.track() ?? ''] ?? []);
}
