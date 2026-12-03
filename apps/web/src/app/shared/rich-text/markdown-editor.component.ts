import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  effect,
  input,
  model,
  signal,
  viewChild,
} from '@angular/core';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { htmlToMarkdown } from './html-to-markdown';
import { renderMarkdown } from './markdown';

/**
 * Éditeur de texte formaté en WYSIWYG : le texte s'affiche déjà mis en forme et se modifie
 * directement (barre d'outils : gras, italique, liste, titre, lien).
 *
 * API stable, indépendante de l'implémentation : `value` (texte brut, Markdown allégé),
 * `label`, `inputId`, `rows` (hauteur minimale). Le stockage reste du Markdown : le même texte
 * est lu par `app-rich-text` / `renderMarkdown`. L'éditeur interne (zone contenteditable maison)
 * pourra être remplacé sans toucher aux pages.
 */
@Component({
  selector: 'app-markdown-editor',
  imports: [TuiButton, TuiIcon],
  template: `
    <div class="md">
      <span class="md-label" [attr.id]="inputId() + '-label'">{{ label() }}</span>
      <div class="md-toolbar" role="toolbar" aria-label="Mise en forme du texte">
        <button type="button" tuiButton appearance="flat" size="xs" title="Gras (Ctrl+B)" aria-label="Gras"
                (mousedown)="$event.preventDefault()" (click)="exec('bold')"><strong>G</strong></button>
        <button type="button" tuiButton appearance="flat" size="xs" title="Italique (Ctrl+I)" aria-label="Italique"
                (mousedown)="$event.preventDefault()" (click)="exec('italic')"><em>I</em></button>
        <button type="button" tuiButton appearance="flat" size="xs" title="Liste à puces" aria-label="Liste à puces"
                (mousedown)="$event.preventDefault()" (click)="exec('insertUnorderedList')"><tui-icon icon="@tui.list" /></button>
        <button type="button" tuiButton appearance="flat" size="xs" title="Titre" aria-label="Titre"
                (mousedown)="$event.preventDefault()" (click)="toggleHeading()"><tui-icon icon="@tui.heading" /></button>
        <button type="button" tuiButton appearance="flat" size="xs" title="Lien" aria-label="Lien"
                (mousedown)="$event.preventDefault(); saveSelection()" (click)="openLink()"><tui-icon icon="@tui.link" /></button>
      </div>
      @if (linkOpen()) {
        <div class="md-link" role="group" aria-label="Ajouter un lien">
          <input
            class="md-link-input"
            type="url"
            placeholder="https://…"
            aria-label="Adresse du lien"
            [value]="linkUrl()"
            (input)="linkUrl.set($any($event.target).value)"
            (keydown.enter)="$event.preventDefault(); applyLink()"
            (keydown.escape)="closeLink()"
          />
          <button type="button" tuiButton size="xs" appearance="primary" (click)="applyLink()">Ajouter</button>
          <button type="button" tuiButton size="xs" appearance="flat" (click)="closeLink()">Annuler</button>
        </div>
      }
      <div
        #ed
        class="md-editable"
        contenteditable="true"
        role="textbox"
        aria-multiline="true"
        data-testid="md-editable"
        [attr.id]="inputId()"
        [attr.aria-labelledby]="inputId() + '-label'"
        [style.min-block-size.em]="(rows() + 2) * 1.5"
        (input)="onInput()"
        (focus)="onFocus()"
        (paste)="onPaste($event)"
      ></div>
      <small class="md-hint">Ctrl+B gras, Ctrl+I italique. Le texte est enregistré en Markdown simple.</small>
    </div>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .md { display: grid; gap: 0.35rem; }
    .md-label { font-size: 0.85rem; color: var(--tui-text-secondary, #6b6070); }
    .md-toolbar { display: flex; gap: 0.15rem; align-items: center; }
    .md-toolbar button { min-width: 2rem; }
    .md-link { display: flex; gap: 0.35rem; align-items: center; flex-wrap: wrap; }
    .md-link-input {
      flex: 1 1 14rem;
      min-inline-size: 0;
      border: 1px solid var(--tui-border-normal, #e3dbe3);
      border-radius: 0.5rem;
      padding: 0.35rem 0.6rem;
      font: inherit;
      background: var(--tui-background-base, #fff);
      color: inherit;
    }
    .md-editable {
      box-sizing: border-box;
      inline-size: 100%;
      max-block-size: 70vh;
      overflow: auto;
      resize: vertical;
      padding: 0.6rem 0.85rem;
      line-height: 1.5;
      border: 1px solid var(--tui-border-normal, #e3dbe3);
      border-radius: 0.75rem;
      background: var(--tui-background-base, #fff);
      color: inherit;
      overflow-wrap: anywhere;
      outline: none;
    }
    .md-editable:focus { border-color: var(--tui-border-focus, #d52f57); box-shadow: 0 0 0 1px var(--tui-border-focus, #d52f57); }
    .md-editable ::ng-deep p { margin: 0 0 0.5rem; }
    .md-editable ::ng-deep p:last-child { margin-bottom: 0; }
    .md-editable ::ng-deep h3, .md-editable ::ng-deep h4, .md-editable ::ng-deep h5 { margin: 0.6rem 0 0.25rem; font-weight: 700; }
    .md-editable ::ng-deep h3 { font-size: 1.1rem; }
    .md-editable ::ng-deep h4 { font-size: 1rem; }
    .md-editable ::ng-deep h5 { font-size: 0.95rem; }
    .md-editable ::ng-deep ul { margin: 0 0 0.5rem; padding-inline-start: 1.3rem; }
    .md-editable ::ng-deep a { color: var(--tui-text-action, #b3264b); text-decoration: underline; }
    .md-hint { color: var(--tui-text-tertiary, #9a8fa0); font-size: 0.75rem; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MarkdownEditorComponent {
  readonly value = model<string>('');
  readonly label = input('Description');
  readonly inputId = input('md-editor');
  /** Hauteur minimale confortable, en lignes de texte (la zone reste redimensionnable). */
  readonly rows = input(4);

  protected readonly linkOpen = signal(false);
  protected readonly linkUrl = signal('https://');

  private readonly editable = viewChild<ElementRef<HTMLDivElement>>('ed');
  /** Dernier Markdown produit par la saisie : évite de réécrire le DOM (et de perdre le curseur). */
  private lastEmitted: string | null = null;
  private savedRange: Range | null = null;
  private separatorSet = false;

  constructor() {
    effect(() => {
      const el = this.editable()?.nativeElement;
      const v = this.value() ?? '';
      if (!el || v === this.lastEmitted) return;
      el.innerHTML = renderMarkdown(v); // HTML issu de renderMarkdown : échappé, balises en liste blanche
      this.lastEmitted = v;
    });
  }

  protected onFocus(): void {
    if (this.separatorSet) return;
    this.separatorSet = true;
    try {
      document.execCommand('defaultParagraphSeparator', false, 'p');
    } catch {
      /* navigateur sans execCommand : l'édition de base reste possible */
    }
  }

  protected onInput(): void {
    const el = this.editable()?.nativeElement;
    if (!el) return;
    const md = htmlToMarkdown(el);
    this.lastEmitted = md;
    this.value.set(md);
  }

  /** Colle du texte brut ; le Markdown collé est rendu (HTML sûr), jamais le HTML copié ailleurs. */
  protected onPaste(event: ClipboardEvent): void {
    event.preventDefault();
    const text = event.clipboardData?.getData('text/plain') ?? '';
    if (!text) return;
    this.run(() => document.execCommand('insertHTML', false, renderMarkdown(text)));
  }

  protected exec(command: 'bold' | 'italic' | 'insertUnorderedList'): void {
    this.focusEditable();
    this.run(() => document.execCommand(command));
  }

  protected toggleHeading(): void {
    this.focusEditable();
    const anchor = window.getSelection()?.anchorNode;
    const inHeading = this.closestTag(anchor, 'H5');
    this.run(() => document.execCommand('formatBlock', false, inHeading ? 'p' : 'h5'));
  }

  protected saveSelection(): void {
    const sel = window.getSelection();
    const el = this.editable()?.nativeElement;
    if (sel && sel.rangeCount && el?.contains(sel.anchorNode)) this.savedRange = sel.getRangeAt(0).cloneRange();
  }

  protected openLink(): void {
    this.linkUrl.set('https://');
    this.linkOpen.set(true);
  }

  protected closeLink(): void {
    this.linkOpen.set(false);
    this.focusEditable();
  }

  protected applyLink(): void {
    let url = this.linkUrl().trim();
    if (url && !/^[a-z][a-z0-9+.-]*:/i.test(url)) url = `https://${url}`;
    this.linkOpen.set(false);
    this.focusEditable();
    if (!/^(https?:\/\/|mailto:)/i.test(url) || url === 'https://') return;
    const sel = window.getSelection();
    if (this.savedRange && sel) {
      sel.removeAllRanges();
      sel.addRange(this.savedRange);
    }
    const collapsed = !sel || sel.isCollapsed;
    this.run(() => {
      if (collapsed) {
        const safe = url.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
        document.execCommand('insertHTML', false, `<a href="${safe}">${safe}</a>`);
      } else {
        document.execCommand('createLink', false, url);
      }
    });
  }

  private run(action: () => void): void {
    try {
      action();
    } catch {
      /* navigateur sans execCommand */
    }
    this.onInput();
  }

  private focusEditable(): void {
    this.editable()?.nativeElement.focus();
  }

  private closestTag(node: Node | null | undefined, tag: string): boolean {
    const root = this.editable()?.nativeElement;
    for (let n: Node | null | undefined = node; n && n !== root; n = n.parentNode) {
      if (n.nodeType === Node.ELEMENT_NODE && (n as Element).tagName === tag) return true;
    }
    return false;
  }
}
