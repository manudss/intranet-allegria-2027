import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { TuiDayRange } from '@taiga-ui/cdk';
import { TuiInputDateRange } from '@taiga-ui/kit';
import { DataTableColumn } from '../../shared/data-table';
import { SelectFieldComponent, SelectOption } from '../../shared/select-field.component';
import { SHARED_IMPORTS } from '../../shared/shared-imports';
import {
  RgpdActor,
  RgpdApiService,
  RgpdAuditAction,
  RgpdDataCategory,
  RgpdEvent,
  RgpdEventSearch,
} from './rgpd-api.service';
import {
  RGPD_ACTION_APPEARANCE,
  RGPD_ACTION_LABELS,
  RGPD_CATEGORY_LABELS,
  rgpdEntityLabel,
  rgpdActorLabel,
  rgpdFormatDateTime,
} from './rgpd.labels';

@Component({
  selector: 'app-rgpd-journal-tab',
  standalone: true,
  imports: [...SHARED_IMPORTS, ...TuiInputDateRange, SelectFieldComponent],
  templateUrl: './rgpd-journal.tab.html',
  styleUrls: ['./rgpd.tab.scss'],
})
export class RgpdJournalTab implements OnInit {
  private readonly api = inject(RgpdApiService);

  readonly actionLabels = RGPD_ACTION_LABELS;
  readonly categoryLabels = RGPD_CATEGORY_LABELS;
  readonly actionOptions = Object.keys(RGPD_ACTION_LABELS) as RgpdAuditAction[];
  readonly categoryOptions = Object.keys(RGPD_CATEGORY_LABELS) as RgpdDataCategory[];

  readonly items = signal<RgpdEvent[]>([]);
  readonly total = signal(0);
  readonly limit = signal(20);
  readonly offset = signal(0);
  readonly loading = signal(true);
  readonly retentionNote = signal<string | null>(null);

  readonly period = signal<TuiDayRange | null>(null);
  readonly userId = signal<number | null>(null);
  readonly actors = signal<RgpdActor[]>([]);
  readonly action = signal<RgpdAuditAction | ''>('');
  readonly category = signal<RgpdDataCategory | ''>('');
  readonly searchText = signal('');

  readonly userOptions = computed<SelectOption<number>[]>(() =>
    this.actors().map((actor) => ({ value: actor.id, label: rgpdActorLabel(actor) })),
  );
  readonly actionSelectOptions: SelectOption<RgpdAuditAction>[] = this.actionOptions.map((value) => ({
    value,
    label: RGPD_ACTION_LABELS[value],
  }));
  readonly categorySelectOptions: SelectOption<RgpdDataCategory>[] = this.categoryOptions.map((value) => ({
    value,
    label: RGPD_CATEGORY_LABELS[value],
  }));

  readonly columns: readonly DataTableColumn<RgpdEvent>[] = [
    {
      key: 'createdAt',
      label: 'Horodatage',
      type: 'date',
      value: (row) => rgpdFormatDateTime(row.createdAt),
      filterValue: (row) => row.createdAt,
      presentation: { type: 'date' },
    },
    {
      key: 'user',
      label: 'Utilisateur',
      type: 'text',
      value: (row) => rgpdActorLabel(row.user),
      presentation: { type: 'icon', icon: () => '@tui.user' },
    },
    {
      key: 'action',
      label: 'Action',
      type: 'list',
      value: (row) => RGPD_ACTION_LABELS[row.action],
      filterValue: (row) => row.action,
      presentation: { type: 'chip', appearance: (row) => RGPD_ACTION_APPEARANCE[row.action] },
    },
    {
      key: 'category',
      label: 'Donnée',
      type: 'list',
      value: (row) => RGPD_CATEGORY_LABELS[row.category],
      filterValue: (row) => row.category,
      presentation: {
        type: 'chip',
        color: (row) => (row.category === 'SANTE' || row.category === 'FAMILLES_ACCUEIL' ? '#fdf1f3' : null),
        textColor: (row) => (row.category === 'SANTE' || row.category === 'FAMILLES_ACCUEIL' ? '#b02240' : null),
      },
    },
    {
      key: 'element',
      label: 'Élément',
      type: 'text',
      value: (row) => this.elementLabel(row),
      filterValue: (row) => row.entityType,
    },
    {
      key: 'detail',
      label: 'Détail',
      type: 'text',
      value: (row) => row.detail ?? '',
    },
  ];

  ngOnInit(): void {
    this.api.listActors().subscribe({
      next: (actors) => this.actors.set(actors),
      error: () => this.actors.set([]),
    });
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.api.searchEvents(this.currentSearch()).subscribe({
      next: (result) => {
        this.items.set(result.items);
        this.total.set(result.total);
        this.retentionNote.set(result.retentionNote);
        this.loading.set(false);
      },
      error: () => {
        this.items.set([]);
        this.total.set(0);
        this.loading.set(false);
      },
    });
  }

  applyFilters(): void {
    this.offset.set(0);
    this.load();
  }

  previousPage(): void {
    this.offset.set(Math.max(0, this.offset() - this.limit()));
    this.load();
  }

  nextPage(): void {
    this.offset.set(this.offset() + this.limit());
    this.load();
  }

  readonly exporting = signal(false);
  readonly exportError = signal(false);

  exportCsv(): void {
    const search = this.currentSearch();
    delete search.limit;
    delete search.offset;
    this.exporting.set(true);
    this.exportError.set(false);
    this.api.exportEvents(search).subscribe({
      next: (blob) => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'journal-rgpd.csv';
        link.click();
        URL.revokeObjectURL(url);
        this.exporting.set(false);
      },
      error: () => {
        this.exportError.set(true);
        this.exporting.set(false);
      },
    });
  }

  elementLabel(event: RgpdEvent): string {
    const label = rgpdEntityLabel(event.entityType);
    return event.entityId !== null ? `${label} #${event.entityId}` : label;
  }

  private currentSearch(): RgpdEventSearch {
    const period = this.period();
    const from = period ? period.from.toLocalNativeDate() : null;
    const to = period ? period.to.toLocalNativeDate() : null;
    to?.setHours(23, 59, 59, 999);
    return {
      limit: this.limit(),
      offset: this.offset(),
      from: from ? from.toISOString() : '',
      to: to ? to.toISOString() : '',
      userId: this.userId() === null ? '' : String(this.userId()),
      action: this.action(),
      category: this.category(),
      q: this.searchText(),
    };
  }
}
