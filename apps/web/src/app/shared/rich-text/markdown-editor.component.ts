import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  input,
  model,
  signal,
  viewChild,
} from '@angular/core';
import { TuiButton, TuiIcon, TuiTextfield } from '@taiga-ui/core';
import { TuiTextarea } from '@taiga-ui/kit';
import { RichTextComponent } from './rich-text.component';

/**
 * Éditeur de texte formaté léger : zone multi-ligne + barre d'outils
 * (gras, italique, liste, titre, lien) et aperçu du rendu.
 * La valeur reste du texte brut (Markdown allégé) — voir renderMarkdown pour le rendu sûr.
 */
@Component({
  selector: 'app-markdown-editor',
  imports: [TuiButton, TuiIcon, TuiTextfield, TuiTextarea, RichTextComponent],
  template: `
    <div class="md">
      <div class="md-toolbar" role="toolbar" aria-label="Mise en forme du texte">
        <button type="button" tuiButton appearance="flat" size="xs" title="Gras" aria-label="Gras"
                (mousedown)="$event.preventDefault()" (click)="wrap('**')"><strong>G</strong></button>
        <button type="button" tuiButton appearance="flat" size="xs" title="Italique" aria-label="Italique"
                (mousedown)="$event.preventDefault()" (click)="wrap('*')"><em>I</em></button>
        <button type="button" tuiButton appearance="flat" size="xs" title="Liste à puces" aria-label="Liste à puces"
                (mousedown)="$event.preventDefault()" (click)="prefixLines('- ')"><tui-icon icon="@tui.list" /></button>
        <button type="button" tuiButton appearance="flat" size="xs" title="Titre" aria-label="Titre"
                (mousedown)="$event.preventDefault()" (click)="prefixLines('### ')"><tui-icon icon="@tui.heading" /></button>
        <button type="button" tuiButton appearance="flat" size="xs" title="Lien" aria-label="Lien"
                (mousedown)="$event.preventDefault()" (click)="insertLink()"><tui-icon icon="@tui.link" /></button>
        <span class="md-spacer"></span>
        <button type="button" tuiButton appearance="flat" size="xs" data-testid="md-preview-toggle"
                (click)="preview.set(!preview())">{{ preview() ? 'Écrire' : 'Aperçu' }}</button>
      </div>
      @if (preview()) {
        <div class="md-preview" data-testid="md-preview"><app-rich-text [text]="value()" /></div>
      } @else {
        <tui-textfield [style.min-height.rem]="rows() * 1.3 + 2">
          <label [for]="inputId()" tuiLabel>{{ label() }}</label
          ><textarea
            #area
            tuiTextarea
            [rows]="rows()"
            [attr.id]="inputId()"
            [value]="value()"
            (input)="onInput($event)"
          ></textarea>
        </tui-textfield>
        <small class="md-hint"
        >Mise en forme : **gras**, *italique*, listes « - », titres « ### », [liens](https://…)</small
        >
      }
    </div>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .md { display: grid; gap: 0.35rem; }
    .md tui-textfield { inline-size: 100%; }
    /* Le bouton « effacer » de Taiga chevauche le début du texte : masqué dans cet éditeur. */
    .md tui-textfield ::ng-deep .t-content { display: none; }
    /* Champ agrandi : le miroir d'auto-dimensionnement de tuiTextarea écrase le libellé
       flottant (largeur 0) ; on le sort du flux flex et on décale le texte sous lui. */
    .md tui-textfield > label[tuiLabel] {
      position: absolute;
      inset-inline-start: 1rem;
      top: 0;
      inline-size: auto;
      z-index: 1;
    }
    .md tui-textfield textarea { padding-top: 1.75rem; }
    .md-toolbar { display: flex; gap: 0.15rem; align-items: center; }
    .md-toolbar button { min-width: 2rem; }
    .md-spacer { flex: 1; }
    .md-hint { color: var(--tui-text-tertiary, #9a8fa0); font-size: 0.75rem; }
    .md-preview {
      border: 1px dashed var(--tui-border-normal, #e3dbe3);
      border-radius: 0.75rem;
      padding: 0.6rem 0.75rem;
      background: var(--tui-background-neutral-1, #faf7fa);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MarkdownEditorComponent {
  readonly value = model<string>('');
  readonly label = input('Description');
  readonly inputId = input('md-editor');
  readonly rows = input(4);

  protected readonly preview = signal(false);
  private readonly area = viewChild<string, ElementRef<HTMLTextAreaElement>>('area', { read: ElementRef });

  protected onInput(event: Event): void {
    this.value.set((event.target as HTMLTextAreaElement).value);
  }

  /** Entoure la sélection (ou insère à la position du curseur) avec un marqueur. */
  protected wrap(marker: string): void {
    const el = this.area()?.nativeElement;
    if (!el) {
      this.value.set(this.value() + marker + marker);
      return;
    }
    const start = el.selectionStart ?? this.value().length;
    const end = el.selectionEnd ?? start;
    const v = this.value();
    const next = v.slice(0, start) + marker + v.slice(start, end) + marker + v.slice(end);
    this.value.set(next);
    this.restore(el, start + marker.length, end + marker.length);
  }

  /** Préfixe chaque ligne de la sélection (liste, titre). */
  protected prefixLines(prefix: string): void {
    const el = this.area()?.nativeElement;
    const v = this.value();
    if (!el) {
      this.value.set((v ? v + '\n' : '') + prefix);
      return;
    }
    const start = el.selectionStart ?? v.length;
    const end = el.selectionEnd ?? start;
    const lineStart = v.lastIndexOf('\n', start - 1) + 1;
    const block = v.slice(lineStart, end);
    const prefixed = block
      .split('\n')
      .map((l) => (l.startsWith(prefix) ? l.slice(prefix.length) : prefix + l))
      .join('\n');
    this.value.set(v.slice(0, lineStart) + prefixed + v.slice(end));
    this.restore(el, lineStart, lineStart + prefixed.length);
  }

  /** Insère un lien Markdown autour de la sélection ou un squelette à compléter. */
  protected insertLink(): void {
    const el = this.area()?.nativeElement;
    const v = this.value();
    const start = el?.selectionStart ?? v.length;
    const end = el?.selectionEnd ?? start;
    const sel = v.slice(start, end) || 'texte du lien';
    const snippet = `[${sel}](https://)`;
    this.value.set(v.slice(0, start) + snippet + v.slice(end));
    if (el) this.restore(el, start + sel.length + 3, start + sel.length + 3 + 8);
  }

  private restore(el: HTMLTextAreaElement, start: number, end: number): void {
    setTimeout(() => {
      el.focus();
      el.setSelectionRange(start, end);
    });
  }
}
