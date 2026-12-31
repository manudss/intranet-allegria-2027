import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { STATUS_PAGE_URL } from '@mej-allegria/shared';

/** Ce que l'API rend sur /api/version, réduit à ce que le pied de page affiche. */
interface DeployedVersion {
  number: string | null;
  sha: string | null;
}

/** « 312 · e45af2fc », ou le seul commit, ou rien : on n'invente jamais un numéro. */
function releaseLabel(value: DeployedVersion): string | null {
  const commit = value.sha ? value.sha.slice(0, 8) : null;
  if (value.number && commit) {
    return `${value.number} · ${commit}`;
  }
  return commit ?? value.number ?? null;
}

/**
 * Pied de page commun de l'intranet : la version servie, l'adresse de contact, l'état
 * public des services et la signature.
 *
 * Il vit hors de la coque pour être posé aussi sur les pages publiques (connexion,
 * version servie), qui n'ont ni menu ni bandeau. La version vient de `/api/version` :
 * si elle n'est pas lisible, la ligne s'affiche sans elle plutôt que d'inventer.
 */
@Component({
  selector: 'app-status-footer',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <footer class="status-footer">
      @if (version(); as label) {
        <span class="status-footer__item">version {{ label }}</span>
      }
      <a class="status-footer__item" [href]="'mailto:' + supportEmail">{{ supportEmail }}</a>
      <a
        class="status-footer__item"
        [href]="statusUrl"
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Statut des services (ouvre un nouvel onglet)"
        >Statut des services</a
      >
      <span class="status-footer__item">made by Manu</span>
    </footer>
  `,
  styles: [
    `
      .status-footer {
        display: flex;
        flex-wrap: wrap;
        justify-content: center;
        gap: 0.25rem 0.75rem;
        padding: 1rem 1.25rem 1.25rem;
        text-align: center;
        font-size: 0.8125rem;
        color: var(--appearance-muted, #6f666f);
      }

      .status-footer__item {
        display: inline-flex;
        align-items: center;
        gap: 0.75rem;
      }

      .status-footer__item + .status-footer__item::before {
        content: '·';
        opacity: 0.6;
      }

      .status-footer a {
        color: inherit;
        text-decoration: underline;
        text-underline-offset: 0.15em;
      }

      .status-footer a:hover,
      .status-footer a:focus-visible {
        color: var(--appearance-text, #241d24);
      }
    `,
  ],
})
export class StatusFooterComponent {
  private readonly http = inject(HttpClient, { optional: true });
  protected readonly statusUrl = STATUS_PAGE_URL;
  protected readonly supportEmail = 'bienvenue@alegria2027.fr';
  protected readonly version = signal<string | null>(null);

  constructor() {
    // Le pied de page vit aussi sur des pages sans API joignable (tests, réseau coupé) :
    // sans client HTTP, ou si la lecture échoue, la ligne reste utile sans la version.
    this.http
      ?.get<DeployedVersion>('/api/version')
      .pipe(takeUntilDestroyed())
      .subscribe({
        next: (value) => this.version.set(releaseLabel(value)),
        error: () => this.version.set(null),
      });
  }
}
