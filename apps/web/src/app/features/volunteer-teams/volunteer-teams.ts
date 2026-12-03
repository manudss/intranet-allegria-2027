import { ConfirmDialogService } from '../../shared/confirm-dialog.service';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { form, required, submit } from '@angular/forms/signals';
import { finalize } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { VolunteerTeam, VolunteerTeamPayload, VolunteerTeamType } from '../../models/models';
import {
  VolunteerTeamsApiService,
  VolunteerTeamTypesApiService,
} from '../../services/api.services';
import { SelectFieldComponent, SelectOption } from '../../shared/select-field.component';
import { SHARED_IMPORTS } from '../../shared/shared-imports';
import { DataTableColumn } from '../../shared/data-table';
import { MarkdownEditorComponent } from '../../shared/rich-text/markdown-editor.component';
import { RichTextComponent } from '../../shared/rich-text/rich-text.component';

function formatDateTime(datetimeStr: string | undefined): string {
  if (!datetimeStr) return '—';
  const date = new Date(datetimeStr);
  if (isNaN(date.getTime())) return '—';
  return (
    date.toLocaleDateString('fr-FR', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }) +
    ' ' +
    date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
  );
}

const blank = (): VolunteerTeamPayload => ({
  name: '',
  code: '',
  description: '',
  isActive: true,
  typeId: null,
});

const NO_TYPE = 0;

@Component({
  selector: 'app-volunteer-teams',
  standalone: true,
  imports: [RichTextComponent, MarkdownEditorComponent, ...SHARED_IMPORTS, SelectFieldComponent],
  templateUrl: './volunteer-teams.html',
  styleUrls: ['../../shared/crud.scss'],
})
export class VolunteerTeamsPage implements OnInit {
  protected readonly tableColumns: readonly DataTableColumn<VolunteerTeam>[] = [
    {
      key: 'name',
      label: 'Équipe',
      type: 'text',
      value: (team) => team.name,
      presentation: { type: 'icon', icon: () => '@tui.users' },
      size: 'large',
    },
    {
      key: 'code',
      label: 'Code',
      type: 'list',
      value: (team) => team.code,
      presentation: { type: 'chip', autoColor: true, icon: () => '@tui.hash' },
      size: 'xsmall',
    },
    {
      key: 'type',
      label: 'Type',
      type: 'list',
      value: (team) => team.type?.label ?? '—',
      presentation: { type: 'chip', autoColor: true, icon: () => '@tui.tag' },
      size: 'medium',
    },
    {
      key: 'isActive',
      label: 'Actif',
      type: 'list',
      value: (team) => team.isActive,
      presentation: { type: 'boolean' },
      size: 'xsmall',
    },
    {
      key: 'description',
      label: 'Description',
      type: 'text',
      value: (team) => team.description || '—',
      hidden: true,
      presentation: { type: 'icon', icon: () => '@tui.note' },
      size: 'xlarge',
    },
    {
      key: 'memberships',
      label: 'Membres',
      type: 'text',
      value: (team) =>
        team.memberships
          ? team.memberships
              .map((m) => `${m.volunteer.lastName} ${m.volunteer.firstName}`)
              .join(', ')
          : '—',
      hidden: true,
      presentation: {
        type: 'chips',
        autoColor: true,
        values: (team) =>
          team.memberships?.map((m) => `${m.volunteer.lastName} ${m.volunteer.firstName}`) || [],
      },
      size: 'xlarge',
    },
    {
      key: 'createdAt',
      label: 'Créé le',
      type: 'date',
      value: (team) => formatDateTime(team.createdAt),
      filterValue: (team) => team.createdAt,
      hidden: true,
      presentation: { type: 'date' },
      size: 'large',
    },
    {
      key: 'updatedAt',
      label: 'Modifié le',
      type: 'date',
      value: (team) => formatDateTime(team.updatedAt),
      filterValue: (team) => team.updatedAt,
      hidden: true,
      presentation: { type: 'date' },
      size: 'large',
    },
  ];

