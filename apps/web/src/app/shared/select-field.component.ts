import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { NgTemplateOutlet } from '@angular/common';
import { TuiFilterByInputPipe, TuiLabel, TuiInput } from '@taiga-ui/core';
import { TuiChevron, TuiComboBox, TuiDataListWrapper, TuiSelect } from '@taiga-ui/kit';

export interface SelectOption<T> {
  value: T;
  label: string;
  /** Logos affichés devant le libellé (ex. branche TA / ES, les deux pour commun / mixte). */
  logos?: readonly string[];
}

let nextId = 0;

/**
 * Liste déroulante au format Taiga UI (tui-textfield + tuiSelect + tui-data-list-wrapper),
 * cf. https://taiga-ui.dev/components/select. Remplace les <select> natifs.
 */
@Component({
  selector: 'app-select-field',
  imports: [FormsModule, NgTemplateOutlet, TuiLabel, ...TuiInput, TuiChevron, TuiSelect, TuiComboBox, TuiDataListWrapper, TuiFilterByInputPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<div class="row">@if (selectedLogos().length) {<span class="logos" aria-hidden="true">@for (l of selectedLogos(); track l) {<img class="logo" [src]="l" alt="" />}</span>}<tui-textfield tuiChevron [stringify]="stringify()" [iconStart]="icon()">
    <label tuiLabel [attr.for]="inputId">{{ label() }}</label>
    @if (searchable()) {
    <input
      tuiComboBox
      [strict]="true"
      [id]="inputId"
      [attr.aria-label]="label()"
      [attr.data-testid]="testId()"
      [placeholder]="placeholder()"
      [disabled]="disabled()"
      [style.padding-inline-start.px]="padStart()"
      [ngModel]="value()"
      [ngModelOptions]="{ standalone: true }"
      (ngModelChange)="valueChange.emit($event)"
    />
    <tui-data-list-wrapper *tuiDropdown [items]="values() | tuiFilterByInput" [itemContent]="item" />
    } @else {
    <input
      tuiSelect
      [id]="inputId"
      [attr.aria-label]="label()"
      [attr.data-testid]="testId()"
      [placeholder]="placeholder()"
      [disabled]="disabled()"
      [style.padding-inline-start.px]="padStart()"
      [ngModel]="value()"
      [ngModelOptions]="{ standalone: true }"
      (ngModelChange)="valueChange.emit($event)"
    />
    <tui-data-list-wrapper *tuiDropdown [items]="values()" [itemContent]="item" />
    }
  </tui-textfield></div>
  <ng-template #item let-value>
    <span class="opt">@for (l of logosOf(value); track l) {<img class="logo" [src]="l" alt="" />}{{ labelOf(value) }}</span>
  </ng-template>`,
  styles: `
    .row { position: relative; }
    /* Logos dans le champ, devant la valeur choisie (pas à côté : le champ garde la largeur des autres). */
    .logos { position: absolute; inset-inline-start: 0.75rem; inset-block-end: 0.55rem; z-index: 1; pointer-events: none; }
    .logos, .opt { display: inline-flex; align-items: center; gap: 0.25rem; }
    .logo { inline-size: 1.25rem; block-size: 1.25rem; border-radius: 50%; object-fit: cover; }
    :host {
      display: block;
      min-inline-size: 12rem;
    }

    /* Taiga 5.16 ne fait flotter le libellé que pour un <label> placé APRÈS le champ
       (sélecteur ~) ; notre libellé est avant. On reproduit le flottement dès que le
       champ a une valeur ou le focus, sinon le libellé chevauche la valeur. */
    :host tui-textfield:has(input:not(:placeholder-shown)) label[tuiLabel],
    :host tui-textfield:focus-within label[tuiLabel] {
      font: var(--t-label-font);
      transform: translateY(calc(var(--t-label-y) - var(--tui-font-offset) / 2));
    }
  `,
})
export class SelectFieldComponent<T> {
  readonly label = input.required<string>();
  readonly options = input.required<readonly SelectOption<T>[]>();
  readonly value = input<T | null>(null);
  readonly placeholder = input('');
  readonly icon = input('');
  readonly testId = input<string | null>(null);
  readonly disabled = input(false);
  /** Champ à saisie : la liste se filtre au fil de la frappe (longues listes). */
  readonly searchable = input(false);
  readonly valueChange = output<T | null>();
  protected readonly inputId = `app-select-field-${nextId++}`;
  protected readonly values = computed(() => this.options().map((o) => o.value));
  protected readonly padStart = computed(() => { const n = this.selectedLogos().length; return n ? n * 22 + 20 : null; });
  protected readonly selectedLogos = computed(() => this.options().find((o) => o.value === this.value())?.logos ?? []);
  protected logosOf(v: T | null): readonly string[] { return this.options().find((o) => o.value === v)?.logos ?? []; }
  protected labelOf(v: T | null): string { return this.options().find((o) => o.value === v)?.label ?? ''; }
  protected readonly stringify = computed(() => {
    const options = this.options();
    return (v: T | null): string => options.find((o) => o.value === v)?.label ?? '';
  });
}
