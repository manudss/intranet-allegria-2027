import { PlaceCardComponent } from '../../shared/place-select/place-card.component';
import { PlaceSelectComponent, PlaceSelection } from '../../shared/place-select/place-select.component';
import { MarkdownEditorComponent } from '../../shared/rich-text/markdown-editor.component';
import { RichTextComponent } from '../../shared/rich-text/rich-text.component';
import { ConfirmDialogService } from '../../shared/confirm-dialog.service';
import { withLocationConfirm } from '../../shared/location-confirm';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { form, required, submit } from '@angular/forms/signals';
import { catchError, finalize, of, type Observable } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import {
  VolunteerMission,
  VolunteerMissionPayload,
  VolunteerMissionStatus,
  Volunteer,
  VolunteerShift,
  VolunteerShiftAssignment,
  VolunteerShiftAssignmentPayload,
  VolunteerShiftAssignmentStatus,
  VolunteerShiftPayload,
  VolunteerShiftStatus,
  VolunteerSkillType,
  VolunteerTeam,
} from '../../models/models';
import {
  MySpaceApiService,
  VolunteerMissionsApiService,
  VolunteerShiftAssignmentsApiService,
  VolunteerTeamsApiService,
} from '../../services/api.services';
import { DataTableColumn } from '../../shared/data-table';
import { ALLEGRIA_2027_EVENT_DATES } from '../../shared/event-date-selector/event-date.config';
import { EventDateSelectorComponent } from '../../shared/event-date-selector/event-date-selector.component';
import { FilterChipComponent } from '../../shared/filter-chip/filter-chip.component';
import { SHARED_IMPORTS } from '../../shared/shared-imports';
import { TuiAutoColorPipe, TuiAvatar, TuiAvatarStack, TuiDataListWrapper, TuiInputChip, TuiMultiSelect, TuiSelect } from "@taiga-ui/kit";
import { TuiDataList, TuiDialogService, TuiDropdown, TuiSelectLike } from "@taiga-ui/core";
import { PolymorpheusComponent } from '@taiga-ui/polymorpheus';
import { AssignVolunteersDialogComponent } from './assign-volunteers-dialog.component';
import { MissionTeamSelectorComponent } from './team-selector.component';
import { PlanningMode, ShiftsPlanningComponent } from './shifts-planning.component';
import { ShiftsKanbanComponent } from './shifts-kanban.component';
import { textMatchesSearch,  daysBetween } from './shifts-planning.utils';
import { TeamColor, teamTypeColor } from './team-colors';
import { ShiftFormDialogComponent } from './shift-form-dialog.component';

const MISSION_STATUSES = Object.values(VolunteerMissionStatus);
const SHIFT_STATUSES = Object.values(VolunteerShiftStatus);
const ASSIGNMENT_STATUSES = Object.values(VolunteerShiftAssignmentStatus);

const MISSION_STATUS_LABELS: Record<VolunteerMissionStatus, string> = {
  [VolunteerMissionStatus.DRAFT]: 'Brouillon',
  [VolunteerMissionStatus.TODO]: 'À faire',
  [VolunteerMissionStatus.IN_PROGRESS]: 'En cours',
  [VolunteerMissionStatus.DONE]: 'Terminée',
  [VolunteerMissionStatus.CANCELLED]: 'Annulée',
  [VolunteerMissionStatus.NOT_DONE]: 'Non réalisée',
};

/** Ton sémantique de chaque statut de mission : source unique partagée par
 * les badges (fiches, kanban), les chips de filtres et le planning. */
export const MISSION_STATUS_TONE: Record<VolunteerMissionStatus, string> = {
  [VolunteerMissionStatus.DRAFT]: 'neutral',
  [VolunteerMissionStatus.TODO]: 'warning',
  [VolunteerMissionStatus.IN_PROGRESS]: 'primary',
  [VolunteerMissionStatus.DONE]: 'success',
  [VolunteerMissionStatus.CANCELLED]: 'danger',
  [VolunteerMissionStatus.NOT_DONE]: 'danger',
};


/** Couleur réelle associée à chaque ton, tirée des variables de thème :
 * identique aux badges Taiga, en clair comme en sombre. */
const STATUS_TONE_COLOR: Record<string, string> = {
  neutral: 'var(--tui-text-secondary, #6b5f70)',
  warning: 'var(--tui-status-warning, #b97a00)',
  primary: 'var(--tui-background-accent-1, #d4294f)',
  success: 'var(--tui-status-positive, #1f8a4c)',
  danger: 'var(--tui-status-negative, #c22843)',
};