  private readonly api = inject(VolunteerTeamsApiService);
  private readonly typesApi = inject(VolunteerTeamTypesApiService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly auth = inject(AuthService);

  items = signal<VolunteerTeam[]>([]);
  types = signal<VolunteerTeamType[]>([]);
  typesOpened = signal(false);
  typeError = signal<string | null>(null);
  newTypeLabel = signal('');
  editingTypeId = signal<number | null>(null);
  editingTypeLabel = signal('');
  readonly isAdmin = computed(() => this.auth.hasAnyRole(['ADMIN']));
  readonly typeOptions = computed<SelectOption<number>[]>(() => [
    { value: NO_TYPE, label: 'Sans type' },
    ...this.types()
      .filter((type) => type.isActive || type.id === this.model().typeId)
      .map((type) => ({ value: type.id, label: type.label })),
  ]);
  query = signal('');
  loading = signal(true);
  opened = signal(false);
  mode = signal<'detail' | 'create' | 'edit'>('detail');
  selected = signal<VolunteerTeam | null>(null);
  model = signal<VolunteerTeamPayload>(blank());
  setDescription(value: string): void {
    this.model.update((m) => ({ ...m, description: value }));
  }
  teamForm = form(this.model, (p) => {
    required(p.name);
    required(p.code);
  });

  readonly canWrite = computed(() => this.auth.hasAnyRole(['ADMIN', 'COORDINATOR']));

  filtered = computed(() => {
    const q = this.query().toLowerCase();
    return this.items().filter((team) =>
      `${team.name} ${team.code} ${team.description ?? ''}`.toLowerCase().includes(q),
    );
  });

  ngOnInit(): void {
    this.api
      .list()
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe((items) => this.items.set(items));
    this.loadTypes();
  }

  private loadTypes(): void {
    this.typesApi.list().subscribe((types) => this.types.set(types));
  }

  setType(id: number): void {
    this.model.update((m) => ({ ...m, typeId: id === NO_TYPE ? null : id }));
  }

  addType(): void {
    const label = this.newTypeLabel().trim();
    if (!label) return;
    const sortOrder = Math.max(0, ...this.types().map((t) => t.sortOrder)) + 10;
    this.typesApi
      .create({ code: label, label, description: null, sortOrder, isActive: true })
      .subscribe({
        next: () => {
          this.newTypeLabel.set('');
          this.typeError.set(null);
          this.loadTypes();
        },
        error: (e) => this.typeError.set(e?.error?.message ?? 'Création impossible.'),
      });
  }

  startRenameType(type: VolunteerTeamType): void {
    this.editingTypeId.set(type.id);
    this.editingTypeLabel.set(type.label);
    this.typeError.set(null);
  }

  cancelRenameType(): void {
    this.editingTypeId.set(null);
  }

  /** Renomme (libellé seulement) : le code et les rattachements des équipes ne changent pas. */
  saveRenameType(type: VolunteerTeamType): void {
    const label = this.editingTypeLabel().trim();
    if (!label) {
      this.typeError.set('Le nom du type est obligatoire.');
      return;
    }
    this.typesApi.update(type.id, { label }).subscribe({
      next: () => {
        this.editingTypeId.set(null);
        this.typeError.set(null);
        this.loadTypes();
        this.api.list().subscribe((items) => this.items.set(items));
      },
      error: (e) => this.typeError.set(e?.error?.message ?? 'Renommage impossible.'),
    });
  }

  toggleType(type: VolunteerTeamType): void {
    this.typesApi.update(type.id, { isActive: !type.isActive }).subscribe(() => this.loadTypes());
  }

  removeType(type: VolunteerTeamType): void {
    this.confirmDialog.askDelete(type.label).subscribe((ok) => {
      if (!ok) return;
      this.typesApi.delete(type.id).subscribe(() => {
        this.loadTypes();
        this.api.list().subscribe((items) => this.items.set(items));
      });
    });
  }

  open(team: VolunteerTeam): void {
    this.selected.set(team);
    this.mode.set('detail');
    this.opened.set(true);
  }

  create(): void {
    this.model.set(blank());
    this.selected.set(null);
    this.mode.set('create');
    this.opened.set(true);
  }

  edit(): void {
    const team = this.requireSelectedTeam();
    this.model.set({
      name: team.name,
      code: team.code,
      description: team.description ?? '',
      isActive: team.isActive,
      typeId: team.typeId ?? null,
    });
    this.mode.set('edit');
  }

  save(): void {
    submit(this.teamForm, async () => {
      const request =
        this.mode() === 'create'
          ? this.api.create(this.model())
          : this.api.update(this.requireSelectedTeam().id, this.model());

      request.subscribe((team) => {
        this.items.update((items) =>
          this.mode() === 'create'
            ? [...items, team]
            : items.map((item) => (item.id === team.id ? team : item)),
        );
        this.open(team);
      });
    });
  }

  remove(): void {
    const team = this.requireSelectedTeam();

    this.confirmDialog.askDelete(team.name).subscribe((ok) => {
      if (!ok) return;
      this.api.delete(team.id).subscribe(() => {
        this.items.update((items) => items.filter((item) => item.id !== team.id));
        this.opened.set(false);
      });
    });
  }

  private requireSelectedTeam(): VolunteerTeam {
    const team = this.selected();

    if (!team) {
      throw new Error('No volunteer team selected');
    }

    return team;
  }
}
