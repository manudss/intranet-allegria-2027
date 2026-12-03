import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { renderMarkdown } from './markdown';

/**
 * Affiche un texte formaté (Markdown allégé sûr) : gras, italique, listes, liens, titres.
 * Le HTML généré provient uniquement de renderMarkdown (entrée échappée, balises en liste blanche).
 */
@Component({
  selector: 'app-rich-text',
  template: `<div class="rt" [class.rt-clamp]="clamp()" [innerHTML]="html()"></div>`,
  styles: `
    :host { display: block; min-width: 0; }
    .rt { overflow-wrap: anywhere; }
    .rt p { margin: 0 0 0.4rem; }
    .rt p:last-child { margin-bottom: 0; }
    .rt h3, .rt h4, .rt h5 { margin: 0.6rem 0 0.25rem; font-weight: 700; }
    .rt h3 { font-size: 1rem; }
    .rt h4 { font-size: 0.95rem; }
    .rt h5 { font-size: 0.9rem; }
    .rt h3:first-child, .rt h4:first-child, .rt h5:first-child { margin-top: 0; }
    .rt ul { margin: 0 0 0.4rem; padding-inline-start: 1.2rem; }
    .rt a { color: var(--tui-text-action, #b3264b); }
    .rt-clamp {
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .rt-clamp :is(h3, h4, h5, ul, p) { margin: 0; display: inline; }
    .rt-clamp :is(h3, h4, h5, ul, p)::after { content: ' '; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RichTextComponent {
  readonly text = input.required<string>();
  /** true : extrait compact sur 2 lignes maximum (cartes). */
  readonly clamp = input(false);
  protected readonly html = computed(() => renderMarkdown(this.text()));
}