/** Couleur d'un statut de mission, cohérente avec son badge partout dans la page. */
export function missionStatusColor(status: VolunteerMissionStatus): string {
  return STATUS_TONE_COLOR[MISSION_STATUS_TONE[status]];
}

/** Traitement « puce » identique aux puces de filtres : fond doux + texte teinté,
 * tiré des jetons de thème (clair et sombre). */
export function chipBackground(cssColor: string): string {
  return `color-mix(in srgb, ${cssColor} 15%, var(--tui-background-base, #fff))`;
}

export function chipText(cssColor: string): string {
  // --appearance-text (jeton propre à l'app, adapté clair/sombre) plutôt que
  // --tui-text-primary, que les composants Taiga redéfinissent localement.
  return `color-mix(in srgb, ${cssColor} 55%, var(--appearance-text, currentColor))`;
}

/** Couleur de la commission d'une mission (source unique teamTypeColor). */
export function missionTypeColor(
  mission: Pick<VolunteerMission, 'volunteerTeam'> | null | undefined,
): TeamColor {
  return teamTypeColor(
    mission?.volunteerTeam?.commission?.id ??
      mission?.volunteerTeam?.typeId ??
      mission?.volunteerTeam?.type?.id ??
      null,
  );
}

/** Groupe de statut d'un créneau, aligné sur les statuts de mission : un créneau
 * « assigné » (complet) reste « à faire » tant qu'il n'a pas commencé. */
export function shiftStatusGroup(status: VolunteerShiftStatus): VolunteerMissionStatus {
  return status === VolunteerShiftStatus.ASSIGNED
    ? VolunteerMissionStatus.TODO
    : (status as unknown as VolunteerMissionStatus);
}

