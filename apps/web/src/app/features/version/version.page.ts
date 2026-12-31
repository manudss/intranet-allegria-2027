import { HttpClient } from '@angular/common/http';
import { Component, OnInit, inject, signal } from '@angular/core';
import { AfterViewInit, ElementRef, viewChild } from '@angular/core';
import { STATUS_WIDGET_RESIZER_URL, STATUS_WIDGET_URL } from '@mej-allegria/shared';
import { StatusFooterComponent } from '../../shared/status-footer.component';

/** Ce que l'API rend sur /api/version. */
interface DeployedVersion {
  number: string | null;
  sha: string | null;
  builtAt: string | null;
  deployedAt: string | null;
  slot: string | null;
  environment: string;
}

/** Signature du script iframeResizer de Hetrix, tel qu'il s'expose sur `window`. */
type IframeResize = (options: { log: boolean }, selector: string) => void;

declare global {
  interface Window {
    iFrameResize?: IframeResize;
  }
}

/** Sélecteur du cadre : le widget ne peut apparaître qu'une fois par page. */
const FRAME_SELECTOR = '.htframe';

let resizerLoading: Promise<void> | null = null;

/**
 * Charge le script de redimensionnement du widget, une seule fois par page.
 *
 * Un échec de chargement (réseau coupé, bloqueur) ne casse rien : la promesse se
 * résout et le cadre garde sa hauteur par défaut.
 */
function loadResizer(): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve();
  }
  if (typeof window.iFrameResize === 'function') {
    return Promise.resolve();
  }
  if (resizerLoading) {
    return resizerLoading;
  }
  resizerLoading = new Promise<void>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${STATUS_WIDGET_RESIZER_URL}"]`,
    );
    if (existing) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.type = 'text/javascript';
    script.src = STATUS_WIDGET_RESIZER_URL;
    script.async = true;
    script.addEventListener('load', () => resolve());
    script.addEventListener('error', () => resolve());
    document.head.appendChild(script);
  });
  return resizerLoading;
}

/**
 * Page publique qui dit ce qui tourne : version, date de mise en production et slot servi,
 * puis l'état des services lu chez la surveillance externe (widget HetrixTools).
 *
 * Elle ne lit rien d'autre que `/api/version`, ne demande pas de compte, et n'invente
 * aucune valeur : ce que l'API ne sait pas reste « inconnu » à l'écran.
 */
@Component({
  standalone: true,
  selector: 'app-version-page',
  imports: [StatusFooterComponent],
  template: `
    <main class="version">
      <h1>Version servie</h1>
      @if (error()) {
        <p class="version__error">La version n'a pas pu être lue : {{ error() }}</p>
      } @else if (version(); as v) {
        <dl>
          <dt>Version</dt>
          <dd><code>{{ releaseLabel(v) }}</code></dd>
          <dt>Commit</dt>
          <dd><code>{{ v.sha ?? 'inconnu' }}</code></dd>
          <dt>Mise en production</dt>
          <dd>{{ v.deployedAt ?? 'inconnue' }}</dd>
          <dt>Image construite</dt>
          <dd>{{ v.builtAt ?? 'inconnue' }}</dd>
          <dt>Slot servi</dt>
          <dd>{{ v.slot ?? 'inconnu' }}</dd>
          <dt>Environnement</dt>
          <dd>{{ v.environment }}</dd>
        </dl>
      } @else {
        <p>Lecture en cours…</p>
      }

      <section class="version__status" aria-labelledby="version-status-title">
        <h2 id="version-status-title">État des services</h2>
        <p class="version__status-hint">
          Le statut en direct des applications Alegria, publié par la surveillance externe.
        </p>
        <!-- L'adresse est posée en TypeScript : Angular refuse une chaîne brute en
             contexte d'URL de ressource (iframe src) et exigerait un contournement
             explicite du sanitizer. -->
        <iframe
          #statusFrame
          class="htframe"
          title="État des services Alegria"
          width="100%"
          scrolling="no"
          loading="lazy"
          sandbox="allow-scripts allow-same-origin allow-popups"
        ></iframe>
      </section>

      <app-status-footer />
    </main>
  `,
  styles: [
    `
      .version {
        max-width: 40rem;
        margin: 3rem auto;
        padding: 0 1.5rem;
        font-family: system-ui, sans-serif;
      }
      h1 {
        font-size: 1.4rem;
        margin-bottom: 1.5rem;
      }
      dl {
        display: grid;
        grid-template-columns: max-content 1fr;
        gap: 0.6rem 1.5rem;
      }
      dt {
        font-weight: 600;
      }
      dd {
        margin: 0;
      }
      code {
        word-break: break-all;
      }
      .version__error {
        color: #b00020;
      }
      .version__status {
        margin-top: 2.5rem;
        padding-top: 1.5rem;
        border-top: 1px solid #e4e4ea;
      }
      .version__status h2 {
        font-size: 1.1rem;
        margin: 0 0 0.4rem;
      }
      .version__status-hint {
        margin: 0 0 1rem;
        color: #5c5560;
        font-size: 0.9rem;
      }
      .version__status iframe {
        display: block;
        width: 100%;
        min-height: 14rem;
        border: none;
      }
    `,
  ],
})
export class VersionPage implements OnInit, AfterViewInit {
  /**
   * Le numero incremental d'abord, le commit court ensuite : « 312 · e45af2fc ».
   * Sans numero, on montre le commit court seul plutot qu'un numero invente.
   */
  protected releaseLabel(version: DeployedVersion): string {
    const commit = version.sha ? version.sha.slice(0, 8) : null;
    if (version.number && commit) {
      return `${version.number} · ${commit}`;
    }
    return commit ?? version.number ?? 'inconnue';
  }

  private readonly http = inject(HttpClient);
  private readonly frame = viewChild.required<ElementRef<HTMLIFrameElement>>('statusFrame');
  protected readonly version = signal<DeployedVersion | null>(null);
  protected readonly error = signal<string | null>(null);

  ngAfterViewInit(): void {
    // Le cadre est dans le DOM : on lui donne son adresse, on charge le script de
    // Hetrix, puis on lui demande d'ajuster la hauteur du cadre à son contenu.
    this.frame().nativeElement.setAttribute('src', STATUS_WIDGET_URL);
    void loadResizer().then(() => {
      const resize = window.iFrameResize;
      if (typeof resize === 'function') {
        resize({ log: false }, FRAME_SELECTOR);
      }
    });
  }

  ngOnInit(): void {
    this.http.get<DeployedVersion>('/api/version').subscribe({
      next: (value) => this.version.set(value),
      error: (cause: unknown) => this.error.set(cause instanceof Error ? cause.message : 'erreur réseau'),
    });
  }
}
