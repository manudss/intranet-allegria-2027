import { Component, ElementRef, OnDestroy, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import type { PDFDocumentProxy } from 'pdfjs-dist';

/** Types de pièces que l'on sait afficher dans la page. Tout le reste reste en téléchargement. */
export function previewKind(mime: string): 'pdf' | 'image' | 'none' {
  if (mime === 'application/pdf') return 'pdf';
  if (mime === 'image/png' || mime === 'image/jpeg') return 'image';
  return 'none';
}

/**
 * Aperçu d'une pièce, comme dans l'espace famille : le PDF est dessiné page par page, l'image est affichée
 * telle quelle. Rien n'est envoyé ailleurs : le fichier est lu une fois et reste dans le navigateur.
 */
@Component({
  selector: 'app-document-viewer',
  template: `
    <section class="viewer" aria-label="Aperçu de la pièce" [attr.aria-busy]="loading()">
      <header>
        <strong>{{ name() }}</strong>
        @if (kind() === 'pdf' && count() > 1) {
          <span class="pager">
            <button type="button" (click)="go(page() - 1)" [disabled]="page() <= 1">‹</button>
            Page {{ page() }} sur {{ count() }}
            <button type="button" (click)="go(page() + 1)" [disabled]="page() >= count()">›</button>
          </span>
        }
        @if (kind() !== 'none') {
          <button type="button" (click)="zoom.set(zoom() === 1 ? 1.7 : 1)">{{ zoom() === 1 ? 'Agrandir' : 'Réduire' }}</button>
        }
      </header>
      <div class="paper" [class.wide]="zoom() > 1">
        @if (error()) {
          <p role="alert">{{ error() }}</p>
        } @else if (kind() === 'none') {
          <p class="muted">Ce type de fichier ne peut pas être affiché. Utilisez « Télécharger ».</p>
        } @else if (loading()) {
          <p class="muted" role="status">Chargement de l'aperçu…</p>
        }
        @if (kind() === 'image' && imageUrl()) {
          <img [src]="imageUrl()" [alt]="'Pièce : ' + name()" [style.width.%]="zoom() * 100" />
        }
        <canvas #canvas [hidden]="kind() !== 'pdf' || !!error()" [style.width.%]="zoom() * 100" aria-label="Page de la pièce"></canvas>
      </div>
    </section>
  `,
  styles: [
    `
      :host { display: block; min-width: 0; }
      .viewer { border: 1px solid var(--tui-border-normal, #ddd); border-radius: 12px; overflow: hidden; background: var(--tui-background-base, #fff); }
      header { display: flex; flex-wrap: wrap; gap: 0.6rem; align-items: center; justify-content: space-between; padding: 0.5rem 0.8rem; background: var(--tui-background-neutral-1, #f3eff5); }
      header button { border: 1px solid var(--tui-border-normal, #ccc); background: var(--tui-background-base, #fff); color: inherit; border-radius: 8px; padding: 0.2rem 0.7rem; font: inherit; cursor: pointer; }
      .pager { display: inline-flex; gap: 0.5rem; align-items: center; }
      .paper { max-height: 28rem; overflow: auto; padding: 0.8rem; background: #8a8590; display: grid; justify-items: center; align-content: start; }
      .paper p { color: #fff; margin: 0.5rem; }
      img, canvas { max-width: none; background: #fff; box-shadow: 0 2px 10px #0006; }
      .paper:not(.wide) img, .paper:not(.wide) canvas { max-width: 100%; }
      .muted { font-size: 0.9rem; }
    `,
  ],
})
export class DocumentViewer implements OnDestroy {
  private http = inject(HttpClient);
  /** Adresse du fichier (API staff) et ses informations. */
  readonly url = input.required<string>();
  readonly name = input('Pièce');
  readonly mime = input('application/pdf');
  protected readonly kind = () => previewKind(this.mime());
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly imageUrl = signal('');
  protected readonly zoom = signal(1);
  protected readonly page = signal(1);
  protected readonly count = signal(0);
  private readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('canvas');
  private doc?: PDFDocumentProxy;
  private generation = 0;
  constructor() {
    effect(() => {
      const url = this.url();
      const kind = this.kind();
      untracked(() => void this.load(url, kind));
    });
    effect(() => {
      this.zoom();
      this.page();
      untracked(() => void this.draw());
    });
  }
  ngOnDestroy() {
    this.generation++;
    this.release();
  }
  private release() {
    if (this.imageUrl()) URL.revokeObjectURL(this.imageUrl());
    this.imageUrl.set('');
    void this.doc?.destroy();
    this.doc = undefined;
  }
  private async load(url: string, kind: 'pdf' | 'image' | 'none') {
    const g = ++this.generation;
    this.release();
    this.error.set('');
    this.page.set(1);
    this.count.set(0);
    if (kind === 'none') return;
    this.loading.set(true);
    try {
      const blob = await firstValueFrom(this.http.get(url, { responseType: 'blob' }));
      if (g !== this.generation) return;
      if (kind === 'image') this.imageUrl.set(URL.createObjectURL(blob));
      else {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = new URL('assets/pdfjs/pdf.worker.min.mjs', document.baseURI).toString();
        const doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
        if (g !== this.generation) return void doc.destroy();
        this.doc = doc;
        this.count.set(doc.numPages);
        await this.draw();
      }
    } catch {
      if (g === this.generation) this.error.set('Aperçu indisponible. Vous pouvez encore télécharger la pièce.');
    } finally {
      if (g === this.generation) this.loading.set(false);
    }
  }
  protected go(p: number) {
    this.page.set(Math.min(Math.max(p, 1), Math.max(this.count(), 1)));
  }
  private async draw() {
    const doc = this.doc;
    const el = this.canvas()?.nativeElement;
    if (!doc || !el) return;
    const g = this.generation;
    const pg = await doc.getPage(Math.min(this.page(), doc.numPages));
    if (g !== this.generation) return;
    const viewport = pg.getViewport({ scale: 1.6 * Math.max(this.zoom(), 1) });
    el.width = viewport.width;
    el.height = viewport.height;
    await pg.render({ canvas: el, canvasContext: el.getContext('2d') as CanvasRenderingContext2D, viewport }).promise;
  }
}