function formatDateTime(datetimeStr: string): string {
  const date = new Date(datetimeStr);
  if (isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('fr-FR', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }) + ' ' + date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

function volunteerName(v: Volunteer | null): string {
  return v ? `${v.lastName} ${v.firstName}` : '—';
}

const missionDraft = (): VolunteerMissionPayload => ({
  title: '',
  description: '',
  volunteerTeamId: null,
  location: '',
  responsibleVolunteerId: null,
  status: VolunteerMissionStatus.DRAFT,
  isOptional: false,
});

type MissionsView = 'liste' | 'planning' | 'kanban';

@Component({
  selector: 'app-volunteer-missions',
  standalone: true,
  imports: [...SHARED_IMPORTS, FilterChipComponent, PlaceSelectComponent, PlaceCardComponent, MarkdownEditorComponent, RichTextComponent, EventDateSelectorComponent, TuiDataListWrapper, TuiSelect, TuiDropdown, TuiDataList, TuiAvatar, TuiAvatarStack, TuiAutoColorPipe, TuiInputChip, TuiMultiSelect, TuiSelectLike, MissionTeamSelectorComponent, ShiftsPlanningComponent, ShiftsKanbanComponent],
  templateUrl: './volunteer-missions.html',
  styleUrls: ['../../shared/crud.scss', './volunteer-missions.scss'],
})
export class VolunteerMissionsPage implements OnInit {
  protected readonly eventDateConfig = ALLEGRIA_2027_EVENT_DATES;
  protected readonly standaloneModel = { standalone: true } as const;
  readonly VolunteerMissionStatus = VolunteerMissionStatus;
  readonly VolunteerShiftAssignmentStatus = VolunteerShiftAssignmentStatus;
  readonly missionStatuses = MISSION_STATUSES;
  readonly shiftStatuses = SHIFT_STATUSES;
  readonly assignmentStatuses = ASSIGNMENT_STATUSES;

  private readonly missionsApi = inject(VolunteerMissionsApiService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly assignmentsApi = inject(VolunteerShiftAssignmentsApiService);
  private readonly teamsApi = inject(VolunteerTeamsApiService);
  private readonly mySpaceApi = inject(MySpaceApiService);
  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly dialogs = inject(TuiDialogService);

  readonly columns: readonly DataTableColumn<VolunteerMission>[] = [
    {
      key: 'title',
      label: 'Mission',
      type: 'text',
      value: (mission) => mission.title,
      presentation: { type: 'icon', icon: () => '@tui.briefcase' },
    },
    {
      key: 'team',
      label: 'Équipe',
      type: 'list',
      value: (mission) => mission.volunteerTeam?.code || 'TRANSVERSAL',
      presentation: {
        type: 'chip',
        icon: () => '@tui.users',
        color: (mission) => chipBackground(missionTypeColor(mission).base),
        textColor: (mission) => chipText(missionTypeColor(mission).base),
      },
    },
    {
      key: 'status',
      label: 'Statut',
      type: 'list',
      value: (mission) => MISSION_STATUS_LABELS[mission.status],
      filterValue: (mission) => mission.status,
      presentation: {
        type: 'chip',
        color: (mission) => chipBackground(missionStatusColor(mission.status)),
        textColor: (mission) => chipText(missionStatusColor(mission.status)),
      },
    },
    {
      key: 'location',
      label: 'Lieu',
      type: 'text',
      value: (mission) => mission.location || '—',
      hidden: true,
      presentation: { type: 'icon', icon: () => '@tui.map-pin' },
    },
    {
      key: 'description',
      label: 'Description',
      type: 'text',
      value: (mission) => mission.description || '—',
      hidden: true,
      presentation: { type: 'icon', icon: () => '@tui.note' },
    },
    {
      key: 'responsibleVolunteer',
      label: 'Responsable',
      type: 'list',
      value: (mission) => volunteerName(mission.responsibleVolunteer),
      hidden: true,
      presentation: { type: 'person', subtitle: (mission) => mission.responsibleVolunteer?.email || '—' },
    },
    {
      key: 'isOptional',
      label: 'Optionnel',
      type: 'list',
      value: (mission) => mission.isOptional,
      hidden: true,
      presentation: { type: 'boolean' },
    },
    {
      key: 'shifts',
      label: 'Créneaux',
      type: 'number',
      value: (mission) => mission.shifts?.length ?? 0,
      hidden: true,
      presentation: { type: 'number' },
    },
    {
      key: 'createdAt',
      label: 'Créé le',
      type: 'date',
      value: (mission) => formatDateTime(mission.createdAt),
      filterValue: (mission) => mission.createdAt,
      hidden: true,
      presentation: { type: 'date' },
    },
    {
      key: 'updatedAt',
      label: 'Modifié le',
      type: 'date',
      value: (mission) => formatDateTime(mission.updatedAt),
      filterValue: (mission) => mission.updatedAt,
      hidden: true,
      presentation: { type: 'date' },
    },
  ];

  missions = signal<VolunteerMission[]>([]);
  teams = signal<VolunteerTeam[]>([]);
  shifts = signal<VolunteerShift[]>([]);
  loading = signal(true);
  shiftsLoading = signal(false);
  opened = signal(false);
  drawerMode = signal<'detail' | 'create' | 'edit'>('detail');
  selectedMission = signal<VolunteerMission | null>(null);
  missionModel = signal<VolunteerMissionPayload>(missionDraft());
  showCancelledAssignments = signal<Record<number, boolean>>({});
  filters = signal<{
    date: string;
  }>({
    date: '',
  });

  // ─── Filtres partagés : statut, commission et lieu, communs aux trois vues ──
  /** Statuts masqués (vide = tous affichés). S'applique aux missions (liste) et
   * aux créneaux (planning, « Par statut ») via leur groupe de statut. */
  readonly disabledStatuses = signal<ReadonlySet<VolunteerMissionStatus>>(new Set());
  /** Commissions masquées (vide = toutes affichées). */
  readonly disabledBranchIds = signal<ReadonlySet<number>>(new Set());
  /** Recherche en direct (côté client) : masque en Liste et « Par statut », estompe en Planning. */
  readonly searchQuery = signal('');
  /** Lieux retenus (vide = tous). Choix fixe parmi les lieux existants, côté client. */
  readonly locationFilter = signal<readonly string[]>([]);

  /** Commissions présentes parmi les équipes, triées par libellé. */
  readonly branchFilters = computed(() => {
    const seen = new Map<number, string>();
    for (const team of this.teams()) {
      const commission = team.commission;
      if (commission) seen.set(commission.id, commission.name);
    }
    return [...seen.entries()]
      .map(([id, label]) => ({ id, label }))
      .sort((a, b) => a.label.localeCompare(b.label, 'fr'));
  });

  private matchesSharedStatus(status: VolunteerMissionStatus): boolean {
    return !this.disabledStatuses().has(status);
  }

  /** Lieux existants (missions et créneaux), triés : les choix fixes du filtre Lieu. */
  readonly locationOptions = computed(() => {
    const locations = new Set<string>();
    for (const mission of this.missions()) if (mission.location) locations.add(mission.location);
    for (const shift of this.allShifts()) {
      const location = shift.location ?? shift.mission?.location;
      if (location) locations.add(location);
    }
    return [...locations].sort((a, b) => a.localeCompare(b, 'fr'));
  });

  /** Les missions transversales n'ont pas de commission : toujours visibles. */
  private matchesSharedBranch(teamId: number | null): boolean {
    if (teamId === null) return true;
    const commissionId = this.teams().find((team) => team.id === teamId)?.commission?.id ?? null;
    return commissionId === null || !this.disabledBranchIds().has(commissionId);
  }

  /** Filtre Lieu : sans choix tout passe ; sinon le lieu exact doit être retenu. */
  private matchesSharedLocation(location: string | null | undefined): boolean {
    const selected = this.locationFilter();
    return selected.length === 0 || (location != null && selected.includes(location));
  }

  private matchesSharedShift(shift: VolunteerShift): boolean {
    return (
      this.matchesSharedStatus(shiftStatusGroup(shift.status)) &&
      this.matchesSharedBranch(shift.mission?.volunteerTeamId ?? null)
    );
  }

  // ─── Vues Liste / Planning / Kanban et sélection d'équipes ────────────────
  readonly view = signal<MissionsView>(this.restore('view', 'liste') as MissionsView);
  /** undefined = pas encore initialisé (attente équipes/appartenances), null = toutes. */
  readonly selectedTeamIds = signal<readonly number[] | null | undefined>(undefined);
  readonly myTeamIds = signal<number[]>([]);
  private readonly teamsReady = signal(false);
  private readonly membershipsReady = signal(false);
  readonly allShifts = signal<VolunteerShift[]>([]);
  readonly allShiftsLoading = signal(false);
  readonly planningMode = signal<PlanningMode>(this.restore('planningMode', 'multi') as PlanningMode);
  readonly planningDay = signal<string>(ALLEGRIA_2027_EVENT_DATES.startDate);

  /** Fenêtre du festival, préparation et rangement compris. */
  readonly eventWindow = computed(() => {
    const config = ALLEGRIA_2027_EVENT_DATES;
    const start = new Date(`${config.startDate}T12:00:00Z`);
    start.setUTCDate(start.getUTCDate() - config.preparationDaysBefore);
    const end = new Date(`${config.endDate}T12:00:00Z`);
    end.setUTCDate(end.getUTCDate() + config.cleanupDaysAfter);
    return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
  });

  readonly eventDays = computed(() =>
    daysBetween(this.eventWindow().from, this.eventWindow().to),
  );

  /** Missions de la liste : filtrées sur les équipes choisies, transversales toujours visibles. */
  readonly visibleMissions = computed(() => {
    const selected = this.selectedTeamIds();
    return this.missions().filter(
      (mission) =>
        (!selected ||
          mission.volunteerTeamId === null ||
          selected.includes(mission.volunteerTeamId)) &&
        this.matchesSharedStatus(mission.status) &&
        this.matchesSharedBranch(mission.volunteerTeamId) &&
        this.matchesSharedLocation(mission.location) &&
        textMatchesSearch(
          this.searchQuery(),
          mission.title,
          mission.volunteerTeam?.name,
          mission.location,
        ),
    );
  });

  /** Créneaux de la vue « Par statut » : équipes choisies + transversaux, filtres partagés. */
  readonly kanbanShifts = computed(() => {
    const selected = this.selectedTeamIds();
    return this.allShifts().filter((shift) => {
      const teamId = shift.mission?.volunteerTeamId ?? null;
      if (selected && teamId !== null && !selected.includes(teamId)) return false;
      return (
        this.matchesSharedShift(shift) &&
        this.matchesSharedLocation(shift.location ?? shift.mission?.location) &&
        textMatchesSearch(
          this.searchQuery(),
          shift.mission?.title,
          shift.mission?.volunteerTeam?.name,
          shift.location ?? shift.mission?.location,
        )
      );
    });
  });

  /** Créneaux du planning : filtres partagés ; la sélection d'équipes y est gérée
   * (masquage/estompage) pour garder le commutateur « afficher les autres équipes ». */
  readonly planningShifts = computed(() =>
    this.allShifts().filter(
      (shift) =>
        this.matchesSharedShift(shift) &&
        this.matchesSharedLocation(shift.location ?? shift.mission?.location),
    ),
  );

  readonly missionTeamColor = computed(() =>
    missionTypeColor(this.selectedMission()),
  );

  /** Traitement « puce » du badge de statut (fiche) : même source que les filtres. */
  statusChipBg(status: VolunteerMissionStatus | undefined): string {
    return chipBackground(missionStatusColor(status ?? VolunteerMissionStatus.DRAFT));
  }

  statusChipFg(status: VolunteerMissionStatus | undefined): string {
    return chipText(missionStatusColor(status ?? VolunteerMissionStatus.DRAFT));
  }

  shiftChipBg(status: VolunteerShiftStatus): string {
    return chipBackground(missionStatusColor(shiftStatusGroup(status)));
  }

  shiftChipFg(status: VolunteerShiftStatus): string {
    return chipText(missionStatusColor(shiftStatusGroup(status)));
  }

  typeChipBg(): string {
    return chipBackground(this.missionTeamColor().base);
  }

  typeChipFg(): string {
    return chipText(this.missionTeamColor().base);
  }

  missionForm = form(this.missionModel, (path) => {
    required(path.title);
    required(path.status);
  });

  readonly summary = computed(() => {
    const list = this.shifts();
    return {
      active: list.reduce((n, s) => n + (s.activeAssignmentsCount ?? 0), 0),
      confirmed: list.reduce((n, s) => n + (s.confirmedAssignmentsCount ?? 0), 0),
      capacity: list.reduce((n, s) => n + (s.capacity ?? 0), 0),
    };
  });

  readonly shiftDays = computed(() => {
    const days = new Map<string, { key: string; date: string; shifts: VolunteerShift[] }>();
    const sorted = [...this.shifts()].sort((x, y) => String(x.startAt).localeCompare(String(y.startAt)));
    for (const shift of sorted) {
      const key = String(shift.startAt).slice(0, 10);
      const day = days.get(key) ?? { key, date: String(shift.startAt), shifts: [] };
      day.shifts.push(shift);
      days.set(key, day);
    }
    return [...days.values()];
  });

  readonly canWrite = computed(() =>
    this.auth.hasAnyRole(['ADMIN', 'COORDINATOR', 'VOLUNTEERS', 'HEALTH', 'ANIMATOR', 'LOGISTICS']),
  );

  readonly teamIds = computed(() => this.teams().map((team) => team.id));

  stringifyTeam = (id: number | null): string => {
    if (id === null) {
      return 'Mission transversale';
    }

    const team = this.teams().find((item) => item.id === id);
    return team ? `${team.code} · ${team.name}` : 'Mission transversale';
  };

  stringifyMissionStatus = (status: VolunteerMissionStatus): string =>
    this.missionStatusLabel(status);

  ngOnInit(): void {
    this.teamsApi.list().subscribe((teams) => {
      this.teams.set(teams);
      this.teamsReady.set(true);
      this.initSelection();
    });
    this.mySpaceApi
      .listMyTeamMemberships()
      .pipe(catchError(() => of([])))
      .subscribe((memberships) => {
        this.myTeamIds.set([...new Set(memberships.map((membership) => membership.volunteerTeamId))]);
        this.membershipsReady.set(true);
        this.initSelection();
      });
    this.loadMissions();
    this.loadAllShifts();
  }

  setView(view: MissionsView): void {
    this.view.set(view);
    this.persist('view', view);
    if (view !== 'liste') this.loadAllShifts();
  }

  setSelectedTeams(selected: readonly number[] | null): void {
    this.selectedTeamIds.set(selected);
    // « none » : la personne a tout décoché, distinct de « pas de préférence ».
    this.persist('teams', selected === null ? 'all' : selected.length ? selected.join(',') : 'none');
  }

  setPlanningMode(mode: PlanningMode): void {
    this.planningMode.set(mode);
    this.persist('planningMode', mode);
  }

  setPlanningDay(day: string): void {
    this.planningDay.set(day);
  }

  /** Clic sur un créneau (planning/kanban) : ouvre la fiche de sa mission. */
  onShiftSelected(shift: VolunteerShift): void {
    if (shift.mission) this.openMission(shift.mission);
  }

  /** Glisser-déposer kanban : change le statut du créneau puis recharge. */
  onKanbanStatusChange(event: { shift: VolunteerShift; status: VolunteerShiftStatus }): void {
    if (!this.canWrite()) return;
    this.missionsApi
      .changeShiftStatus(event.shift.missionId, event.shift.id, { status: event.status })
      .subscribe({
        next: () => this.loadAllShifts(),
        // En cas d'échec (droits, conflit) : recharge pour replacer la carte.
        error: () => this.loadAllShifts(),
      });
  }

  private initSelection(): void {
    // Attendre équipes ET appartenances : le défaut « Mes équipes » en dépend.
    if (!this.teamsReady() || !this.membershipsReady()) return;
    if (this.selectedTeamIds() !== undefined) return;
    const stored = this.restoreRaw('teams');
    if (stored === 'all') {
      this.selectedTeamIds.set(null);
      return;
    }
    if (stored === 'none') {
      this.selectedTeamIds.set([]);
      return;
    }
    if (stored) {
      const ids = stored
        .split(',')
        .map(Number)
        .filter((id) => this.teams().some((team) => team.id === id));
      if (ids.length) {
        this.selectedTeamIds.set(ids);
        return;
      }
    }
    const mine = this.myTeamIds();
    // Par défaut : « Mes équipes » quand la personne est rattachée, sinon toutes.
    this.selectedTeamIds.set(mine.length ? mine : null);
  }

  private storageKey(suffix: string): string {
    const userId = this.auth.currentUser?.()?.id ?? 'anon';
    return `missions:${suffix}:${userId}`;
  }

  private restoreRaw(suffix: string): string | null {
    try {
      return localStorage.getItem(this.storageKey(suffix));
    } catch {
      return null;
    }
  }

  private restore(suffix: string, fallback: string): string {
    return this.restoreRaw(suffix) ?? fallback;
  }

  private persist(suffix: string, value: string): void {
    try {
      localStorage.setItem(this.storageKey(suffix), value);
    } catch {
      // stockage indisponible : la sélection reste en mémoire pour la session
    }
  }

  private loadAllShifts(): void {
    this.allShiftsLoading.set(true);
    const { from, to } = this.eventWindow();
    this.missionsApi
      .listAllShifts({ from, to })
      .pipe(
        catchError(() => of([])),
        finalize(() => this.allShiftsLoading.set(false)),
      )
      .subscribe((shifts) => this.allShifts.set(shifts));
  }

  setMissionDescription(value: string): void {
    this.missionModel.update((m) => ({ ...m, description: value }));
  }

  setMissionPlace(sel: PlaceSelection): void {
    this.missionModel.update((m) => ({ ...m, placeId: sel.placeId, roomId: sel.roomId }));
  }

  /** Filtre Lieu (choix fixe, multi-sélection) : purement côté client, sans rechargement. */
  setLocationFilter(locations: readonly string[]): void {
    this.locationFilter.set(locations);
  }

  setDateFilter(date: string): void {
    this.filters.update((filters) => ({ ...filters, date }));
    this.loadMissions();
  }

  setSearchQuery(value: string): void {
    this.searchQuery.set(value);
  }

  toggleStatusFilter(status: VolunteerMissionStatus): void {
    const next = new Set(this.disabledStatuses());
    if (next.has(status)) next.delete(status);
    else next.add(status);
    this.disabledStatuses.set(next);
  }

  toggleBranchFilter(commissionId: number): void {
    const next = new Set(this.disabledBranchIds());
    if (next.has(commissionId)) next.delete(commissionId);
    else next.add(commissionId);
    this.disabledBranchIds.set(next);
  }

  openMission(mission: VolunteerMission): void {
    this.selectedMission.set(mission);
    this.drawerMode.set('detail');
    this.opened.set(true);
    this.loadShifts(mission.id);
  }

  openCreateMission(): void {
    this.selectedMission.set(null);
    this.missionModel.set(missionDraft());
    this.drawerMode.set('create');
    this.opened.set(true);
  }

  openEditMission(): void {
    const mission = this.requireMission();
    this.missionModel.set({
      title: mission.title,
      description: mission.description || '',
      volunteerTeamId: mission.volunteerTeamId,
      location: mission.location || '',
      placeId: mission.placeId ?? null,
      roomId: mission.roomId ?? null,
      responsibleVolunteerId: mission.responsibleVolunteerId,
      status: mission.status,
      isOptional: mission.isOptional,
    });
    this.drawerMode.set('edit');
  }

  saveMission(): void {
    submit(this.missionForm, async () => {
      const payload = this.missionModel();
      const create = this.drawerMode() === 'create';
      const send = (confirm: boolean) => {
        const body = confirm ? { ...payload, confirmReplaceLocation: true } : payload;
        return create ? this.missionsApi.create(body) : this.missionsApi.update(this.requireMission().id, body);
      };
      withLocationConfirm<VolunteerMission>(this.confirmDialog, send, (mission) => {
        this.loadMissions();
        this.openMission(mission);
      });
    });
  }

  removeMission(): void {
    const mission = this.requireMission();
    this.confirmDialog
      .askDelete(`la mission « ${mission.title} »`, 'Ses créneaux et affectations seront supprimés.')
      .subscribe((ok) => {
        if (!ok) return;
        this.missionsApi.delete(mission.id).subscribe(() => {
          this.opened.set(false);
          this.loadMissions();
        });
      });
  }

  changeMissionStatus(status: VolunteerMissionStatus): void {
    const mission = this.requireMission();
    // « Annulée » est un statut terminal côté API : confirmation explicite avant le PATCH.
    if (status === VolunteerMissionStatus.CANCELLED) {
      this.confirmDialog
        .ask({
          title: `Annuler la mission « ${mission.title} » ?`,
          message: 'Cette action est définitive : la mission ne pourra pas être réactivée.',
          yes: 'Annuler la mission',
          no: 'Conserver',
        })
        .subscribe((ok) => {
          if (ok) this.applyMissionStatus(mission.id, status);
        });
      return;
    }
    this.applyMissionStatus(mission.id, status);
  }

  private applyMissionStatus(missionId: number, status: VolunteerMissionStatus): void {
    this.missionsApi.changeStatus(missionId, { status }).subscribe((updated) => {
      this.selectedMission.set(updated);
      this.loadMissions();
    });
  }

  /** Dialogue « Ajouter / modifier un créneau » ; rechargement seulement si enregistré. */
  openShiftDialog(shift: VolunteerShift | null = null): void {
    const mission = this.requireMission();
    this.dialogs
      .open<boolean>(new PolymorpheusComponent(ShiftFormDialogComponent), {
        label: shift ? 'Modifier un créneau' : 'Ajouter un créneau',
        size: 'm',
        data: { mission, shift },
      })
      .subscribe((saved) => {
        if (saved) this.loadShifts(mission.id);
      });
  }

  /** Dialogue « Affecter des bénévoles » : la page se rafraîchit après chaque affectation. */
  openAssignDialog(shift: VolunteerShift): void {
    const mission = this.requireMission();
    this.dialogs
      .open<void>(new PolymorpheusComponent(AssignVolunteersDialogComponent), {
        label: 'Affecter des bénévoles',
        size: 'm',
        data: {
          mission,
          shift,
          onChange: () => this.loadShifts(mission.id),
        },
      })
      .subscribe();
  }

  removeShift(shiftId: number): void {
    const mission = this.requireMission();
    this.confirmDialog.askDelete('ce créneau').subscribe((ok) => {
      if (!ok) return;
      this.missionsApi.deleteShift(mission.id, shiftId).subscribe(() => {
        this.loadShifts(mission.id);
      });
    });
  }

  changeShiftStatus(shiftId: number, status: string): void {
    const mission = this.requireMission();
    this.missionsApi
      .changeShiftStatus(mission.id, shiftId, { status: status as VolunteerShiftStatus })
      .subscribe(() => {
        this.loadShifts(mission.id);
      });
  }

  missionStatusLabel(status: VolunteerMissionStatus): string {
    return {
      [VolunteerMissionStatus.DRAFT]: 'Brouillon',
      [VolunteerMissionStatus.TODO]: 'À faire',
      [VolunteerMissionStatus.IN_PROGRESS]: 'En cours',
      [VolunteerMissionStatus.DONE]: 'Terminée',
      [VolunteerMissionStatus.CANCELLED]: 'Annulée',
      [VolunteerMissionStatus.NOT_DONE]: 'Non réalisée',
    }[status];
  }

  shiftStatusLabel(status: VolunteerShiftStatus): string {
    return {
      [VolunteerShiftStatus.TODO]: 'À faire',
      [VolunteerShiftStatus.ASSIGNED]: 'Assigné',
      [VolunteerShiftStatus.IN_PROGRESS]: 'En cours',
      [VolunteerShiftStatus.DONE]: 'Terminé',
      [VolunteerShiftStatus.CANCELLED]: 'Annulé',
      [VolunteerShiftStatus.NOT_DONE]: 'Non réalisé',
    }[status];
  }

  assignmentStatusLabel(status: VolunteerShiftAssignmentStatus): string {
    return {
      [VolunteerShiftAssignmentStatus.PROVISIONAL]: 'Provisoire',
      [VolunteerShiftAssignmentStatus.CONFIRMED]: 'Confirmée',
      [VolunteerShiftAssignmentStatus.CANCELLED]: 'Annulée',
    }[status];
  }

  /** Affectations visibles : les annulées sont masquées sauf demande explicite par créneau. */
  visibleAssignmentsForShift(shift: VolunteerShift): VolunteerShiftAssignment[] {
    const list = shift.assignments ?? [];
    return this.showCancelledAssignments()[shift.id]
      ? list
      : list.filter(
          (assignment) => assignment.status !== VolunteerShiftAssignmentStatus.CANCELLED,
        );
  }

  cancelledAssignmentsCount(shift: VolunteerShift): number {
    return (shift.assignments ?? []).filter(
      (assignment) => assignment.status === VolunteerShiftAssignmentStatus.CANCELLED,
    ).length;
  }

  toggleCancelledAssignments(shiftId: number): void {
    this.showCancelledAssignments.update((state) => ({
      ...state,
      [shiftId]: !state[shiftId],
    }));
  }

  /** Affectations actives (non annulées) : pile d'avatars de la carte. */
  activeAssignmentsForShift(shift: VolunteerShift): VolunteerShiftAssignment[] {
    return (shift.assignments ?? []).filter(
      (assignment) => assignment.status !== VolunteerShiftAssignmentStatus.CANCELLED,
    );
  }

  /** Couleur de liseré de la carte créneau : même source que les badges et
   * les chips de statut (cohérence imposée en revue). */
  shiftAccent(status: VolunteerShiftStatus): string {
    return missionStatusColor(shiftStatusGroup(status));
  }

  missionStatusColor(status: VolunteerMissionStatus): string {
    return missionStatusColor(status);
  }

  teamTypeColor(typeId: number | null | undefined) {
    return teamTypeColor(typeId);
  }

  volunteerInitials(volunteer: Volunteer): string {
    return `${volunteer.lastName.charAt(0)}${volunteer.firstName.charAt(0)}`.toUpperCase();
  }

  changeAssignmentStatus(
    shift: VolunteerShift,
    assignment: VolunteerShiftAssignment,
    status: VolunteerShiftAssignmentStatus,
    force = false,
  ): void {
    const mission = this.requireMission();
    this.assignmentsApi
      .changeStatus(mission.id, shift.id, assignment.id, {
        status,
        force,
      })
      .subscribe({
        next: () => this.loadShifts(mission.id),
        error: (error: HttpErrorResponse) => {
          if (error.status === 409 && error.error?.canForce) {
            this.confirmDialog
              .ask({ title: 'Chevauchement détecté', message: 'Forcer ce changement de statut malgré le chevauchement ?', yes: 'Forcer' })
              .subscribe((ok) => {
                if (ok) this.changeAssignmentStatus(shift, assignment, status, true);
              });
          }
        },
      });
  }

  cancelAssignment(shift: VolunteerShift, assignment: VolunteerShiftAssignment): void {
    const mission = this.requireMission();
    this.assignmentsApi
      .cancel(mission.id, shift.id, assignment.id)
      .subscribe(() => this.loadShifts(mission.id));
  }

  statusAppearance(
    status: VolunteerMissionStatus | VolunteerShiftStatus | VolunteerShiftAssignmentStatus,
  ): string {
    if (status === VolunteerMissionStatus.DONE || status === VolunteerShiftStatus.DONE)
      return 'positive';
    if (status === VolunteerShiftAssignmentStatus.CONFIRMED) return 'positive';
    if (status === VolunteerShiftAssignmentStatus.PROVISIONAL) return 'warning';
    if (
      status === VolunteerMissionStatus.IN_PROGRESS ||
      status === VolunteerShiftStatus.IN_PROGRESS
    )
      return 'warning';
    if (status === VolunteerMissionStatus.CANCELLED || status === VolunteerShiftStatus.CANCELLED)
      return 'negative';
    if (status === VolunteerShiftAssignmentStatus.CANCELLED) return 'negative';
    if (status === VolunteerMissionStatus.NOT_DONE || status === VolunteerShiftStatus.NOT_DONE)
      return 'negative';
    if (status === VolunteerShiftStatus.ASSIGNED) return 'info';
    return 'neutral';
  }

  private loadMissions(): void {
    const filters = this.filters();
    this.loading.set(true);
    this.missionsApi
      .listFiltered({
        date: filters.date || undefined,
      })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe((missions) => {
        this.missions.set(missions);
        // Lien profond (?mission=ID), par exemple depuis la fiche d'un lieu : ouvre la mission.
        const wanted = Number(this.route.snapshot.queryParamMap.get('mission'));
        const found = wanted ? missions.find((m) => m.id === wanted) : undefined;
        if (found && this.selectedMission()?.id !== found.id) this.openMission(found);
      });
  }

  private loadShifts(missionId: number): void {
    this.shiftsLoading.set(true);
    this.missionsApi
      .listShifts(missionId)
      .pipe(finalize(() => this.shiftsLoading.set(false)))
      .subscribe((shifts) => this.shifts.set(shifts));
  }

  private requireMission(): VolunteerMission {
    const mission = this.selectedMission();
    if (!mission) {
      throw new Error('No mission selected');
    }
    return mission;
  }

}
